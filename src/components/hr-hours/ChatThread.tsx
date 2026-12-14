"use client"
// Heures RH, lot 6 : fil d'une conversation. Les messages s'affichent comme du texte (jamais interprété). La page relit
// les nouveaux messages toutes les 5 secondes tant que l'onglet est visible, et juste après un envoi. Entrée envoie,
// Maj + Entrée passe à la ligne. Lot 16 : l'auteur peut modifier ou supprimer son message pendant 15 minutes ; les
// autres participants voient le changement à la relève suivante. Lot 18 : un message peut porter une pièce jointe
// (PDF ou image, 3 Mo au plus) ; les images s'affichent en vignette, les PDF en lien. Lot 26 : temps réel. Le fil
// reçoit les nouveautés par un flux poussé par le serveur (2 s au plus) ; la relève toutes les 5 s ne sert plus que
// lorsque le flux est coupé ou absent. 14/12/2026 : dictée au micro (reconnaissance vocale du navigateur, la même que
// le copilote) ; le texte reconnu s'ajoute au champ, rien n'est envoyé tant que la personne n'a pas validé.
import { useActionState, useCallback, useEffect, useRef, useState } from "react"
import { deleteMessageAction, editMessageAction, sendMessageAction, type ChangeState, type SendState } from "@/lib/actions/hr-messaging.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { STREAM_RETRY_MS } from "@/lib/hr-hours/chat-stream.core"
import { Mic, MicOff } from "@/components/icons/icones"
import { useDictation } from "@/components/copilot/copilot-field"

export interface ChatAttachment { name: string; type: string; size: number }
export interface ChatMessage { id: string; author: string; mine: boolean; body: string; at: string; edited?: boolean; deleted?: boolean; changeableUntil?: string | null; attachment?: ChatAttachment | null }
const MAX_FILE_BYTES = 3 * 1024 * 1024
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp"
const sizeLabel = (n: number) => n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(n / 1024))} ko`
const POLL_MS = 5000
const INITIAL: SendState = { ok: false, error: "", sent: 0 }
const UNCHANGED: ChangeState = { ok: false, error: "", done: 0 }
const EPOCH = "1970-01-01T00:00:00.000Z"
const hour = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })
const dayLabel = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" })
const dayKey = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" })

export function ChatThread({ conversationId, label, members, initial }: { conversationId: string; label: string; members: string[]; initial: ChatMessage[] }) {
  const [messages, setMessages] = useState<ChatMessage[]>(initial)
  const [offline, setOffline] = useState(false)
  const [state, send, sending] = useActionState(sendMessageAction, INITIAL)
  const [edited, edit, editing] = useActionState(editMessageAction, UNCHANGED)
  const [removed, remove, removing] = useActionState(deleteMessageAction, UNCHANGED)
  // Message en cours de modification, ou dont la suppression attend une confirmation (un seul à la fois).
  const [open, setOpen] = useState<{ id: string; mode: "edit" | "delete" } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const latest = useRef(initial.length ? initial[initial.length - 1].at : EPOCH)
  const busy = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const bodyInput = useRef<HTMLTextAreaElement>(null)
  // Dictée : chaque phrase reconnue s'ajoute à la suite du texte déjà saisi (2000 caractères au plus).
  const dictation = useDictation((text) => {
    const el = bodyInput.current
    if (!el) return
    el.value = `${el.value}${el.value && !/\s$/.test(el.value) ? " " : ""}${text}`.slice(0, 2000)
    el.focus()
  })
  // Lot 18 : fichier choisi (affiché avant l'envoi) et refus côté navigateur d'un fichier trop lourd.
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null)
  const [fileError, setFileError] = useState("")
  const clearFile = () => { if (fileInput.current) fileInput.current.value = ""; setPicked(null); setFileError("") }

  // Ajoute les nouveaux messages et remplace ceux qui ont été modifiés ou supprimés (relève comme flux).
  const apply = useCallback((data: { messages?: ChatMessage[]; changed?: ChatMessage[] }) => {
    const fresh = Array.isArray(data.messages) ? data.messages : []
    const changed = new Map((Array.isArray(data.changed) ? data.changed : []).map((m) => [m.id, m]))
    setOffline(false)
    setNow(Date.now())
    if (fresh.length === 0 && changed.size === 0) return
    if (fresh.length > 0) latest.current = fresh[fresh.length - 1].at
    setMessages((current) => { const seen = new Set(current.map((m) => m.id)); return [...current.map((m) => changed.get(m.id) ?? m), ...fresh.filter((m) => !seen.has(m.id)).map((m) => changed.get(m.id) ?? m)] })
  }, [])

  const poll = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const response = await fetch(`/messagerie/${conversationId}/messages?after=${encodeURIComponent(latest.current)}`, { cache: "no-store", credentials: "same-origin" })
      if (!response.ok) { setOffline(true); return }
      apply((await response.json()) as { messages?: ChatMessage[]; changed?: ChatMessage[] })
    } catch { setOffline(true) } finally { busy.current = false }
  }, [conversationId, apply])

  // Lot 26 : flux en temps réel tant que l'onglet est visible. Fermé par le serveur au bout de 50 s, il est rouvert
  // aussitôt au dernier message reçu ; coupé (réseau), il est rouvert 30 s plus tard et la relève prend le relais.
  const live = useRef(false)
  useEffect(() => {
    if (typeof window.EventSource !== "function") return
    let source: EventSource | null = null
    let retry: number | undefined
    let stopped = false
    const close = () => { source?.close(); source = null; live.current = false }
    const open = () => {
      if (stopped || source || document.visibilityState !== "visible") return
      const s = new EventSource(`/messagerie/${conversationId}/flux?after=${encodeURIComponent(latest.current)}`, { withCredentials: true })
      source = s
      s.addEventListener("open", () => { live.current = true; setOffline(false) })
      s.addEventListener("messages", (e) => { try { apply(JSON.parse((e as MessageEvent<string>).data)) } catch { /* message illisible ignoré */ } })
      s.addEventListener("end", () => { close(); open() })
      s.addEventListener("gone", () => { close(); stopped = true })
      s.addEventListener("error", () => { if (source !== s) return; close(); void poll(); window.clearTimeout(retry); retry = window.setTimeout(open, STREAM_RETRY_MS) })
    }
    const onVisible = () => { if (document.visibilityState === "visible") open(); else close() }
    open()
    document.addEventListener("visibilitychange", onVisible)
    return () => { stopped = true; window.clearTimeout(retry); close(); document.removeEventListener("visibilitychange", onVisible) }
  }, [conversationId, apply, poll])

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && !live.current) void poll() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === "visible" && !live.current) void poll() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [poll])
  // Après un envoi réussi : le champ est vidé et le message relu tout de suite.
  useEffect(() => { if (state.sent > 0) { form.current?.reset(); setPicked(null); setFileError(""); void poll() } }, [state.sent, poll])
  // Après une modification ou une suppression réussie : le formulaire se referme et le fil est relu tout de suite.
  useEffect(() => { if (edited.done + removed.done > 0) { setOpen(null); void poll() } }, [edited.done, removed.done, poll])
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight }, [messages.length])
  // Le formulaire ouvert sous un message reste visible dans le fil.
  useEffect(() => { if (open) list.current?.querySelector("[data-open-form]")?.scrollIntoView({ block: "nearest" }) }, [open])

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
                  {m.deleted
                    ? <p className="italic opacity-80">Message supprimé</p>
                    : <>
                      {m.attachment && <AttachmentView conversationId={conversationId} messageId={m.id} attachment={m.attachment} mine={m.mine} />}
                      {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                    </>}
                  <p className={`mt-0.5 text-right text-[11px] ${m.mine ? "text-white/80" : "text-slate-500"}`}>{hour.format(at)}{m.edited && !m.deleted ? " · modifié" : ""}</p>
                </div>
              </div>
              {m.mine && !m.deleted && m.changeableUntil && now <= Date.parse(m.changeableUntil) && (
                <div className="mt-1 flex flex-col items-end gap-1">
                  {open?.id !== m.id && (
                    <p className="flex gap-3 text-xs">
                      <button type="button" onClick={() => setOpen({ id: m.id, mode: "edit" })} className="font-medium text-pf-primary-ink underline">Modifier</button>
                      <button type="button" onClick={() => setOpen({ id: m.id, mode: "delete" })} className="font-medium text-red-700 underline">Supprimer</button>
                    </p>
                  )}
                  {open?.id === m.id && open.mode === "edit" && (
                    <form action={edit} data-open-form className="flex w-full max-w-[85%] flex-col gap-2 rounded-md border border-slate-200 bg-white p-2 sm:max-w-[70%]">
                      <input type="hidden" name="conversationId" value={conversationId} />
                      <input type="hidden" name="messageId" value={m.id} />
                      <label className="grid grid-cols-1 gap-1 text-xs font-medium text-slate-700">Modifier votre message
                        <textarea name="body" required maxLength={2000} rows={2} defaultValue={m.body} autoComplete="off" className="block w-full min-w-0 resize-y rounded-md border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900" />
                      </label>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(null)}>Annuler</Button>
                        <Button type="submit" size="sm" disabled={editing}>{editing ? "Enregistrement…" : "Enregistrer"}</Button>
                      </div>
                      {edited.error && !editing && <p role="alert" className="text-xs text-red-800">{edited.error}</p>}
                    </form>
                  )}
                  {open?.id === m.id && open.mode === "delete" && (
                    <form action={remove} data-open-form className="flex w-full max-w-[85%] flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-2 sm:max-w-[70%]">
                      <input type="hidden" name="conversationId" value={conversationId} />
                      <input type="hidden" name="messageId" value={m.id} />
                      <p className="text-xs text-red-900">Supprimer ce message ? Son texte{m.attachment ? " et sa pièce jointe seront effacés" : " sera effacé"} pour tout le monde ; la mention « Message supprimé » restera dans la conversation.</p>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(null)}>Annuler</Button>
                        <Button type="submit" size="sm" variant="destructive" disabled={removing}>{removing ? "Suppression…" : "Supprimer"}</Button>
                      </div>
                      {removed.error && !removing && <p role="alert" className="text-xs text-red-800">{removed.error}</p>}
                    </form>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {offline && <p role="status" className="text-xs text-amber-800">Connexion interrompue : les nouveaux messages s&apos;afficheront dès qu&apos;elle reviendra.</p>}
      <form ref={form} action={send} onSubmit={(e) => { if (fileError) e.preventDefault() }} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <input type="hidden" name="conversationId" value={conversationId} />
        <label className="grid min-w-0 flex-1 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Votre message
          <textarea ref={bodyInput} name="body" required={!picked} maxLength={2000} rows={2} autoComplete="off"
            placeholder={dictation.supported ? "Écrivez, ou dictez au micro" : undefined}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
            className="block w-full min-w-0 resize-y rounded-md border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900" />
        </label>
        {dictation.supported && (
          <Button type="button" variant={dictation.listening ? "destructive" : "outline"} onClick={dictation.listening ? dictation.stop : dictation.start}
            aria-pressed={dictation.listening} aria-label={dictation.listening ? "Arrêter la dictée" : "Dicter le message au micro"} title={dictation.listening ? "Arrêter la dictée" : "Dicter à la voix"}>
            {dictation.listening ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
            <span className="ml-2">{dictation.listening ? "Arrêter" : "Dicter"}</span>
          </Button>
        )}
        <Button type="submit" disabled={sending || Boolean(fileError)}>{sending ? "Envoi…" : "Envoyer"}</Button>
        <input ref={fileInput} id={`piece-${conversationId}`} type="file" name="file" accept={ACCEPT} className="sr-only"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            if (!f) { setPicked(null); setFileError(""); return }
            setPicked({ name: f.name, size: f.size })
            setFileError(f.size > MAX_FILE_BYTES ? `« ${f.name} » pèse ${sizeLabel(f.size)} : 3 Mo au plus.` : "")
          }} />
      </form>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <label htmlFor={`piece-${conversationId}`} className="cursor-pointer font-medium text-pf-primary-ink underline focus-within:outline">Joindre un fichier</label>
        {picked
          ? <span className="flex min-w-0 items-center gap-2 text-slate-700"><span className="truncate">{picked.name} ({sizeLabel(picked.size)})</span>
              <button type="button" onClick={clearFile} className="text-xs font-medium text-red-700 underline">Retirer</button></span>
          : <span className="text-xs text-slate-500">PDF ou image (JPEG, PNG, WebP), 3 Mo au plus.</span>}
      </div>
      {dictation.listening && <p role="status" className="flex items-center gap-1.5 text-sm font-medium text-rose-700"><span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" aria-hidden /> Je vous écoute… parlez, puis relisez avant d&apos;envoyer.</p>}
      {dictation.error && <p role="alert" className="text-sm text-rose-700">{dictation.error}</p>}
      {fileError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{fileError}</p>}
      <p className="text-xs text-slate-500">Vous pouvez modifier ou supprimer un message pendant les 15 minutes qui suivent son envoi.</p>
      {state.error && !sending && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</p>}
    </CardContent></Card>
  )
}

/** Lot 18 : pièce jointe dans une bulle. Image : vignette qui ouvre le fichier ; PDF : lien. Toujours un lien de téléchargement. */
function AttachmentView({ conversationId, messageId, attachment, mine }: { conversationId: string; messageId: string; attachment: ChatAttachment; mine: boolean }) {
  const url = `/messagerie/${conversationId}/pieces/${messageId}`
  const link = mine ? "text-white underline" : "text-pf-primary-ink underline"
  return (
    <div className="mb-1 flex flex-col gap-1">
      {attachment.type.startsWith("image/")
        ? <a href={url} target="_blank" rel="noopener noreferrer" className="block">
            <img src={url} alt={`Image jointe : ${attachment.name}`} loading="lazy" className="max-h-60 max-w-full rounded-md border border-slate-200 bg-white object-contain" />
          </a>
        : <a href={url} target="_blank" rel="noopener noreferrer" className={`break-all font-medium ${link}`}>PDF : {attachment.name}</a>}
      <p className={`text-xs ${mine ? "text-white/80" : "text-slate-500"}`}>
        {attachment.type.startsWith("image/") && <span className="break-all">{attachment.name} · </span>}{sizeLabel(attachment.size)} · <a href={`${url}?telecharger=1`} className={link}>Télécharger</a>
      </p>
    </div>
  )
}
