// Planificator Pilote, lot S4 (23/12/2026) : abonnements au forfait des sociétés clientes du service, facturés par la société
// active du super-administrateur. Le bouton prépare des BROUILLONS de factures du mois suivant (rien n'est émis ni envoyé).
// SUPER_ADMIN uniquement, module Factures actif.
import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { PageBanner } from "@/components/layout/PageBanner"
import { isBillingCompleteEnabled } from "@/lib/billing/billing-feature-flag"
import { serverNow } from "@/lib/billing/clock"
import { formatEuro } from "@/lib/billing/money"
import { billingMonthOf, FLAT_PRICE_CENTS, PREPAIE_MIN_CENTS, PREPAIE_PER_EMPLOYEE_CENTS, SETUP_FEE_CENTS } from "@/lib/pilot-mission/subscription.core"
import { monthLabel } from "@/lib/pilot-mission/mission.core"
import { subscriptionsView } from "@/lib/pilot-mission/subscription.service"
import { SubscriptionRowForm } from "@/components/pilot-mission/SubscriptionRowForm"
import { PrepareDraftsButton } from "@/components/pilot-mission/PrepareDraftsButton"

export const metadata: Metadata = { title: "Abonnements Pilote" }

const eur = (cents: number) => formatEuro(BigInt(cents))
const fmtMonth = (key: string) => { const [y, m] = key.split("-"); return `${m}/${y}` }

export default async function AbonnementsPilotePage() {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (session.user.role !== "SUPER_ADMIN") return <p className="rounded-lg border bg-white p-6 text-sm text-slate-600">Page réservée au super-administrateur.</p>
  if (!isBillingCompleteEnabled()) return <p className="rounded-lg border bg-white p-6 text-sm text-slate-600">Le module Factures est désactivé : les abonnements Pilote ne peuvent pas être facturés.</p>
  const companyId = session.user.companyId
  if (!companyId) return <p className="rounded-lg border bg-white p-6 text-sm text-slate-600">Choisissez d&apos;abord la société qui facture le service (société active).</p>
  const now = serverNow()
  const [view, billing] = await Promise.all([
    subscriptionsView(prisma, companyId, now),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ])
  const nextMonth = monthLabel(billingMonthOf(now))
  const monthWord = nextMonth.split(" ")[0].toLowerCase()
  const offers = [
    { label: "Facturation", price: `${eur(FLAT_PRICE_CENTS.FACTURATION)} HT / mois` },
    { label: "Pré-paie", price: `${eur(PREPAIE_PER_EMPLOYEE_CENTS)} / salarié (min. ${eur(PREPAIE_MIN_CENTS)})` },
    { label: "Fournisseurs", price: `${eur(FLAT_PRICE_CENTS.FOURNISSEURS)} HT / mois` },
    { label: "Complet", price: `${eur(FLAT_PRICE_CENTS.COMPLET)} HT / mois` },
  ]

  return (
    <div className="space-y-4">
      <PageBanner theme="entreprises" title="Abonnements Pilote" subtitle={<>Facturés par {billing?.name ?? "la société active"} · {nextMonth}</>} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/super-admin/entreprises" className="text-sm text-slate-600 hover:underline">← Entreprises</Link>
        <PrepareDraftsButton label={`Préparer les brouillons de ${monthWord}`} disabled={view.toPrepare === 0} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        {offers.map((o) => (
          <div key={o.label} className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">{o.label}</p><p className="font-medium">{o.price}</p></div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr><th className="p-3 font-normal">Société cliente</th><th className="p-3 font-normal">Offre</th><th className="p-3 font-normal">Depuis</th><th className="p-3 text-right font-normal">{nextMonth}</th></tr>
          </thead>
          <tbody>
            {view.rows.map((r) => (
              <tr key={r.companyId} className="border-t align-middle">
                <td className="p-3">{r.companyName}<span className="block text-xs text-slate-500">{r.employees} salarié{r.employees > 1 ? "s" : ""} actif{r.employees > 1 ? "s" : ""}</span></td>
                <td className="p-3">
                  <SubscriptionRowForm companyId={r.companyId} companyName={r.companyName} offer={r.subscription?.active ? r.subscription.offer : "NONE"} worksiteId={r.subscription?.worksiteId ?? null} worksites={view.worksites} />
                </td>
                <td className="p-3 text-slate-600">{r.subscription?.active ? fmtMonth(r.subscription.startMonth) : "—"}</td>
                <td className="p-3 text-right">
                  {r.nextMonthCents !== null ? `${eur(r.nextMonthCents)} HT` : "—"}
                  {r.preparedForMonth && <span className="block text-xs text-emerald-700">Brouillon préparé</span>}
                </td>
              </tr>
            ))}
            {view.rows.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-500">Aucune autre société active.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Le bouton prépare des brouillons de factures dans {billing?.name ?? "votre société"}, sur le chantier de facturation choisi pour chaque client :
        rien n&apos;est émis ni envoyé sans votre validation dans Factures. Mise en route : {eur(SETUP_FEE_CENTS)} HT, une fois, sur la première facture.
        {view.worksites.length === 0 && " Créez d'abord un client et un chantier « Abonnement Pilote » pour chaque société cliente."}
      </p>
    </div>
  )
}
