"use client"
import { useEffect, useState } from "react"
import { callJson } from "./space-client"

type State = { mode: "NONE" | "GOOGLE" | "OVH"; total: number }
type Batch = { copied: number; already: number; failed: number; remaining: number; switched: boolean; mode: "GOOGLE" | "OVH"; next: string | null }

/** Recopie unique du coffre RH vers OVH : visible seulement tant que le coffre est sur Google Drive. */
export function HrStorageMigration() {
  const [state, setState] = useState<State | null>(null)
  const [running, setRunning] = useState(false), [done, setDone] = useState(0), [failed, setFailed] = useState(0)
  const [message, setMessage] = useState(""), [error, setError] = useState("")
  useEffect(() => { callJson<State>("/api/hr-documents/storage/ovh").then(setState).catch(() => setState(null)) }, [])
  if (!state || state.mode !== "GOOGLE") return null
  const run = async () => {
    setRunning(true); setError(""); setMessage(""); setDone(0); setFailed(0)
    let after: string | undefined, failedSoFar = 0, count = 0
    try {
      for (let i = 0; i < 500; i++) {
        const b = await callJson<Batch>("/api/hr-documents/storage/ovh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(after ? { after } : {}), failedSoFar }) })
        count += b.copied + b.already; failedSoFar += b.failed; setDone(count); setFailed(failedSoFar)
        if (b.switched) { setMessage("Tous les documents RH sont chez OVH. Ils ne dépendent plus de Google Drive."); setState({ ...state, mode: "OVH" }); return }
        if (!b.next) { setError(`${failedSoFar} document(s) non recopié(s). Rien n'a basculé : relancez la recopie.`); return }
        after = b.next
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Recopie interrompue.") } finally { setRunning(false) }
  }
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="font-semibold text-slate-900">Déplacer les documents RH chez OVH</p>
      <p className="mt-1 text-slate-700">{state.total} documents sont sur Google Drive. Ils seront recopiés dans le stockage privé OVH, vérifiés un par un, puis lus uniquement là-bas. Rien n&apos;est supprimé du Drive.</p>
      {running && <p role="status" className="mt-2 text-slate-700">Recopie en cours : {done} sur {state.total}{failed ? ` · ${failed} en échec` : ""}…</p>}
      {message && <p role="status" className="mt-2 font-medium text-green-800">{message}</p>}
      {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
      <button type="button" onClick={() => void run()} disabled={running}
        className="mt-3 rounded-lg bg-pf-primary px-4 py-2 font-medium text-white hover:bg-pf-primary/90 disabled:opacity-60">
        {running ? "Recopie…" : "Recopier vers OVH"}
      </button>
    </div>
  )
}
