/**
 * Fichiers « historiques » (documents de chantier, signatures, photos de profil, justificatifs de notes de frais).
 *
 * Avec Cloudinary, ces fichiers étaient publics et la base gardait leur adresse complète. Avec OVH (conteneur privé),
 * la base garde un chemin de l'application : `/api/fichiers/<clé>`, servi après contrôle de session par
 * `src/app/api/fichiers/[...key]/route.ts`. Les écrans existants (`<img src>`, liens) continuent de marcher sans
 * changement.
 *
 * Clé : `companies/<companyId>/<type>/<uuid>.<ext>` (documents : `companies/<companyId>/documents/<worksiteId>/…`).
 * Ces fonctions serviront aussi au script de copie des fichiers Cloudinary existants (PR suivante).
 */
import { randomUUID } from "node:crypto"
import { getObjectStorage, isSafeObjectKey, type ObjectStorage, type ObjectStorageObject } from "./object-storage"

export type LegacyFileKind = "documents" | "signatures" | "avatars" | "receipts"

export const LEGACY_FILE_KINDS: readonly LegacyFileKind[] = ["documents", "signatures", "avatars", "receipts"]

export const FICHIERS_ROUTE_PREFIX = "/api/fichiers/"

const ID_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/
const FILE_SEGMENT = /^[A-Za-z0-9_-]{1,100}\.[a-z0-9]{1,8}$/

export interface LegacyFileLocation {
  companyId: string
  kind: LegacyFileKind
  /** Obligatoire pour les documents de chantier, interdit sinon. */
  worksiteId?: string | null
}

export interface ParsedLegacyFileKey extends LegacyFileLocation {
  worksiteId: string | null
  filename: string
}

/** Extension prudente (minuscules, 1 à 8 caractères) tirée du nom de fichier, sinon du type MIME, sinon « bin ». */
export function legacyFileExtension(filename: string | null | undefined, mimeType?: string | null): string {
  const fromName = filename?.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1]
  if (fromName) return fromName
  const byMime: Record<string, string> = {
    "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic",
    "application/pdf": "pdf",
  }
  return (mimeType && byMime[mimeType.toLowerCase()]) || "bin"
}

export function buildLegacyFileKey(location: LegacyFileLocation & { extension: string; id?: string }): string {
  const { companyId, kind, worksiteId } = location
  if (!ID_SEGMENT.test(companyId)) throw new Error("LEGACY_FILE_KEY_INVALID:companyId")
  if (!LEGACY_FILE_KINDS.includes(kind)) throw new Error("LEGACY_FILE_KEY_INVALID:kind")
  if (kind === "documents" ? !worksiteId || !ID_SEGMENT.test(worksiteId) : worksiteId) {
    throw new Error("LEGACY_FILE_KEY_INVALID:worksiteId")
  }
  const extension = location.extension.replace(/^\./, "").toLowerCase()
  const filename = `${location.id ?? randomUUID()}.${extension}`
  if (!FILE_SEGMENT.test(filename)) throw new Error("LEGACY_FILE_KEY_INVALID:filename")
  return ["companies", companyId, kind, ...(kind === "documents" ? [worksiteId!] : []), filename].join("/")
}

/** Décompose une clé ; `null` si elle ne suit pas exactement le format attendu. */
export function parseLegacyFileKey(key: string): ParsedLegacyFileKey | null {
  if (!isSafeObjectKey(key)) return null
  const parts = key.split("/")
  if (parts[0] !== "companies" || !ID_SEGMENT.test(parts[1] ?? "")) return null
  const kind = parts[2] as LegacyFileKind
  if (!LEGACY_FILE_KINDS.includes(kind)) return null
  if (kind === "documents") {
    if (parts.length !== 5 || !ID_SEGMENT.test(parts[3]) || !FILE_SEGMENT.test(parts[4])) return null
    return { companyId: parts[1], kind, worksiteId: parts[3], filename: parts[4] }
  }
  if (parts.length !== 4 || !FILE_SEGMENT.test(parts[3])) return null
  return { companyId: parts[1], kind, worksiteId: null, filename: parts[3] }
}

export function legacyFileUrl(key: string): string {
  return `${FICHIERS_ROUTE_PREFIX}${key}`
}

/** Clé OVH d'une adresse enregistrée en base, ou `null` si l'adresse n'est pas un chemin `/api/fichiers/…` valide. */
export function legacyFileKeyFromUrl(url: string | null | undefined): string | null {
  if (!url || !url.startsWith(FICHIERS_ROUTE_PREFIX)) return null
  const key = url.slice(FICHIERS_ROUTE_PREFIX.length).split(/[?#]/)[0]
  return parseLegacyFileKey(key) ? key : null
}

export function isLegacyFileUrl(url: string | null | undefined): boolean {
  return legacyFileKeyFromUrl(url) !== null
}

export interface StoreLegacyFileInput extends LegacyFileLocation {
  bytes: Uint8Array
  contentType: string
  extension: string
}

/** Écrit le fichier chez OVH et renvoie le chemin `/api/fichiers/…` à enregistrer en base. */
export async function storeLegacyFile(
  input: StoreLegacyFileInput,
  storage: ObjectStorage = getObjectStorage(),
): Promise<{ key: string; url: string }> {
  const key = buildLegacyFileKey(input)
  const { created } = await storage.put(key, input.bytes, { contentType: input.contentType, ifNoneMatch: true })
  if (!created) throw new Error("LEGACY_FILE_COLLISION")
  return { key, url: legacyFileUrl(key) }
}

/** Lit un fichier désigné par un chemin `/api/fichiers/…` ; `null` si l'adresse n'en est pas un ou si l'objet manque. */
export async function readLegacyFileByUrl(
  url: string | null | undefined,
  storage: () => ObjectStorage = getObjectStorage,
): Promise<ObjectStorageObject | null> {
  const key = legacyFileKeyFromUrl(url)
  if (!key) return null
  return storage().get(key)
}

/** Supprime l'objet OVH d'un chemin `/api/fichiers/…`. Renvoie false (sans rien faire) pour toute autre adresse. */
export async function deleteLegacyFileByUrl(
  url: string | null | undefined,
  storage: () => ObjectStorage = getObjectStorage,
): Promise<boolean> {
  const key = legacyFileKeyFromUrl(url)
  if (!key) return false
  await storage().delete(key)
  return true
}

/**
 * Source d'image pour un rendu serveur (react-pdf) : une adresse Cloudinary est rendue telle quelle ; un chemin
 * `/api/fichiers/…` (relatif, illisible côté serveur) est remplacé par les octets lus chez OVH, après vérification que
 * le fichier appartient bien à l'entreprise demandée. `null` si l'image est introuvable.
 */
export async function resolveServerImageSource(
  url: string | null | undefined,
  companyId: string,
  storage: () => ObjectStorage = getObjectStorage,
): Promise<string | { data: Buffer; format: "png" | "jpg" } | null> {
  if (!url) return null
  const key = legacyFileKeyFromUrl(url)
  if (!key) return url.startsWith(FICHIERS_ROUTE_PREFIX) ? null : url
  if (parseLegacyFileKey(key)?.companyId !== companyId) return null
  const object = await storage().get(key)
  if (!object) return null
  const format = /\.(jpe?g)$/i.test(key) || object.contentType === "image/jpeg" ? "jpg" : "png"
  return { data: Buffer.from(object.body), format }
}

/** Types affichables dans le navigateur sans risque de script (le SVG et le HTML en sont exclus). */
const INLINE_SAFE_TYPES = new Set([
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/avif", "application/pdf", "text/plain",
])

export function isInlineSafeContentType(contentType: string | null | undefined): boolean {
  return Boolean(contentType && INLINE_SAFE_TYPES.has(contentType.split(";")[0].trim().toLowerCase()))
}

export function contentTypeFromFilename(filename: string): string {
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ""
  const map: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic",
    pdf: "application/pdf", txt: "text/plain",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    doc: "application/msword", xls: "application/vnd.ms-excel",
  }
  return map[ext] ?? "application/octet-stream"
}
