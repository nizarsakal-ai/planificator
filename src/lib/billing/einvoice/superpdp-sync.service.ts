/**
 * Lot PA5 — passage automatique quotidien, pour chaque société qui a connecté son compte Super PDP :
 * 1. récupère les factures fournisseurs reçues (même traitement que le bouton du lot PA3, au nom de la personne
 *    qui a connecté le compte, seulement si elle a toujours accès aux factures fournisseurs) ;
 * 2. déclare « encaissée » (fr:212) les factures soldées ces derniers jours par un autre chemin que l'enregistrement
 *    d'un paiement sur la facture (rapprochement bancaire…), avec les mêmes garde-fous que le lot PA4 (jamais deux fois) ;
 * 3. (lot PA7) envoie « approuvée » / « paiement transmis » pour les factures reçues validées ou payées ces derniers jours,
 *    au nom de la même personne de référence ;
 * 4. (lot PA9) prévient la personne de référence des factures reçues à valider, et de toute autorisation expirée.
 * Une société en échec n'empêche jamais les suivantes.
 */
import type { InvoiceKind, PrismaClient } from "@prisma/client"
import { assertStillAccountingAdmin, type AccountingContext } from "@/lib/accounting/engine/posting"
import { importReceivedInvoices, type ImportResult } from "./reception.service"
import { COLLECTIBLE_KINDS, declareInvoiceCollected, type CollectResult } from "./transmission.service"
import { readSuperPdpAppConfig, SUPERPDP_CONNECTOR } from "./superpdp-oauth"
import { alertRecipients, brokenConnections, importedRecipients, notifyImported, notifyReconnect, type ReconnectMailer } from "./superpdp-notify.service"
import { recentBuyerStatusCandidates, syncBuyerStatuses, type BuyerStatusResult } from "./buyer-status.service"

/** Factures soldées depuis au plus autant de jours, examinées pour la déclaration d'encaissement. */
export const COLLECT_WINDOW_DAYS = 14
/** Au plus autant de factures examinées par société et par passage (chaque examen interroge la plateforme). */
export const MAX_COLLECT_PER_RUN = 20

export interface CompanySyncReport {
  companyId: string
  imported: number
  unreadable: number
  failed: number
  remaining: number
  receptionSkipped: boolean
  declared: number
  collectFailed: number
  buyerStatuses: number
  buyerFailed: number
}

export interface SyncReport { companies: number; imported: number; declared: number; buyerStatuses: number; alerts: number; emails: number; failures: number; details: CompanySyncReport[] }

export interface SyncDeps {
  env?: Record<string, string | undefined>
  now?: Date
  actor?: (db: PrismaClient, companyId: string, connectionId: string) => Promise<string | null>
  importInvoices?: (db: PrismaClient, ctx: AccountingContext) => Promise<ImportResult>
  declare?: (db: PrismaClient, companyId: string, invoiceId: string) => Promise<CollectResult>
  buyerStatus?: (db: PrismaClient, ctx: AccountingContext, supplierInvoiceId: string) => Promise<BuyerStatusResult>
  /** Lot PA13 : e-mail de reconnexion (par défaut : Resend, chargé seulement au premier envoi). */
  mailer?: ReconnectMailer
}

const defaultMailer: ReconnectMailer = async (input) => (await import("@/lib/email")).sendSuperPdpReconnectEmail(input)

const PLATFORM_FAILURE = /Super PDP (ne répond|a refusé|a renvoyé)|non connecté/

/** Sociétés actives dont la connexion Super PDP est utilisable. */
export async function connectedCompanies(db: PrismaClient): Promise<{ companyId: string; connectionId: string }[]> {
  const rows = await db.integrationConnection.findMany({
    where: { connectorType: SUPERPDP_CONNECTOR, status: "ACTIVE", credentialStatus: "ACTIVE", company: { active: true } },
    orderBy: { createdAt: "asc" }, select: { id: true, companyId: true },
  })
  const seen = new Set<string>()
  return rows.filter((r) => !seen.has(r.companyId) && seen.add(r.companyId)).map((r) => ({ companyId: r.companyId, connectionId: r.id }))
}

/**
 * Personne au nom de laquelle les factures reçues sont enregistrées : celle qui a autorisé la connexion
 * (auteur de la première version de l'autorisation), si elle a toujours accès aux factures fournisseurs ; sinon null.
 */
export async function receptionActor(db: PrismaClient, companyId: string, connectionId: string): Promise<string | null> {
  const first = await db.integrationCredentialVersion.findFirst({ where: { companyId, connectionId }, orderBy: { createdAt: "asc" }, select: { createdById: true } })
  if (!first) return null
  try {
    await db.$transaction((tx) => assertStillAccountingAdmin(tx, { companyId, userId: first.createdById }))
    return first.createdById
  } catch {
    return null
  }
}

/** Factures (et factures d'acompte, lot PA14) soldées récemment, à examiner pour la déclaration d'encaissement. */
export async function recentlyPaidInvoices(db: PrismaClient, companyId: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - COLLECT_WINDOW_DAYS * 86_400_000)
  const rows = await db.invoice.findMany({
    where: { companyId, status: "PAID", kind: { in: COLLECTIBLE_KINDS as InvoiceKind[] }, paidAt: { gte: since } },
    orderBy: { paidAt: "desc" }, take: MAX_COLLECT_PER_RUN, select: { id: true },
  })
  return rows.map((r) => r.id)
}

/** Passage complet ; null si l'application Super PDP n'est pas déclarée (rien à faire). */
export async function runSuperPdpSync(db: PrismaClient, deps: SyncDeps = {}): Promise<SyncReport | null> {
  if (!readSuperPdpAppConfig(deps.env)) return null
  const now = deps.now ?? new Date()
  const actor = deps.actor ?? receptionActor
  const importInvoices = deps.importInvoices ?? ((d: PrismaClient, ctx: AccountingContext) => importReceivedInvoices(d, ctx, { env: deps.env }))
  const declare = deps.declare ?? ((d: PrismaClient, companyId: string, invoiceId: string) => declareInvoiceCollected(d, companyId, invoiceId, { env: deps.env }))
  const buyerStatus = deps.buyerStatus ?? ((d: PrismaClient, ctx: AccountingContext, id: string) => syncBuyerStatuses(d, ctx, id, { env: deps.env }))

  const report: SyncReport = { companies: 0, imported: 0, declared: 0, buyerStatuses: 0, alerts: 0, emails: 0, failures: 0, details: [] }
  for (const { companyId, connectionId } of await connectedCompanies(db)) {
    report.companies++
    const r: CompanySyncReport = { companyId, imported: 0, unreadable: 0, failed: 0, remaining: 0, receptionSkipped: false, declared: 0, collectFailed: 0, buyerStatuses: 0, buyerFailed: 0 }
    let userId: string | null = null
    try {
      userId = await actor(db, companyId, connectionId)
      if (!userId) r.receptionSkipped = true
      else {
        const res = await importInvoices(db, { companyId, userId })
        if (res.ok) Object.assign(r, { imported: res.value.imported, unreadable: res.value.unreadable, failed: res.value.failed, remaining: res.value.remaining })
        else r.failed++
        if (r.imported > 0) {
          try { report.alerts += await notifyImported(db, companyId, await importedRecipients(db, companyId, userId), r.imported) } catch { console.error("[superpdp-sync] notification non creee") }
        }
      }
    } catch (e) {
      console.error("[superpdp-sync] reception en echec", e instanceof Error ? e.name : "erreur")
      r.failed++
    }
    try {
      for (const invoiceId of await recentlyPaidInvoices(db, companyId, now)) {
        const c = await declare(db, companyId, invoiceId)
        if (c.ok && !c.already) r.declared++
        // « pas transmise » ou « soldée par avoir » ne sont pas des échecs : rien à déclarer automatiquement.
        else if (!c.ok && PLATFORM_FAILURE.test(c.error)) { r.collectFailed++; break }
      }
    } catch (e) {
      console.error("[superpdp-sync] encaissement en echec", e instanceof Error ? e.name : "erreur")
      r.collectFailed++
    }
    if (userId) {
      try {
        for (const id of await recentBuyerStatusCandidates(db, companyId, now)) {
          const b = await buyerStatus(db, { companyId, userId }, id)
          if (b.ok) r.buyerStatuses += b.sent.length
          else if (PLATFORM_FAILURE.test(b.error)) { r.buyerFailed++; break }
        }
      } catch (e) {
        console.error("[superpdp-sync] statuts acheteur en echec", e instanceof Error ? e.name : "erreur")
        r.buyerFailed++
      }
    }
    report.imported += r.imported
    report.declared += r.declared
    report.buyerStatuses += r.buyerStatuses
    report.failures += r.failed + r.collectFailed + r.buyerFailed
    report.details.push(r)
  }
  // Autorisations expirées (y compris pendant ce passage) : prévenir la personne de référence et les administrateurs,
  // une fois par semaine chacun (lot PA11 : même si la personne de référence n'a plus accès).
  try {
    for (const { companyId, connectionId } of await brokenConnections(db)) {
      const userId = await actor(db, companyId, connectionId)
      const sent = await notifyReconnect(db, companyId, await alertRecipients(db, companyId, userId), now, deps.mailer ?? defaultMailer)
      report.alerts += sent.alerts
      report.emails += sent.emails
    }
  } catch (e) {
    console.error("[superpdp-sync] alerte de reconnexion en echec", e instanceof Error ? e.name : "erreur")
  }
  console.info(`[superpdp-sync] alertes=${report.alerts} e-mails=${report.emails} societes=${report.companies} importees=${report.imported} declarees=${report.declared} statuts-acheteur=${report.buyerStatuses} echecs=${report.failures}`)
  return report
}
