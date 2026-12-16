"use client"

import { useState } from "react"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { Archive, ArchiveRestore, CalendarClock, CalendarDays, CheckCircle2, ChevronDown, Download, HardHat, RotateCcw, Trash2, XCircle } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { CANCEL_REASON_MAX, canCancelWorksite } from "@/lib/chantiers/worksite-cancellation-policy"
import type { CancellationPreview } from "@/lib/chantiers/worksite-cancellation-impact"
import { updateChantierStatus, prolongerChantier, decalerChantier, cancelChantier, deleteChantier, previewChantierCancellation, restoreChantier } from "@/lib/actions/chantier.actions"

interface Props {
  worksiteId: string
  worksiteName: string
  currentStatus: string
  endDate: Date | null
}

/** Toutes les actions d'un chantier (administrateurs), rangées dans un seul menu déroulant discret. */
export function ChantierActionsMenu({ worksiteId, worksiteName, currentStatus, endDate }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [dialog, setDialog] = useState<"extend" | "delay" | "cancel" | "delete" | null>(null)
  const [newEndDate, setNewEndDate] = useState("")
  const [reason, setReason] = useState("")
  const [delayedUntil, setDelayedUntil] = useState("")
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
      setDialog(null)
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
      setDialog(null)
      setDelayedUntil("")
      router.refresh()
    }
  }

  const openCancel = () => {
    setDialog("cancel")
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
      setDialog(null)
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

  const handleDelete = async () => {
    setLoading(true)
    const result = await deleteChantier(worksiteId)
    setLoading(false)
    if (result?.error) {
      toast.error(result.error)
      setDialog(null)
    } else {
      toast.success("Chantier supprimé.")
      router.push("/chantiers")
    }
  }

  const minDateStr = endDate
    ? (() => {
        const minDate = new Date(endDate)
        minDate.setDate(minDate.getDate() + 1)
        return minDate.toISOString().split("T")[0]
      })()
    : undefined

  const running = ["IN_PROGRESS", "EXTENDED"].includes(currentStatus)
  const close = (open: boolean) => { if (!open) setDialog(null) }
  const icon = "mr-2 h-4 w-4 text-slate-400"

  return (
    <>
      {/* modal={false} : évite le verrouillage du body quand l'item ouvre un Dialog (Radix). */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs text-slate-600" disabled={loading}>
            Actions <ChevronDown className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {currentStatus === "PLANNED" && (
            <DropdownMenuItem onSelect={() => void handleStatus("IN_PROGRESS")}><HardHat className={icon} />Démarrer le chantier</DropdownMenuItem>
          )}
          {running && (
            <>
              <DropdownMenuItem onSelect={() => void handleStatus("COMPLETED")}><CheckCircle2 className={icon} />Marquer comme terminé</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("extend")}><CalendarDays className={icon} />Prolonger</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("delay")}><CalendarClock className={icon} />Décaler</DropdownMenuItem>
            </>
          )}
          {currentStatus === "DELAYED" && (
            <>
              <DropdownMenuItem onSelect={() => void handleStatus("IN_PROGRESS")}><HardHat className={icon} />Reprendre le chantier</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("delay")}><CalendarClock className={icon} />Modifier le décalage</DropdownMenuItem>
            </>
          )}
          {currentStatus === "COMPLETED" && (
            <DropdownMenuItem onSelect={() => void handleStatus("ARCHIVED")}><Archive className={icon} />Archiver</DropdownMenuItem>
          )}
          {currentStatus === "ARCHIVED" && (
            <DropdownMenuItem onSelect={() => void handleStatus("COMPLETED")} className="items-start">
              <ArchiveRestore className={icon} />
              <span>Désarchiver le chantier<span className="block text-xs text-slate-500">« Terminé » pour 15 jours : photos de nouveau possibles.</span></span>
            </DropdownMenuItem>
          )}
          {currentStatus === "CANCELLED" && (
            <DropdownMenuItem onSelect={() => void handleRestore()} className="items-start">
              <RotateCcw className={icon} />
              <span>Remettre en route<span className="block text-xs text-slate-500">Équipes, tournées et matériel sont à prévoir de nouveau.</span></span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <a href={`/api/pdf/chantier/${worksiteId}`} target="_blank" rel="noopener noreferrer"><Download className={icon} />Export PDF</a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {canCancelWorksite(currentStatus) && (
            <DropdownMenuItem onSelect={openCancel} className="text-red-600 focus:text-red-600"><XCircle className="mr-2 h-4 w-4" />Annuler le chantier</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDialog("delete")} className="text-red-600 focus:text-red-600"><Trash2 className="mr-2 h-4 w-4" />Supprimer</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialog === "extend"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Prolonger le chantier</DialogTitle>
            <DialogDescription>La nouvelle date de fin doit être après la date actuelle.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-end-date">Nouvelle date de fin *</Label>
              <Input id="new-end-date" type="date" min={minDateStr} value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="extend-reason">Raison (facultatif)</Label>
              <Input id="extend-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={loading}>Retour</Button>
            <Button onClick={() => void handleProlonger()} disabled={loading || !newEndDate}>Prolonger</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "delay"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Décaler le chantier</DialogTitle>
            <DialogDescription>Le chantier reprendra automatiquement à la date choisie.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="delayed-until">Date de reprise prévue *</Label>
            <Input id="delayed-until" type="date" min={new Date().toISOString().split("T")[0]} value={delayedUntil} onChange={(e) => setDelayedUntil(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={loading}>Retour</Button>
            <Button onClick={() => void handleDecaler()} disabled={loading || !delayedUntil}>Décaler</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "cancel"} onOpenChange={close}>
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
            <Button variant="outline" onClick={() => setDialog(null)} disabled={loading}>Retour</Button>
            <Button variant="destructive" onClick={() => void handleCancel()} disabled={loading || !cancelReason.trim() || preview === "loading"}>
              {loading ? "Annulation…" : "Confirmer l'annulation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "delete"} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer le chantier ?</DialogTitle>
            <DialogDescription>
              Le chantier <strong>{worksiteName}</strong> et toutes ses affectations seront définitivement supprimés. Cette action est irréversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={loading}>Retour</Button>
            <Button variant="destructive" onClick={() => void handleDelete()} disabled={loading}>{loading ? "Suppression…" : "Supprimer définitivement"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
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
