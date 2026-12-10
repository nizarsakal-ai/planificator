// Heures RH, lot 26 : messagerie en temps réel. Le fil d'une conversation reçoit les nouveaux messages, modifications
// et suppressions par un flux poussé par le serveur (événements « server-sent events »), au lieu d'une relève toutes les
// 5 secondes. Le serveur regarde la base toutes les 2 secondes pendant 50 secondes au plus, puis ferme le flux en disant
// où il s'est arrêté ; la page en rouvre un aussitôt. Sans flux (navigateur ancien, réseau qui coupe), la page revient
// à la relève toutes les 5 secondes. Logique pure, sans base ni réseau : testable avec de faux temps.

/** Intervalle entre deux regards en base. */
export const STREAM_INTERVAL_MS = 2_000
/** Durée d'un flux avant fermeture volontaire (sous la limite de 60 s de la fonction serveur). */
export const STREAM_MAX_MS = 50_000
/** Ligne de commentaire envoyée quand rien ne se passe, pour que les intermédiaires ne coupent pas le flux. */
export const STREAM_HEARTBEAT_MS = 15_000
/** Après une coupure du flux, délai avant d'en rouvrir un (la relève toutes les 5 s prend le relais entre-temps). */
export const STREAM_RETRY_MS = 30_000

/** Un événement au format « server-sent events » : nom, puis données JSON sur une seule ligne. */
export function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}
export const SSE_HEARTBEAT = ": rien de neuf\n\n"

export interface StreamMessage { id: string; at: string }
export interface StreamCheck<M extends StreamMessage> { messages: M[]; changed: M[] }

/**
 * Boucle d'un flux. `check(after, changedAfter)` relit la base : messages créés après `after`, messages modifiés ou
 * supprimés après `changedAfter` ; `null` si la personne ne participe plus (flux fermé avec « gone »).
 * Envoie « messages » quand il y a du neuf, un battement quand rien ne se passe depuis 15 s, puis « end » avec le
 * curseur pour que la page rouvre un flux au bon endroit. S'arrête dès que `signal` est levé (page fermée).
 */
export async function runChatStream<M extends StreamMessage>(deps: {
  after: Date
  check: (after: Date, changedAfter: Date) => Promise<StreamCheck<M> | null>
  write: (chunk: string) => void
  now: () => number
  sleep: (ms: number) => Promise<void>
  signal?: AbortSignal
  intervalMs?: number
  maxMs?: number
  heartbeatMs?: number
}): Promise<"end" | "gone" | "aborted"> {
  const interval = deps.intervalMs ?? STREAM_INTERVAL_MS, max = deps.maxMs ?? STREAM_MAX_MS, beat = deps.heartbeatMs ?? STREAM_HEARTBEAT_MS
  const started = deps.now()
  let after = deps.after
  // Les changements sont cherchés depuis le dernier regard (pas depuis le dernier message), pour ne pas renvoyer
  // sans fin la même modification.
  let changedAfter = new Date(started)
  let lastWrite = started
  for (;;) {
    if (deps.signal?.aborted) return "aborted"
    const lookedAt = deps.now()
    const found = await deps.check(after, changedAfter)
    if (found === null) { deps.write(sseEvent("gone", {})); return "gone" }
    changedAfter = new Date(lookedAt)
    if (found.messages.length > 0 || found.changed.length > 0) {
      if (found.messages.length > 0) after = new Date(found.messages[found.messages.length - 1].at)
      deps.write(sseEvent("messages", { messages: found.messages, changed: found.changed }))
      lastWrite = deps.now()
    } else if (deps.now() - lastWrite >= beat) {
      deps.write(SSE_HEARTBEAT)
      lastWrite = deps.now()
    }
    if (deps.now() - started + interval >= max) { deps.write(sseEvent("end", { after: after.toISOString() })); return "end" }
    await deps.sleep(interval)
  }
}
