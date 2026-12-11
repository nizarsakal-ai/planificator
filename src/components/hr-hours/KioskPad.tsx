"use client"
// Heures RH, lot 3 : pavé de la tablette de pointage. Le salarié choisit son prénom, tape son code, et le serveur décide
// s'il s'agit d'une arrivée ou d'un départ. Le code n'est gardé qu'en mémoire, le temps de l'envoi ; l'écran revient
// seul à la liste après le résultat ou après 30 secondes sans geste.
import { useCallback, useEffect, useState } from "react"
import { kioskPunchAction } from "@/lib/actions/hr-attendance.actions"

type Person = { id: string; label: string }
type Result = { ok: true; message: string; label: string } | { ok: false; error: string }
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"]
const KEY = "h-16 rounded-xl border border-slate-200 bg-white text-2xl font-semibold text-slate-900 active:bg-slate-100 disabled:opacity-50"

export function KioskPad({ roster }: { roster: Person[] }) {
  const [person, setPerson] = useState<Person | null>(null)
  const [pin, setPin] = useState("")
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [clock, setClock] = useState("")

  const reset = useCallback(() => { setPerson(null); setPin(""); setResult(null) }, [])

  useEffect(() => {
    const tick = () => setClock(new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date()))
    tick()
    const t = setInterval(tick, 15_000)
    return () => clearInterval(t)
  }, [])
  // Retour à la liste : 4 secondes après un succès, 30 secondes sans geste sur le pavé.
  useEffect(() => {
    if (!person && !result) return
    const t = setTimeout(reset, result?.ok ? 4_000 : 30_000)
    return () => clearTimeout(t)
  }, [person, pin, result, reset])

  async function send() {
    if (!person || pin.length < 4 || busy) return
    setBusy(true)
    try {
      const r = await kioskPunchAction(person.id, pin)
      setResult(r.ok ? { ok: true, message: r.message, label: r.label } : { ok: false, error: r.error })
    } catch {
      setResult({ ok: false, error: "Connexion impossible. Réessayez." })
    } finally {
      setPin("")
      setBusy(false)
    }
  }

  if (result?.ok) {
    return (
      <section aria-live="polite" className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-green-200 bg-green-50 p-8 text-center">
        <p className="text-3xl font-semibold text-green-800">{result.label}</p>
        <p className="text-xl text-green-800">{result.message}</p>
        <button type="button" onClick={reset} className="mt-2 rounded-lg border border-green-300 bg-white px-5 py-3 text-base font-medium text-green-800">Terminer</button>
      </section>
    )
  }

  if (!person) {
    return (
      <section className="flex flex-1 flex-col gap-4">
        <p className="text-base text-slate-600 first-letter:uppercase" suppressHydrationWarning>{clock}</p>
        {roster.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
            Aucun salarié n&apos;a encore de code de pointage. Un responsable les crée dans « Planning horaire », onglet « Tablettes ».
          </p>
        ) : (
          <>
            <h2 className="text-lg font-medium text-slate-900">Touchez votre prénom</h2>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {roster.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => { setPerson(p); setPin(""); setResult(null) }} className="h-20 w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-lg font-semibold text-slate-900 active:bg-slate-100">
                    {p.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    )
  }

  return (
    <section className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="truncate text-xl font-semibold text-slate-900">{person.label}</h2>
        <button type="button" onClick={reset} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700">Ce n&apos;est pas moi</button>
      </div>
      <p className="text-sm text-slate-600">Tapez votre code personnel.</p>
      <div aria-label={`${pin.length} chiffre${pin.length > 1 ? "s" : ""} saisi${pin.length > 1 ? "s" : ""}`} className="flex h-14 items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white">
        {Array.from({ length: 6 }, (_, i) => <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? "bg-slate-900" : "bg-slate-200"}`} />)}
      </div>
      <p role="alert" className="min-h-5 text-center text-sm font-medium text-red-700">{result && !result.ok ? result.error : ""}</p>
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((k) => <button key={k} type="button" disabled={busy || pin.length >= 6} onClick={() => { setResult(null); setPin((v) => v + k) }} className={KEY}>{k}</button>)}
        <button type="button" disabled={busy || pin.length === 0} onClick={() => setPin((v) => v.slice(0, -1))} className={`${KEY} text-base`}>Effacer</button>
        <button type="button" disabled={busy || pin.length >= 6} onClick={() => { setResult(null); setPin((v) => v + "0") }} className={KEY}>0</button>
        <button type="button" disabled={busy || pin.length < 4} onClick={send} className="h-16 rounded-xl bg-pf-primary text-lg font-semibold text-white disabled:opacity-50">{busy ? "…" : "Valider"}</button>
      </div>
    </section>
  )
}
