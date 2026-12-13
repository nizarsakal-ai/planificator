"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { demanderAbsence } from "@/lib/actions/absence.actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Plus, Loader2 } from "@/components/icons/icones"

const TYPE_LABELS: Record<string, string> = {
  VACATION: "Congé payé",
  SICK:     "Maladie",
  UNPAID:   "Congé sans solde",
  TRAINING: "Formation",
  OTHER:    "Autre",
}

/** Heures RH, lot 2 : types proposés seulement si la société les a activés (liste passée par la page). */
const EXTRA_TYPE_LABELS: Record<string, string> = { RTT: "RTT", COMP_REST: "Repos compensateur" }

const today = new Date().toISOString().split("T")[0]

export function DemanderAbsenceDialog({ extraTypes = [], halfDays = false }: { extraTypes?: readonly string[]; halfDays?: boolean }) {
  const router = useRouter()
  const [open,    setOpen]    = useState(false)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    const fd     = new FormData(e.currentTarget)
    const result = await demanderAbsence(fd)
    setLoading(false)
    if (result?.error) { toast.error(result.error); return }
    toast.success("Demande soumise. En attente de validation.")
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="bg-pf-primary hover:bg-pf-primary/90 text-white h-9 text-sm">
          <Plus className="h-4 w-4 mr-2" />
          Demander une absence
        </Button>
      </DialogTrigger>

      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">Demande d&apos;absence</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          <div className="space-y-1.5">
            <Label className="text-sm">Type d&apos;absence *</Label>
            <select
              name="type"
              defaultValue="VACATION"
              required
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-pf-primary/30"
            >
              {Object.entries(TYPE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
              {extraTypes.filter((v) => EXTRA_TYPE_LABELS[v]).map((v) => (
                <option key={v} value={v}>{EXTRA_TYPE_LABELS[v]}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-sm">Début *</Label>
              <Input type="date" name="startDate" defaultValue={today} required className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm">Fin *</Label>
              <Input type="date" name="endDate" defaultValue={today} required className="h-9 text-sm" />
            </div>
          </div>

          {halfDays && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium text-slate-700">Demi-journées <span className="font-normal text-slate-400">(optionnel)</span></legend>
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="startsAfternoon" value="oui" /> Le premier jour : l&apos;après-midi seulement</label>
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="endsAtNoon" value="oui" /> Le dernier jour : le matin seulement</label>
            </fieldset>
          )}

          <div className="space-y-1.5">
            <Label className="text-sm">Motif <span className="text-slate-400">(optionnel)</span></Label>
            <Input name="reason" placeholder="Raison de la demande…" className="h-9 text-sm" />
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" className="flex-1 h-9 text-sm" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 h-9 bg-pf-primary hover:bg-pf-primary/90 text-white text-sm">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
              Soumettre
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
