/**
 * Planificator Pilote, lot S4 (23/12/2026) : offres au forfait et contenu des brouillons de factures mensuels. PUR (aucune base).
 * Prix HT, TVA 20 %. Pré-paie : 9 € par salarié actif, minimum 150 €. Mise en route 290 € sur la première facture de l'abonnement.
 */
import { computeDocumentTotals } from "@/lib/billing/money"
import type { ParsedInvoice } from "@/lib/billing/invoices/invoice-schemas"
import type { ParsedQuoteLine } from "@/lib/billing/quotes/quote-schemas"
import { monthKey, monthLabel, parseMonth, shiftMonth, type MissionMonth } from "@/lib/pilot-mission/mission.core"

export const PILOT_OFFERS = ["FACTURATION", "PREPAIE", "FOURNISSEURS", "COMPLET"] as const
export type PilotOffer = (typeof PILOT_OFFERS)[number]
export const OFFER_LABELS: Record<PilotOffer, string> = { FACTURATION: "Facturation", PREPAIE: "Pré-paie", FOURNISSEURS: "Fournisseurs", COMPLET: "Complet" }
export const FLAT_PRICE_CENTS: Record<Exclude<PilotOffer, "PREPAIE">, number> = { FACTURATION: 19000, FOURNISSEURS: 14000, COMPLET: 39000 }
export const PREPAIE_PER_EMPLOYEE_CENTS = 900
export const PREPAIE_MIN_CENTS = 15000
export const SETUP_FEE_CENTS = 29000
export const VAT_RATE_BP = 2000

export const isPilotOffer = (v: unknown): v is PilotOffer => typeof v === "string" && (PILOT_OFFERS as readonly string[]).includes(v)

/** Mois à facturer : le mois civil (Paris) qui suit `now` (facturation à échoir). */
export const billingMonthOf = (now: Date): MissionMonth => shiftMonth(parseMonth(undefined, now), 1)

/** Abonnement facturable pour le mois `key` (AAAA-MM) : actif et commencé. */
export const isBilledMonth = (startMonth: string, key: string) => startMonth <= key

/** Prix mensuel HT en centimes. */
export function offerPriceCents(offer: PilotOffer, employees: number): number {
  if (offer !== "PREPAIE") return FLAT_PRICE_CENTS[offer]
  return Math.max(PREPAIE_MIN_CENTS, Math.max(0, Math.floor(employees)) * PREPAIE_PER_EMPLOYEE_CENTS)
}

const line = (designation: string, description: string | null, quantity: number, unitCents: number, unit = "mois"): ParsedQuoteLine => ({
  articleId: null, designation, description, unit,
  quantityHundredths: BigInt(Math.round(quantity * 100)), unitPriceCents: BigInt(unitCents), discountBp: 0, vatRateBp: VAT_RATE_BP,
})

export function subscriptionLines(offer: PilotOffer, month: MissionMonth, employees: number, withSetupFee: boolean): ParsedQuoteLine[] {
  const period = monthLabel(month).toLowerCase()
  const name = `Planificator Pilote ${OFFER_LABELS[offer]} — ${period}`
  const lines: ParsedQuoteLine[] = []
  if (offer === "PREPAIE") {
    const n = Math.max(0, Math.floor(employees))
    if (n * PREPAIE_PER_EMPLOYEE_CENTS >= PREPAIE_MIN_CENTS) lines.push(line(name, `${n} salariés actifs`, n, PREPAIE_PER_EMPLOYEE_CENTS, "salarié"))
    else lines.push(line(name, `Minimum mensuel (${n} salarié${n > 1 ? "s" : ""} actif${n > 1 ? "s" : ""})`, 1, PREPAIE_MIN_CENTS))
  } else {
    lines.push(line(name, null, 1, FLAT_PRICE_CENTS[offer]))
  }
  if (withSetupFee) lines.push(line("Mise en route Planificator Pilote", "Frais uniques", 1, SETUP_FEE_CENTS, "forfait"))
  return lines
}

/** Brouillon de facture prêt pour createDraftInvoice : échéance = 1er du mois facturé + délai de paiement de la société. */
export function subscriptionDraft(worksiteId: string, offer: PilotOffer, month: MissionMonth, employees: number, withSetupFee: boolean, paymentTermsDays: number): ParsedInvoice {
  const lines = subscriptionLines(offer, month, employees, withSetupFee)
  const days = Number.isFinite(paymentTermsDays) ? Math.min(Math.max(Math.floor(paymentTermsDays), 0), 90) : 30
  return {
    worksiteId, quoteId: null,
    dueDate: new Date(Date.UTC(month.year, month.month - 1, 1 + days)),
    subject: `Planificator Pilote — ${monthLabel(month).toLowerCase()}`,
    notes: null, paymentTerms: null, globalDiscountBp: 0, vatReverseCharge: false,
    lines, totals: computeDocumentTotals(lines, { globalDiscountBp: 0, vatReverseCharge: false }),
  }
}

export type SubscriptionInput = { clientCompanyId: string; offer: PilotOffer | "NONE"; worksiteId: string | null }

const ID = /^[a-z0-9]{10,40}$/
export function parseSubscriptionInput(raw: { clientCompanyId?: unknown; offer?: unknown; worksiteId?: unknown }): { ok: true; value: SubscriptionInput } | { ok: false; error: string } {
  const clientCompanyId = typeof raw.clientCompanyId === "string" ? raw.clientCompanyId.trim() : ""
  if (!ID.test(clientCompanyId)) return { ok: false, error: "Société introuvable." }
  if (raw.offer === "NONE") return { ok: true, value: { clientCompanyId, offer: "NONE", worksiteId: null } }
  if (!isPilotOffer(raw.offer)) return { ok: false, error: "Offre inconnue." }
  const worksiteId = typeof raw.worksiteId === "string" ? raw.worksiteId.trim() : ""
  if (!ID.test(worksiteId)) return { ok: false, error: "Choisissez le chantier de facturation de cette société." }
  return { ok: true, value: { clientCompanyId, offer: raw.offer, worksiteId } }
}

export { monthKey }
