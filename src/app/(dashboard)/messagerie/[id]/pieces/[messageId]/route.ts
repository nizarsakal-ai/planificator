// Heures RH, lot 18 : téléchargement de la pièce jointe d'un message de la messagerie interne. Drapeaux HR_HOURS_ENABLED
// et HR_MESSAGING_ENABLED ; seule une personne qui participe à la conversation peut l'ouvrir (404 sinon). Le type
// renvoyé est celui reconnu à l'envoi d'après le contenu du fichier ; les images s'affichent, les PDF aussi, sous une
// politique de sécurité qui interdit tout script. Jamais mis en cache partagé.
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolveHrSelf } from "@/lib/hr-hours/access"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { readAttachment } from "@/lib/hr-hours/staff-chat.service"

export const dynamic = "force-dynamic"
const BASE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const none = (status: number) => new NextResponse(null, { status, headers: BASE })
const ID = /^[A-Za-z0-9_-]{1,64}$/

/** En-tête Content-Disposition : nom ASCII de repli et nom complet encodé (RFC 5987). */
function disposition(name: string, download: boolean): string {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["\;]/g, "_")
  return `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string; messageId: string }> }): Promise<Response> {
  if (!isHrMessagingEnabled()) return none(404)
  const self = await resolveHrSelf()
  if (self === "UNAUTHENTICATED") return none(401)
  if (!self) return none(403)
  const { id, messageId } = await params
  if (!ID.test(id) || !ID.test(messageId)) return none(400)
  const file = await readAttachment(prisma, self, id, messageId)
  if (!file) return none(404)
  const download = new URL(request.url).searchParams.get("telecharger") === "1"
  return new NextResponse(Buffer.from(file.bytes), {
    status: 200,
    headers: {
      ...BASE,
      "Content-Type": file.type,
      "Content-Length": String(file.bytes.length),
      "Content-Disposition": disposition(file.name, download),
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  })
}
