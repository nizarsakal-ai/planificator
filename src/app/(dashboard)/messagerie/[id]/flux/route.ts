// Heures RH, lot 26 : flux en temps réel d'une conversation (« server-sent events »). Mêmes contrôles que la relève :
// drapeaux HR_HOURS_ENABLED et HR_MESSAGING_ENABLED, personne de la session, 404 si elle ne participe pas. La base est
// relue toutes les 2 secondes pendant 50 secondes au plus ; la page rouvre ensuite un flux. Jamais mis en cache.
import { prisma } from "@/lib/prisma"
import { resolveHrSelf } from "@/lib/hr-hours/access"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { changedSince, pollThread } from "@/lib/hr-hours/staff-chat.service"
import { serverNow } from "@/lib/billing/clock"
import { runChatStream } from "@/lib/hr-hours/chat-stream.core"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 60
const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const none = (status: number) => new Response(null, { status, headers: HEADERS })
const ID = /^[A-Za-z0-9_-]{1,64}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!isHrMessagingEnabled()) return none(404)
  const self = await resolveHrSelf()
  if (self === "UNAUTHENTICATED") return none(401)
  if (!self) return none(403)
  const { id } = await params
  const after = new URL(request.url).searchParams.get("after") ?? ""
  if (!ID.test(id) || !ISO.test(after)) return none(400)
  const afterAt = new Date(after)
  if (Number.isNaN(afterAt.getTime())) return none(400)
  // Participation vérifiée avant d'ouvrir le flux : une conversation inconnue répond 404, comme la relève.
  if (!(await pollThread(prisma, self, id, new Date(serverNow().getTime() + 60_000), serverNow()))) return none(404)

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => { try { controller.enqueue(encoder.encode(chunk)) } catch { /* page fermée */ } }
      try {
        await runChatStream({
          after: afterAt,
          check: async (from, changedFrom) => {
            const messages = await pollThread(prisma, self, id, from, serverNow())
            if (!messages) return null
            return { messages, changed: (await changedSince(prisma, self, id, changedFrom)) ?? [] }
          },
          write,
          now: () => Date.now(),
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          signal: request.signal,
        })
      } catch {
        write("event: end\ndata: {}\n\n")
      } finally {
        try { controller.close() } catch { /* déjà fermé */ }
      }
    },
  })
  return new Response(stream, { status: 200, headers: { ...HEADERS, "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive", "X-Accel-Buffering": "no" } })
}
