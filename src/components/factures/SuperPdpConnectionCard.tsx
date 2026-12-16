"use client"
// Lot PA2 — connexion du compte Super PDP de la société (plateforme agréée de facturation électronique).
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { disconnectSuperPdpAction } from "@/lib/actions/einvoice-transmission.actions"

export type SuperPdpCardState = "UNAVAILABLE" | "NOT_CONNECTED" | "CONNECTED" | "ERROR"

export function SuperPdpConnectionCard({ state, companyName, flash }: { state: SuperPdpCardState; companyName: string | null; flash: { ok: boolean; message: string } | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  async function disconnect() {
    if (!window.confirm("Déconnecter le compte Super PDP ?\n\nPlanificator ne pourra plus transmettre vos factures par la plateforme agréée tant que vous ne l'aurez pas reconnecté. Les factures déjà transmises restent sur Super PDP.")) return
    setBusy(true)
    try {
      const r = await disconnectSuperPdpAction()
      if (!r.ok) { toast.error(r.error); return }
      toast.success(r.message); router.refresh()
    } catch { toast.error("Erreur serveur : compte non déconnecté.") } finally { setBusy(false) }
  }
  return (
    <section id="super-pdp" className="space-y-2 rounded-md border p-4 text-sm">
      <h2 className="text-base font-semibold text-slate-900">Facture électronique — plateforme agréée Super PDP</h2>
      <p className="text-slate-600">Depuis septembre 2026, les factures entre entreprises passent par une plateforme agréée par l&apos;État. Connectez le compte Super PDP de votre société (création gratuite pendant la connexion si vous n&apos;en avez pas) : Planificator y déposera vos factures émises et en suivra le statut.</p>
      {flash && <p role="status" className={flash.ok ? "text-green-700" : "text-red-700"}>{flash.message}</p>}
      {state === "UNAVAILABLE" && <p className="text-amber-700">Connexion pas encore disponible sur ce serveur.</p>}
      {state === "CONNECTED" && <p className="text-green-700">Compte connecté{companyName ? ` : ${companyName}` : ""}.</p>}
      {state === "ERROR" && <p className="text-red-700">L&apos;autorisation Super PDP a expiré ou a été retirée : reconnectez le compte.</p>}
      {state === "NOT_CONNECTED" && <p className="text-slate-700">Aucun compte Super PDP connecté.</p>}
      <div className="flex flex-wrap gap-2">
        {(state === "NOT_CONNECTED" || state === "ERROR") && <Button size="sm" asChild><a href="/api/integrations/superpdp/connect">{state === "ERROR" ? "Reconnecter Super PDP" : "Connecter Super PDP"}</a></Button>}
        {(state === "CONNECTED" || state === "ERROR") && <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Déconnecter</Button>}
      </div>
    </section>
  )
}
