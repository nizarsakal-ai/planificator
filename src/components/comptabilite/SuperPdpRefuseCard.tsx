"use client"
// Lot PA6 : facture reçue par Super PDP et rejetée — refus transmis au fournisseur par la plateforme, avec un motif normalisé.
import { useId, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { refuseSuperPdpInvoiceAction } from "@/lib/actions/accounting-c5.actions"
import { REFUSAL_REASONS } from "@/lib/billing/einvoice/refusal-reasons"

export function SuperPdpRefuseCard({ id, sent }: { id: string; sent: boolean }) {
  const router = useRouter()
  const selectId = useId()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const locked = busy || refreshing
  async function send() {
    if (!reason) { toast.error("Choisissez le motif du refus."); return }
    const label = REFUSAL_REASONS.find((r) => r.code === reason)?.label ?? reason
    if (!window.confirm(`Envoyer au fournisseur le refus de cette facture (motif : ${label}) ? Ce statut est définitif.`)) return
    setBusy(true)
    try {
      const r = await refuseSuperPdpInvoiceAction(id, reason)
      if (!r.ok) { toast.error(r.error); return }
      toast.success(r.already ? "Le refus avait déjà été transmis." : "Refus transmis au fournisseur par Super PDP.")
      startRefresh(() => router.refresh())
    } catch {
      toast.error("Envoi impossible pour le moment. Réessayez dans quelques minutes.")
    } finally { setBusy(false) }
  }
  return (
    <Card><CardContent className="space-y-2 p-4 text-sm">
      <p className="font-medium text-slate-700">Facture reçue par la plateforme agréée Super PDP</p>
      {sent ? (
        <p className="text-slate-600">Refus transmis au fournisseur.</p>
      ) : (
        <>
          <p className="text-slate-600">Facture rejetée : vous pouvez en informer le fournisseur par la plateforme. Le refus est définitif ; le fournisseur devra émettre une nouvelle facture ou un avoir.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label htmlFor={selectId} className="sr-only">Motif du refus</label>
            <select id={selectId} value={reason} onChange={(e) => setReason(e.target.value)} disabled={locked} className="h-9 rounded-md border border-slate-300 bg-white px-2">
              <option value="">Motif du refus…</option>
              {REFUSAL_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
            <Button type="button" variant="outline" disabled={locked} aria-busy={locked} onClick={() => { void send() }}>
              {locked && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Refuser auprès du fournisseur
            </Button>
          </div>
        </>
      )}
    </CardContent></Card>
  )
}
