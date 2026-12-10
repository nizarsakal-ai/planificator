/**
 * Accès aux fichiers OVH historiques servis par `/api/fichiers/<clé>` (voir legacy-files.ts).
 *
 * Règles :
 * - session obligatoire (401 sinon) ;
 * - l'entreprise de la session doit être celle inscrite dans la clé (404 sinon, sans révéler l'existence du fichier) ;
 * - document de chantier : il doit exister en base avec ce chemin ET son chantier doit s'ouvrir pour l'utilisateur —
 *   même règle que la fiche chantier et `/api/documents/[id]` pour l'équipe interne (worksite-access.ts), et même règle
 *   que le portail client (`/mes-chantiers/[id]`) pour un compte CLIENT : chantier de SA fiche client ;
 * - signatures, photos de profil, justificatifs : réservés aux utilisateurs internes de l'entreprise (pas aux comptes
 *   CLIENT). C'est plus strict qu'avant (les adresses Cloudinary étaient publiques).
 */
import { resolveClientLink } from "@/lib/client-portal/client-link"
import { resolveWorksiteViewer, worksiteAccessWhere } from "@/lib/chantiers/worksite-access"
import {
  contentTypeFromFilename,
  isInlineSafeContentType,
  legacyFileUrl,
  parseLegacyFileKey,
} from "./legacy-files"
import { isObjectStorageNotConfigured, type ObjectStorage } from "./object-storage"

export interface FichiersSessionUser {
  id?: string | null
  role?: string | null
  companyId?: string | null
  email?: string | null
}

export interface FichiersDeps {
  auth: () => Promise<{ user?: FichiersSessionUser | null } | null>
  /** Client Prisma (ou double de test) : seuls employee, clientProfile, client et document sont lus. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- contrat volontairement lâche, vérifié par les tests
  db: any
  storage: () => ObjectStorage
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } })
}

async function findAuthorizedDocument(
  db: FichiersDeps["db"],
  user: FichiersSessionUser & { id: string; companyId: string },
  worksiteId: string,
  url: string,
): Promise<{ name: string; mimeType: string | null } | null> {
  let worksite: Record<string, unknown>
  if (user.role === "CLIENT") {
    const link = await resolveClientLink(db, { id: user.id, companyId: user.companyId, email: user.email })
    if (!link.ok) return null
    worksite = { companyId: user.companyId, clientId: link.clientId }
  } else {
    const scope = worksiteAccessWhere(await resolveWorksiteViewer(db, user))
    if (!scope) return null
    worksite = { companyId: user.companyId, ...scope }
  }
  return db.document.findFirst({
    where: { url, worksiteId, worksite },
    select: { name: true, mimeType: true },
  })
}

function dispositionFilename(name: string): string {
  return `filename="${encodeURIComponent(name)}"`
}

export async function serveLegacyFile(request: Request, keySegments: string[], deps: FichiersDeps): Promise<Response> {
  const session = await deps.auth()
  const user = session?.user
  if (!user?.id) return text(401, "Non autorisé")

  const key = keySegments.map(segment => {
    try { return decodeURIComponent(segment) } catch { return "" }
  }).join("/")
  const parsed = parseLegacyFileKey(key)
  if (!parsed || !user.companyId || user.companyId !== parsed.companyId) return text(404, "Fichier introuvable")
  const scopedUser = { ...user, id: user.id, companyId: user.companyId }

  let filename = parsed.filename
  let recordedMimeType: string | null = null
  if (parsed.kind === "documents") {
    const doc = await findAuthorizedDocument(deps.db, scopedUser, parsed.worksiteId!, legacyFileUrl(key))
    if (!doc) return text(404, "Fichier introuvable")
    filename = doc.name || filename
    recordedMimeType = doc.mimeType
  } else if (user.role === "CLIENT") {
    return text(404, "Fichier introuvable")
  }

  let object
  try {
    object = await deps.storage().get(key)
  } catch (error) {
    if (isObjectStorageNotConfigured(error)) return text(503, "Service indisponible")
    return text(502, "Impossible de récupérer le fichier")
  }
  if (!object) return text(404, "Fichier introuvable")

  const stored = object.contentType && object.contentType !== "application/octet-stream" ? object.contentType : null
  const contentType = stored ?? (recordedMimeType && recordedMimeType !== "application/octet-stream" ? recordedMimeType : null)
    ?? contentTypeFromFilename(filename)
  const forceDownload = new URL(request.url).searchParams.get("dl") === "1"
  const inline = !forceDownload && isInlineSafeContentType(contentType)

  return new Response(new Uint8Array(object.body), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(object.body.byteLength),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; ${dispositionFilename(filename)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
    },
  })
}
