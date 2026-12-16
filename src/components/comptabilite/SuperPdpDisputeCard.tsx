"use client"
// Lot PA8 : facture reçue par Super PDP et encore à valider — écart signalé au fournisseur (statut « en litige »).
import { useId, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { disputeSuperPdpInvoiceAction } from "@/lib/actions/accounting-c5.actions"
import { DISPUTE_REASONS } from "@/lib/billing/einvoice/refusal-reasons"

/** sentReason : null tant que rien n'est envoyé ; sinon le libellé du motif transmis (éventuellement vide). */
export function SuperPdpDisputeCard({ id, sentReason }: { id: string; sentReason: string | null }) {
  const router = useRouter()
  const selectId = useId()
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const locked = busy || refreshing
  async function send() {
    if (!reason) { toast.error("Choisissez le motif du litige."); return }
    const label = DISPUTE_REASONS.find((r) => r.code === reason)?.label ?? reason
    if (!window.confirm(`Signaler au fournisseur un litige sur cette facture (motif : ${label}) ? La facture reste à valider.`)) return
    setBusy(true)
    try {
      const r = await disputeSuperPdpInvoiceAction(id, reason)
      if (!r.ok) { toast.error(r.error); return }
      toast.success(r.already ? "Le litige avait déjà été signalé." : "Litige signalé au fournisseur par Super PDP.")
      startRefresh(() => router.refresh())
    } catch {
      toast.error("Envoi impossible pour le moment. Réessayez dans quelques minutes.")
    } finally { setBusy(false) }
  }
  return (
    <Card><CardContent className="space-y-2 p-4 text-sm">
      <p className="font-medium text-slate-700">Facture reçue par la plateforme agréée Super PDP</p>
      {sentReason !== null ? (
        <p className="text-slate-600">Litige signalé au fournisseur{sentReason ? ` (${sentReason})` : ""}. Une fois l&apos;écart réglé, validez la facture, ou rejetez-la puis refusez-la.</p>
      ) : (
        <>
          <p className="text-slate-600">Un écart avec la commande ou la livraison ? Signalez-le au fournisseur par la plateforme. La facture reste à valider.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label htmlFor={selectId} className="sr-only">Motif du litige</label>
            <select id={selectId} value={reason} onChange={(e) => setReason(e.target.value)} disabled={locked} className="h-9 rounded-md border border-slate-300 bg-white px-2">
              <option value="">Motif du litige…</option>
              {DISPUTE_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
            <Button type="button" variant="outline" disabled={locked} aria-busy={locked} onClick={() => { void send() }}>
              {locked && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Signaler un litige au fournisseur
            </Button>
          </div>
        </>
      )}
    </CardContent></Card>
  )
}
