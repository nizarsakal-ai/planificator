"use client"
// Lots PA1-PA4 — transmission de la facture émise à la plateforme agréée (Super PDP) et suivi de son statut.
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { declareEInvoiceCollectedAction, getEInvoiceTransmissionAction, transmitEInvoiceAction } from "@/lib/actions/einvoice-transmission.actions"
import type { TransmissionView } from "@/lib/billing/einvoice/transmission.service"

const TONE: Record<string, string> = { ok: "text-green-700", error: "text-red-700", pending: "text-slate-700" }
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" }) }

export function EInvoiceTransmissionCard({ invoiceId, number }: { invoiceId: string; number: string }) {
  const [view, setView] = useState<TransmissionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const r = await getEInvoiceTransmissionAction(invoiceId)
      if (r.ok) setView(r.view); else setError(r.error)
    } catch { setError("Suivi indisponible pour le moment.") }
  }, [invoiceId])
  useEffect(() => { void load() }, [load])

  if (view?.state === "DISABLED") return null

  async function send() {
    if (!window.confirm(`Transmettre la facture ${number} à votre client par la plateforme agréée Super PDP ?\n\nLa facture électronique a valeur d'original : une fois transmise, elle ne peut plus être retirée (corrigez-la par un avoir).`)) return
    setBusy(true)
    try {
      const r = await transmitEInvoiceAction(invoiceId)
      if (!r.ok) { toast.error(r.error); return }
      toast.success(`Facture ${number} déposée : ${r.label.toLowerCase()}.`)
      await load()
    } catch { toast.error("Erreur serveur : facture non transmise.") } finally { setBusy(false) }
  }

  async function declare() {
    if (!window.confirm(`Déclarer la facture ${number} encaissée auprès de la plateforme agréée Super PDP ?\n\nLe client et l'administration fiscale en seront informés.`)) return
    setBusy(true)
    try {
      const r = await declareEInvoiceCollectedAction(invoiceId)
      if (!r.ok) { toast.error(r.error); return }
      toast.success(r.already ? `Facture ${number} déjà déclarée encaissée.` : `Facture ${number} déclarée encaissée.`)
      await load()
    } catch { toast.error("Erreur serveur : encaissement non déclaré.") } finally { setBusy(false) }
  }

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <div>
          <p className="text-xs text-slate-500">Facture électronique — plateforme agréée Super PDP</p>
          {view === null && !error && <p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Lecture du suivi…</p>}
          {error && <p className="text-red-700">{error}</p>}
          {view?.state === "UNAVAILABLE" && <p className="text-amber-700">{view.message}</p>}
          {view?.state === "NOT_SENT" && <p className="text-slate-700">Pas encore transmise.</p>}
          {view?.state === "NOT_SENT" && view.directory === "LISTED" && <p className="text-xs text-emerald-700">Client inscrit dans l&apos;annuaire de la facturation électronique : la plateforme pourra lui remettre la facture.</p>}
          {view?.state === "NOT_SENT" && view.directory === "NOT_LISTED" && <p className="text-xs text-amber-700">Client absent de l&apos;annuaire de la facturation électronique : la plateforme ne pourra pas encore lui remettre la facture. Vérifiez son SIREN ou envoyez-lui le PDF habituel.</p>}
          {view?.state === "NOT_SENT" && view.directory === "NO_SIREN" && <p className="text-xs text-amber-700">SIREN du client manquant : complétez sa fiche (SIRET) avant de transmettre.</p>}
          {view?.state === "NOT_SENT" && view.directory === "UNKNOWN" && <p className="text-xs text-slate-500">Annuaire de la facturation électronique illisible pour le moment.</p>}
          {view?.state === "NOT_CONNECTED" && <p className="text-slate-700">Compte Super PDP de la société non connecté. <Link className="underline" href="/factures/parametres#super-pdp">Le connecter dans Paramètres de facturation</Link></p>}
          {view?.state === "SENT" && (
            <p className={TONE[view.status?.tone ?? "pending"]}>
              {view.status ? <>{view.status.label}{when(view.status.at) && <span className="text-slate-500"> — {when(view.status.at)}</span>}</> : "Déposée, en attente de traitement."}
              {view.status?.reason && <span className="block text-xs text-slate-600">Motif : {view.status.reason}</span>}
            </p>
          )}
          {view?.state === "SENT" && view.collection === "TO_DECLARE" && <p className="text-xs text-amber-700">Payée : encaissement pas encore déclaré à la plateforme.</p>}
          {view?.state === "SENT" && view.collection === "MANUAL" && <p className="text-xs text-amber-700">Soldée en partie par avoir : déclarez le montant encaissé dans votre espace Super PDP.</p>}
        </div>
        <div className="flex gap-2">
          {view?.state === "NOT_SENT" && <Button size="sm" disabled={busy} onClick={() => void send()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Transmettre par la plateforme</Button>}
          {view?.state === "SENT" && view.collection === "TO_DECLARE" && <Button size="sm" disabled={busy} onClick={() => void declare()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Déclarer l&apos;encaissement</Button>}
          {(view?.state === "SENT" || view?.state === "UNAVAILABLE" || error) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>Actualiser</Button>}
        </div>
      </CardContent>
    </Card>
  )
}
