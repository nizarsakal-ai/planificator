import type { Metadata } from "next"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { requireBillingPage } from "@/lib/billing/access"
import { DEFAULT_LATE_PENALTY_TEXT, getBillingSettings, sirenFromSiret } from "@/lib/billing/settings"
import { BillingSettingsForm } from "@/components/factures/BillingSettingsForm"
import { CompanyIdentityCard } from "@/components/parametres/CompanyIdentityCard"
import { assessIssuerIdentity, issuerLegalFooter } from "@/lib/billing/company-identity"
import { SuperPdpConnectionCard, type SuperPdpCardState } from "@/components/factures/SuperPdpConnectionCard"
import { findSuperPdpConnection, isConnected, readSuperPdpAppConfig } from "@/lib/billing/einvoice/superpdp-oauth"

export const metadata: Metadata = { title: "Paramètres de facturation" }

export default async function ParametresFacturationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireBillingPage()
  // Lot PA2 — état de la connexion Super PDP de la société et message de retour de la connexion.
  const sp = await searchParams
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 300) : null)
  const flash = one(sp.ok) ? { ok: true, message: one(sp.ok)! } : one(sp.erreur) ? { ok: false, message: one(sp.erreur)! } : null
  const pdpConn = await findSuperPdpConnection(prisma, ctx.companyId)
  const pdpState: SuperPdpCardState = !readSuperPdpAppConfig() ? "UNAVAILABLE" : isConnected(pdpConn) ? "CONNECTED" : pdpConn && pdpConn.status === "ERROR" ? "ERROR" : "NOT_CONNECTED"
  const [s, company] = await Promise.all([getBillingSettings(prisma, ctx.companyId), prisma.company.findUnique({ where: { id: ctx.companyId }, select: { name: true, siret: true, address: true, email: true, phone: true } })])
  const identityInput = company ? { name: company.name, address: company.address, siret: company.siret, email: company.email, phone: company.phone, settings: s } : null
  const initial = {
    vatNumber: s.vatNumber ?? "", legalForm: s.legalForm ?? "", shareCapital: s.shareCapital ?? "", rcs: s.rcs ?? "", iban: s.iban ?? "", bic: s.bic ?? "",
    quoteValidityDays: s.quoteValidityDays, paymentTermsDays: s.paymentTermsDays, latePenaltyText: s.latePenaltyText ?? "", quoteFooter: s.quoteFooter ?? "", invoiceFooter: s.invoiceFooter ?? "",
    vatRegime: s.vatRegime, defaultDepositPercent: Math.round(s.defaultDepositBp / 100),
    pdfDesign: s.pdfDesign,
  }
  const siren = sirenFromSiret(company?.siret)
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500"><Link href="/factures" className="hover:underline">Factures</Link> / Paramètres</p>
      <h1 className="text-2xl font-bold text-slate-900">Paramètres de facturation</h1>
      <p className="text-sm text-slate-600">Société : <strong>{company?.name}</strong>{company?.siret ? ` — SIRET ${company.siret} (SIREN ${siren ?? "invalide"})` : " — SIRET manquant (à renseigner dans Paramètres de l'entreprise : obligatoire sur les factures et pour le FEC)"}{company?.address ? "" : " — adresse manquante"}</p>
      {identityInput && <div className="rounded-md border p-4"><CompanyIdentityCard assessment={assessIssuerIdentity(identityInput)} legalFooter={issuerLegalFooter(identityInput)} billingLink={false} /></div>}
      <SuperPdpConnectionCard state={pdpState} companyName={pdpConn?.companyName ?? null} flash={flash} />
      <BillingSettingsForm initial={initial} defaultPenalty={DEFAULT_LATE_PENALTY_TEXT} />
    </div>
  )
}
