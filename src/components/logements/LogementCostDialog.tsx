"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Pencil } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { updateLogementCost } from "@/lib/actions/logement.actions"

type Props = {
  id: string
  teamName: string
  /** Prix actuel en centimes, ou null. */
  totalPriceCents: number | null
  /** Date limite actuelle « AAAA-MM-JJ », ou null. */
  freeCancellationUntil: string | null
  /** Date d'arrivée « AAAA-MM-JJ » (borne haute de la date limite). */
  startDate: string
}

export function LogementCostDialog({ id, teamName, totalPriceCents, freeCancellationUntil, startDate }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [price, setPrice] = useState(totalPriceCents == null ? "" : (totalPriceCents / 100).toFixed(2).replace(".", ","))
  const [until, setUntil] = useState(freeCancellationUntil ?? "")
  const empty = totalPriceCents == null && !freeCancellationUntil

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    const fd = new FormData()
    fd.set("totalPrice", price)
    fd.set("freeCancellationUntil", until)
    const result = await updateLogementCost(id, fd)
    setLoading(false)
    if (result?.error) {
      toast.error(result.error)
      return
    }
    toast.success("Coût enregistré.")
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 text-xs px-2 py-1 rounded text-slate-400 hover:text-pf-primary-ink"
          title="Prix et annulation"
        >
          <Pencil className="h-3.5 w-3.5" />
          {empty && "Prix"}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Prix et annulation · {teamName}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`price-${id}`} className="text-xs text-slate-500">Prix total du séjour (€)</Label>
            <Input
              id={`price-${id}`}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="312,50"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`until-${id}`} className="text-xs text-slate-500">Annulation gratuite jusqu&apos;au (inclus)</Label>
            <Input
              id={`until-${id}`}
              type="date"
              value={until}
              max={startDate}
              onChange={(e) => setUntil(e.target.value)}
            />
            <p className="text-[11px] text-slate-400">Laisser vide si la réservation n&apos;est pas remboursable.</p>
          </div>
          <Button type="submit" disabled={loading} className="w-full bg-pf-primary hover:bg-pf-primary/90">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enregistrer"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
