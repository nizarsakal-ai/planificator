"use client"

import { useState } from "react"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { CANCEL_REASON_MAX, canCancelWorksite } from "@/lib/chantiers/worksite-cancellation-policy"
import type { CancellationPreview } from "@/lib/chantiers/worksite-cancellation-impact"
import { updateChantierStatus, prolongerChantier, decalerChantier, cancelChantier, previewChantierCancellation, restoreChantier } from "@/lib/actions/chantier.actions"

interface Props {
  worksiteId: string
  currentStatus: string
  endDate: Date | null
}

export function ChantierStatusActions({ worksiteId, currentStatus, endDate }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [showProlonger, setShowProlonger] = useState(false)
  const [showDecaler, setShowDecaler] = useState(false)
  const [newEndDate, setNewEndDate] = useState("")
  const [reason, setReason] = useState("")
  const [delayedUntil, setDelayedUntil] = useState("")
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [preview, setPreview] = useState<CancellationPreview | "loading" | "error">("loading")

  const handleStatus = async (status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "ARCHIVED") => {
    setLoading(true)
    const result = await updateChantierStatus(worksiteId, status)
    setLoading(false)
    if (result?.error) {
      toast.error(result.error)
    } else {
      toast.success("Statut mis à jour.")
      router.refresh()
    }
  }

  const handleProlonger = async () => {
    if (!newEndDate) { toast.error("Veuillez saisir une nouvelle date."); return }
    setLoading(true)
    const formData = new FormData()
    formData.append("newEndDate", newEndDate)
    formData.append("reason", reason)
    const result = await prolongerChantier(worksiteId, formData)
    setLoading(false)
    if (result?.error) {
      toast.error(result.error)
    } else {
      toast.success("Chantier prolongé.")
      setShowProlonger(false)
      setNewEndDate("")
      setReason("")
      router.refresh()
    }
  }

  const handleDecaler = async () => {
    if (!delayedUntil) { toast.error("Veuillez saisir une date de décalage."); return }
    setLoading(true)
    const formData = new FormData()
    formData.append("delayedUntil", delayedUntil)
    const result = await decalerChantier(worksiteId, formData)
    setLoading(false)
    if (result?.error) {
      toast.error(result.error)
    } else {
      toast.success("Chantier décalé.")
      setShowDecaler(false)
      setDelayedUntil("")
      router.refresh()
    }
  }

  const openCancel = (open: boolean) => {
    setCancelOpen(open)
    if (!open) return
    setPreview("loading")
    previewChantierCancellation(worksiteId).then((r) => setPreview("preview" in r ? r.preview : "error"), () => setPreview("error"))
  }

  const handleCancel = async () => {
    if (!cancelReason.trim()) { toast.error("Indiquez le motif de l'annulation."); return }
    setLoading(true)
    try {
      const result = await cancelChantier(worksiteId, cancelReason)
      if (result.error) { toast.error(result.error); return }
      toast.success(result.followUps ? `Chantier annulé. Reste à faire : ${result.followUps} demande${result.followUps > 1 ? "s" : ""} (voir Tâches).` : "Chantier annulé.")
      setCancelOpen(false)
      setCancelReason("")
      router.refresh()
    } catch {
      toast.error("Erreur serveur : chantier non annulé.")
    } finally {
      setLoading(false)
    }
  }

  const handleRestore = async () => {
    setLoading(true)
    try {
      const result = await restoreChantier(worksiteId)
      if (result.error) { toast.error(result.error); return }
      toast.success("Chantier remis en route.")
      router.refresh()
    } catch {
      toast.error("Erreur serveur : chantier non remis en route.")
    } finally {
      setLoading(false)
    }
  }

  const minDateStr = endDate
    ? (() => {
        const minDate = new Date(endDate)
        minDate.setDate(minDate.getDate() + 1)
        return minDate.toISOString().split("T")[0]
      })()
    : undefined

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold text-slate-700">Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {currentStatus === "PLANNED" && (
          <Button
            className="w-full bg-pf-primary hover:bg-pf-primary/90"
            onClick={() => handleStatus("IN_PROGRESS")}
            disabled={loading}
          >
            Démarrer le chantier
          </Button>
        )}

        {["IN_PROGRESS", "EXTENDED"].includes(currentStatus) && (
          <>
            <Button
              className="w-full bg-green-600 hover:bg-green-700"
              onClick={() => handleStatus("COMPLETED")}
              disabled={loading}
            >
              Marquer comme terminé
            </Button>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => { setShowProlonger(!showProlonger); setShowDecaler(false) }}
              disabled={loading}
            >
              Prolonger le chantier
            </Button>
            <Button
              variant="outline"
              className="w-full border-orange-300 text-orange-600 hover:bg-orange-50"
              onClick={() => { setShowDecaler(!showDecaler); setShowProlonger(false) }}
              disabled={loading}
            >
              Chantier Décalé
            </Button>
          </>
        )}

        {currentStatus === "DELAYED" && (
          <>
            <Button
              className="w-full bg-pf-primary hover:bg-pf-primary/90"
              onClick={() => handleStatus("IN_PROGRESS")}
              disabled={loading}
            >
              Reprendre le chantier
            </Button>
            <Button
              variant="outline"
              className="w-full border-orange-300 text-orange-600 hover:bg-orange-50"
              onClick={() => { setShowDecaler(!showDecaler); setShowProlonger(false) }}
              disabled={loading}
            >
              Modifier le décalage
            </Button>
          </>
        )}

        {currentStatus === "COMPLETED" && (
          <Button
            variant="outline"
            className="w-full text-slate-500"
            onClick={() => handleStatus("ARCHIVED")}
            disabled={loading}
          >
            Archiver
          </Button>
        )}

        {currentStatus === "ARCHIVED" && (
          <>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => handleStatus("COMPLETED")}
              disabled={loading}
            >
              Désarchiver le chantier
            </Button>
            <p className="text-xs text-slate-500">
              Le chantier repasse en « terminé » pour 15 jours : les photos d&apos;engins peuvent de nouveau être ajoutées et envoyées.
            </p>
          </>
        )}

        {showProlonger && (
          <div className="border rounded-lg p-3 space-y-3 mt-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Nouvelle date de fin *</Label>
              <Input
                type="date"
                min={minDateStr}
                value={newEndDate}
                onChange={(e) => setNewEndDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Raison (optionnel)</Label>
              <Input
                placeholder="Raison de la prolongation..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <Button
              className="w-full bg-pf-primary hover:bg-pf-primary/90"
              onClick={handleProlonger}
              disabled={loading}
            >
              Confirmer la prolongation
            </Button>
          </div>
        )}

        {showDecaler && (
          <div className="border border-orange-200 rounded-lg p-3 space-y-3 mt-2 bg-orange-50/50">
            <div className="space-y-1.5">
              <Label className="text-xs text-orange-700">Date de reprise prévue *</Label>
              <Input
                type="date"
                min={new Date().toISOString().split("T")[0]}
                value={delayedUntil}
                onChange={(e) => setDelayedUntil(e.target.value)}
                className="border-orange-200 focus-visible:ring-orange-400"
              />
            </div>
            <Button
              className="w-full bg-orange-500 hover:bg-orange-600"
              onClick={handleDecaler}
              disabled={loading}
            >
              Confirmer le décalage
            </Button>
          </div>
        )}

        {currentStatus === "CANCELLED" && (
          <>
            <Button variant="outline" className="w-full" onClick={() => void handleRestore()} disabled={loading}>
              Remettre en route
            </Button>
            <p className="text-xs text-slate-500">
              Le chantier repasse en « planifié ». Équipes, tournées et matériel sont à prévoir de nouveau.
            </p>
          </>
        )}

        {canCancelWorksite(currentStatus) && (
          <Dialog open={cancelOpen} onOpenChange={openCancel}>
            <DialogTrigger asChild>
              <Button variant="outline" className="w-full border-red-200 text-red-600 hover:bg-red-50" disabled={loading}>
                Annuler le chantier
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Annuler ce chantier ?</DialogTitle>
                <DialogDescription>
                  Les équipes sont retirées du planning à partir d&apos;aujourd&apos;hui (la journée en cours est gardée si quelqu&apos;un a déjà
                  pointé) et leurs chefs sont prévenus dans l&apos;application. Le chantier, ses documents, ses devis et ses factures sont conservés.
                </DialogDescription>
              </DialogHeader>
              <CancellationSummary preview={preview} />
              <div className="space-y-1.5">
                <Label htmlFor="cancel-reason">Motif *</Label>
                <Textarea
                  id="cancel-reason"
                  rows={3}
                  maxLength={CANCEL_REASON_MAX}
                  placeholder="Exemple : annulé par le client"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={loading}>Retour</Button>
                <Button variant="destructive" onClick={() => void handleCancel()} disabled={loading || !cancelReason.trim() || preview === "loading"}>
                  {loading ? "Annulation…" : "Confirmer l'annulation"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </CardContent>
    </Card>
  )
}

function CancellationSummary({ preview }: { preview: CancellationPreview | "loading" | "error" }) {
  if (preview === "loading") return <p className="text-sm text-slate-500">Recherche de ce qui suit ce chantier…</p>
  if (preview === "error") return <p className="text-sm text-amber-700">Impossible d&apos;afficher ce qui suit ce chantier. Les demandes à faire seront listées après l&apos;annulation.</p>
  const automatic = [
    ...(preview.days > 0 ? [`${preview.days} jour${preview.days > 1 ? "s" : ""} d'équipe retiré${preview.days > 1 ? "s" : ""} du planning`] : []),
    ...preview.tours.map((t) => `Tournée : ${t}`),
    ...preview.equipment.map((e) => `Matériel réservé : ${e}`),
  ]
  if (automatic.length === 0 && preview.followUps.length === 0) return <p className="text-sm text-slate-500">Rien d&apos;autre n&apos;est prévu pour ce chantier.</p>
  return (
    <div className="space-y-3 text-sm">
      {automatic.length > 0 && (
        <div className="rounded-md bg-slate-50 p-3">
          <p className="font-medium text-slate-700">Annulé automatiquement</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-600">{automatic.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      {preview.followUps.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-800">
          <p className="font-medium">À faire par vous (une tâche urgente est créée)</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{preview.followUps.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
    </div>
  )
}
