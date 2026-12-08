"use client"
// Heures RH, lot 6 : fil d'une conversation. Les messages s'affichent comme du texte (jamais interprété). La page relit
// les nouveaux messages toutes les 5 secondes tant que l'onglet est visible, et juste après un envoi. Entrée envoie,
// Maj + Entrée passe à la ligne.
import { useActionState, useCallback, useEffect, useRef, useState } from "react"
import { sendMessageAction, type SendState } from "@/lib/actions/hr-messaging.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

export interface ChatMessage { id: string; author: string; mine: boolean; body: string; at: string }
const POLL_MS = 5000
const INITIAL: SendState = { ok: false, error: "", sent: 0 }
const EPOCH = "1970-01-01T00:00:00.000Z"
const hour = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })
const dayLabel = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" })
const dayKey = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" })

export function ChatThread({ conversationId, label, members, initial }: { conversationId: string; label: string; members: string[]; initial: ChatMessage[] }) {
  const [messages, setMessages] = useState<ChatMessage[]>(initial)
  const [offline, setOffline] = useState(false)
  const [state, send, sending] = useActionState(sendMessageAction, INITIAL)
  const latest = useRef(initial.length ? initial[initial.length - 1].at : EPOCH)
  const busy = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const form = useRef<HTMLFormElement>(null)

  const poll = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const response = await fetch(`/messagerie/${conversationId}/messages?after=${encodeURIComponent(latest.current)}`, { cache: "no-store", credentials: "same-origin" })
      if (!response.ok) { setOffline(true); return }
      const data = (await response.json()) as { messages?: ChatMessage[] }
      const fresh = Array.isArray(data.messages) ? data.messages : []
      setOffline(false)
      if (fresh.length === 0) return
      latest.current = fresh[fresh.length - 1].at
      setMessages((current) => { const seen = new Set(current.map((m) => m.id)); return [...current, ...fresh.filter((m) => !seen.has(m.id))] })
    } catch { setOffline(true) } finally { busy.current = false }
  }, [conversationId])

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void poll() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === "visible") void poll() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [poll])
  // Après un envoi réussi : le champ est vidé et le message relu tout de suite.
  useEffect(() => { if (state.sent > 0) { form.current?.reset(); void poll() } }, [state.sent, poll])
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight }, [messages.length])

  let previousDay = ""
  return (
    <Card><CardContent className="flex flex-col gap-3 p-4">
      <div className="min-w-0">
        <h2 className="break-words text-base font-semibold text-slate-900">{label}</h2>
        {members.length > 0 && <p className="break-words text-xs text-slate-500">Avec {members.join(", ")}</p>}
      </div>
      <div ref={list} role="log" aria-live="polite" aria-label="Messages de la conversation" tabIndex={0} className="max-h-[55vh] min-h-48 space-y-2 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-3">
        {messages.length === 0 && <p className="py-10 text-center text-sm text-slate-400">Pas encore de message. Écrivez le premier.</p>}
        {messages.map((m) => {
          const at = new Date(m.at), key = dayKey.format(at), newDay = key !== previousDay
          previousDay = key
          return (
            <div key={m.id}>
              {newDay && <p className="py-1 text-center text-xs font-medium text-slate-500">{dayLabel.format(at)}</p>}
              <div className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm sm:max-w-[70%] ${m.mine ? "bg-pf-primary-ink text-white" : "border border-slate-200 bg-white text-slate-900"}`}>
                  {!m.mine && <p className="text-xs font-semibold text-slate-600">{m.author}</p>}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`mt-0.5 text-right text-[11px] ${m.mine ? "text-white/80" : "text-slate-500"}`}>{hour.format(at)}</p>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {offline && <p role="status" className="text-xs text-amber-800">Connexion interrompue : les nouveaux messages s&apos;afficheront dès qu&apos;elle reviendra.</p>}
      <form ref={form} action={send} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <input type="hidden" name="conversationId" value={conversationId} />
        <label className="grid min-w-0 flex-1 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Votre message
          <textarea name="body" required maxLength={2000} rows={2} autoComplete="off"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
            className="block w-full min-w-0 resize-y rounded-md border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900" />
        </label>
        <Button type="submit" disabled={sending}>{sending ? "Envoi…" : "Envoyer"}</Button>
      </form>
      {state.error && !sending && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</p>}
    </CardContent></Card>
  )
}
