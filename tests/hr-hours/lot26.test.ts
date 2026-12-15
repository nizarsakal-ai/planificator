/**
 * Heures RH, lot 26 — messagerie en temps réel : flux poussé par le serveur (« server-sent events »). Tests purs de la
 * boucle (faux temps, fausse base) et de câblage (route, fil de discussion).
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { SSE_HEARTBEAT, STREAM_HEARTBEAT_MS, STREAM_INTERVAL_MS, STREAM_MAX_MS, runChatStream, sseEvent, type StreamCheck } from "@/lib/hr-hours/chat-stream.core"

const read = (p: string) => readFileSync(p, "utf8")
type M = { id: string; at: string; body?: string }

/** Faux temps : `sleep` avance l'horloge. `script[i]` est la réponse au i-ème regard en base. */
function harness(script: (StreamCheck<M> | null)[], opts: { abortAt?: number } = {}) {
  let clock = 1_000_000
  const out: string[] = [], calls: { after: string; changedAfter: string }[] = []
  const controller = new AbortController()
  return {
    out, calls,
    run: () => runChatStream<M>({
      after: new Date("2026-12-10T10:00:00.000Z"),
      check: async (after, changedAfter) => {
        calls.push({ after: after.toISOString(), changedAfter: changedAfter.toISOString() })
        if (opts.abortAt !== undefined && calls.length === opts.abortAt) controller.abort()
        return calls.length <= script.length ? script[calls.length - 1] : { messages: [], changed: [] }
      },
      write: (c) => out.push(c),
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      signal: controller.signal,
    }),
  }
}
const events = (out: string[]) => out.map((c) => (c === SSE_HEARTBEAT ? "battement" : /^event: (\w+)/.exec(c)?.[1]))

describe("format", () => {
  it("un événement : nom, données JSON sur une ligne, ligne vide", () => {
    assert.equal(sseEvent("messages", { a: "x\ny" }), 'event: messages\ndata: {"a":"x\\ny"}\n\n')
    assert.match(SSE_HEARTBEAT, /^:.*\n\n$/)
  })
  it("réglages : 2 s entre deux regards, 50 s par flux, battement à 15 s", () => {
    assert.equal(STREAM_INTERVAL_MS, 2000)
    assert.equal(STREAM_MAX_MS, 50_000)
    assert.equal(STREAM_HEARTBEAT_MS, 15_000)
  })
})

describe("boucle du flux", () => {
  it("sans nouveauté : battements toutes les 15 s, puis « end » avant 50 s avec le curseur de départ", async () => {
    const h = harness([])
    assert.equal(await h.run(), "end")
    assert.equal(h.calls.length, 25) // regards de 0 à 48 s
    assert.deepEqual(events(h.out), ["battement", "battement", "battement", "end"])
    assert.deepEqual(JSON.parse(h.out.at(-1)!.split("data: ")[1]), { after: "2026-12-10T10:00:00.000Z" })
  })
  it("un nouveau message : envoyé tout de suite, et le curseur avance jusqu'à lui", async () => {
    const m = { id: "m1", at: "2026-12-10T10:00:05.000Z" }
    const h = harness([{ messages: [], changed: [] }, { messages: [m], changed: [] }])
    await h.run()
    assert.equal(events(h.out)[0], "messages")
    assert.deepEqual(JSON.parse(h.out[0].split("data: ")[1]), { messages: [m], changed: [] })
    assert.equal(h.calls[2].after, m.at)
    assert.deepEqual(JSON.parse(h.out.at(-1)!.split("data: ")[1]), { after: m.at })
  })
  it("les modifications sont cherchées depuis le regard précédent : une même modification n'est pas renvoyée", async () => {
    const h = harness([{ messages: [], changed: [{ id: "m0", at: "2026-12-10T09:59:00.000Z", body: "corrigé" }] }])
    await h.run()
    assert.equal(h.out.filter((c) => c.startsWith("event: messages")).length, 1)
    const t = h.calls.map((c) => Date.parse(c.changedAfter))
    assert.ok(t.every((v, i) => i < 2 || v - t[i - 1] === STREAM_INTERVAL_MS))
    assert.equal(t[1], t[0] + 0) // le 2e regard part de l'instant du 1er regard
  })
  it("la personne ne participe plus : « gone » et arrêt", async () => {
    const h = harness([{ messages: [], changed: [] }, null])
    assert.equal(await h.run(), "gone")
    assert.deepEqual(events(h.out), ["gone"])
    assert.equal(h.calls.length, 2)
  })
  it("page fermée : la boucle s'arrête au tour suivant, sans rien écrire", async () => {
    const h = harness([], { abortAt: 3 })
    assert.equal(await h.run(), "aborted")
    assert.equal(h.calls.length, 3)
    assert.deepEqual(h.out, [])
  })
})

describe("câblage", () => {
  const route = "src/app/(dashboard)/messagerie/[id]/flux/route.ts"
  it("route du flux : mêmes contrôles que la relève, 60 s au plus, jamais en cache", () => {
    assert.ok(existsSync(route))
    const r = read(route)
    assert.match(r, /if \(!isHrMessagingEnabled\(\)\) return none\(404\)/)
    assert.match(r, /self === "UNAUTHENTICATED"\) return none\(401\)/)
    assert.match(r, /if \(!self\) return none\(403\)/)
    assert.match(r, /if \(!ID\.test\(id\) \|\| !ISO\.test\(after\)\) return none\(400\)/)
    assert.match(r, /return none\(404\)/)
    assert.match(r, /export const maxDuration = 60/)
    assert.match(r, /"Content-Type": "text\/event-stream; charset=utf-8"/)
    assert.match(r, /"Cache-Control": "private, no-store"/)
    assert.match(r, /signal: request\.signal/)
    assert.match(r, /pollThread\(prisma, self, id, from, serverNow\(\)\)/)
    assert.match(r, /changedSince\(prisma, self, id, changedFrom\)/)
  })
  it("fil : flux ouvert tant que l'onglet est visible ; relève seulement sans flux ; reprise après coupure", () => {
    const v = read("src/components/hr-hours/ChatThread.tsx")
    assert.match(v, /new EventSource\(`\/messagerie\/\$\{conversationId\}\/flux\?after=\$\{encodeURIComponent\(latest\.current\)\}`/)
    assert.match(v, /typeof window\.EventSource !== "function"/)
    assert.match(v, /addEventListener\("end", \(\) => \{ close\(\); open\(\) \}\)/)
    assert.match(v, /retry = window\.setTimeout\(open, STREAM_RETRY_MS\)/)
    assert.match(v, /document\.visibilityState === "visible" && !live\.current\) void poll\(\)/)
    assert.match(v, /apply\(JSON\.parse/)
  })
  it("aucune migration pour ce lot", () => {
    assert.doesNotMatch(read("prisma/schema.prisma"), /lot 26/i)
  })
})
