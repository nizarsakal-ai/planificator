// Cautions du matériel loué : à recevoir, détenues, à rendre, soldées. Drapeau EQUIPMENT_RENTAL_ENABLED + ADMIN/SUPER_ADMIN.
import Link from "next/link"
import { PageBanner } from "@/components/layout/PageBanner"
import { Wrench } from "@/components/icons/icones"
import { prisma } from "@/lib/prisma"
import { equipmentPageAccess } from "@/lib/equipment/access"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { bookingsWithoutDeposit, listDeposits, type DepositRow } from "@/lib/equipment/deposit.service"
import { DEPOSIT_METHODS, DEPOSIT_REASON_MAX, DEPOSIT_STATE_LABEL, type DepositState } from "@/lib/equipment/deposit.core"
import { cancelDepositReceiptAction, receiveDepositAction, setDepositAmountAction, settleDepositAction } from "@/lib/actions/equipment.actions"
import { formatEuro } from "@/lib/billing/money"
import { parisToday } from "@/lib/equipment/equipment.core"
import { serverNow } from "@/lib/billing/clock"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"
import { fmtDay, fmtInstant, lastDayOf } from "@/components/equipment/labels"

const STATE_CLASS: Record<DepositState, string> = {
  TO_RETURN: "bg-red-50 text-red-600", TO_RECEIVE: "bg-amber-50 text-amber-700", HELD: "bg-blue-50 text-blue-700", RETURNED: "bg-green-50 text-green-700", RETAINED: "bg-slate-100 text-slate-700",
}
const euro = (cents: number) => formatEuro(BigInt(cents))
const summary = "cursor-pointer text-xs text-slate-500 underline"

function Actions({ row: r, today }: { row: DepositRow; today: string }) {
  const id = <input type="hidden" name="bookingId" value={r.id} />
  const date = <Input name="on" type="date" required defaultValue={today} max={today} aria-label="Date" className="h-8 w-36 text-xs" />
  if (r.state === "TO_RECEIVE") {
    return (
      <form action={receiveDepositAction} className="flex flex-wrap items-center justify-end gap-2">{id}
        <select name="method" required defaultValue="" className={`${SELECT_CLASS} h-8 text-xs`} aria-label="Mode de réception"><option value="" disabled>Reçue par…</option>{Object.entries(DEPOSIT_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        {date}<Button type="submit" size="sm" variant="outline" className="h-8 text-xs">Reçue</Button>
      </form>
    )
  }
  if (r.state === "TO_RETURN") {
    return (
      <div className="space-y-2">
        <form action={settleDepositAction} className="flex flex-wrap items-center justify-end gap-2">{id}<input type="hidden" name="retained" value="0" />{date}<Button type="submit" size="sm" className="h-8 text-xs">Rendue en entier</Button></form>
        <details className="text-right"><summary className={summary}>Retenir une partie</summary>
          <form action={settleDepositAction} className="mt-2 flex flex-wrap items-center justify-end gap-2">{id}
            <Input name="retained" inputMode="decimal" required placeholder="Montant retenu €" aria-label="Montant retenu" className="h-8 w-36 text-xs" />
            <Input name="reason" required maxLength={DEPOSIT_REASON_MAX} placeholder="Motif : matériel abîmé…" aria-label="Motif" className="h-8 w-56 text-xs" />
            {date}<Button type="submit" size="sm" variant="outline" className="h-8 text-xs">Enregistrer</Button>
          </form>
        </details>
      </div>
    )
  }
  if (r.state === "HELD") {
    return <details className="text-right"><summary className={summary}>Corriger</summary><form action={cancelDepositReceiptAction} className="mt-2 flex justify-end">{id}<Button type="submit" size="sm" variant="outline" className="h-8 text-xs">Reçue par erreur</Button></form></details>
  }
  return null
}

function detail(r: DepositRow): string {
  const received = r.receivedOn && r.method ? `Reçue le ${fmtDay(r.receivedOn)} (${DEPOSIT_METHODS[r.method].toLowerCase()})` : ""
  if (r.state === "RETAINED") return `${euro(r.retainedCents)} retenus, ${euro(r.cents - r.retainedCents)} rendus le ${fmtDay(r.settledOn!)} : ${r.reason}`
  if (r.state === "RETURNED") return `Rendue le ${fmtDay(r.settledOn!)}`
  if (r.state === "TO_RETURN") return `${received}. ${r.returnedAt ? `Matériel rentré le ${fmtInstant(r.returnedAt).slice(0, 10)}` : "Réservation annulée"}`
  if (r.state === "HELD") return `${received}. Retour prévu le ${lastDayOf(r.endAt)}`
  return `Départ prévu le ${fmtDay(r.startAt)}`
}

function Table({ rows, today, empty }: { rows: DepositRow[]; today: string; empty: string }) {
  if (rows.length === 0) return <p className="p-6 text-center text-sm text-slate-400">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Client et chantier</th><th className="px-3 py-2">Matériel</th><th className="px-3 py-2 text-right">Caution</th><th className="px-3 py-2">État</th><th className="px-3 py-2 text-right">À faire</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t align-top">
              <td className="px-3 py-2"><p className="font-medium text-slate-900">{r.clientName ?? "Sans client"}</p>{r.worksite && <Link href={`/chantiers/${r.worksite.id}`} className="text-xs text-slate-500 hover:underline">{r.worksite.name}</Link>}</td>
              <td className="px-3 py-2"><Link href={`/materiel/${r.equipment.id}`} className="text-pf-primary-ink hover:underline">{r.equipment.name}</Link><p className="text-xs text-slate-500">{r.equipment.number}</p></td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{euro(r.cents)}</td>
              <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_CLASS[r.state]}`}>{DEPOSIT_STATE_LABEL[r.state]}</span><p className="mt-1 max-w-xs text-xs text-slate-500">{detail(r)}</p></td>
              <td className="px-3 py-2 text-right"><Actions row={r} today={today} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default async function DepositsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await equipmentPageAccess()
  // Rôle ou société non habilités : refus rendu sur place, avant toute lecture métier.
  if (!ctx) return <AdminOnlyNotice />
  const params = await searchParams
  const [deposits, bookings] = await Promise.all([listDeposits(prisma, ctx.companyId), bookingsWithoutDeposit(prisma, ctx.companyId)])
  const today = parisToday(serverNow()).toISOString().slice(0, 10)

  return (
    <div className="space-y-4">
      <PageBanner theme="materiel" title="Cautions" subtitle={<>{euro(deposits.heldCents)} détenus{deposits.toReturn > 0 ? ` · ${deposits.toReturn} à rendre` : ""}</>} />
      <div className="flex justify-end"><Button variant="outline" size="sm" asChild><Link href="/materiel"><Wrench className="h-4 w-4" /> Parc</Link></Button></div>
      <StockFlash params={params} />
      <Card><CardContent className="p-0"><Table rows={deposits.open} today={today} empty="Aucune caution en cours." /></CardContent></Card>

      {bookings.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm text-slate-600">Ajouter une caution à une réservation</summary>
          <form action={setDepositAmountAction} className="mt-3 flex flex-wrap items-center gap-2">
            <select name="bookingId" required defaultValue="" className={`${SELECT_CLASS} max-w-full`} aria-label="Réservation"><option value="" disabled>Choisir la réservation</option>{bookings.map((b) => <option key={b.id} value={b.id}>{fmtDay(b.startAt)} · {b.equipment.name} ({b.equipment.number}){b.worksite ? ` · ${b.worksite.name}` : ""}</option>)}</select>
            <Input name="deposit" inputMode="decimal" required placeholder="Montant €" aria-label="Montant de la caution" className="w-32" />
            <Button type="submit" size="sm" variant="outline">Ajouter</Button>
          </form>
        </details>
      )}

      {deposits.settled.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white"><summary className="cursor-pointer p-3 text-sm text-slate-600">Cautions terminées ({deposits.settled.length})</summary><Table rows={deposits.settled} today={today} empty="" /></details>
      )}
      <p className="text-xs text-slate-500">Suivi seulement : aucune facture ni aucun remboursement n&apos;est créé automatiquement.</p>
    </div>
  )
}
