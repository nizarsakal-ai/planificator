// Heures RH, lot 6 : relève des nouveaux messages d'une conversation (appelée par la page toutes les quelques secondes).
// Drapeaux HR_HOURS_ENABLED et HR_MESSAGING_ENABLED ; la personne est celle de la session. 404 si elle ne participe pas.
// Jamais mis en cache.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolveHrSelf } from "@/lib/hr-hours/access"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { changedSince, pollThread } from "@/lib/hr-hours/staff-chat.service"
import { serverNow } from "@/lib/billing/clock"

export const dynamic = "force-dynamic"
const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const none = (status: number) => new NextResponse(null, { status, headers: HEADERS })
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
  const messages = await pollThread(prisma, self, id, afterAt, serverNow())
  if (!messages) return none(404)
  // Lot 16 : les messages modifiés ou supprimés depuis la dernière relève, pour les mettre à jour à l'écran.
  const changed = (await changedSince(prisma, self, id, afterAt)) ?? []
  return NextResponse.json({ messages, changed }, { status: 200, headers: HEADERS })
}
