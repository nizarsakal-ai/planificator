"use client"
// Lot PA3 : « Récupérer les factures reçues » — importe les factures fournisseurs reçues sur Super PDP, enregistrées « À valider ».
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { importSuperPdpInvoicesAction } from "@/lib/actions/accounting-c5.actions"

export function SuperPdpImportButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const locked = busy || refreshing
  async function run() {
    setBusy(true)
    try {
      const r = await importSuperPdpInvoicesAction()
      if (!r.ok) { toast.error(r.error); return }
      if (r.imported > 0) toast.success(r.message); else toast.info(r.message)
      startRefresh(() => router.refresh())
    } catch {
      toast.error("Récupération impossible pour le moment. Réessayez dans quelques minutes.")
    } finally { setBusy(false) }
  }
  return (
    <Button type="button" variant="outline" disabled={locked} aria-busy={locked} onClick={() => { void run() }}>
      {locked && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Récupérer les factures reçues (Super PDP)
    </Button>
  )
}
