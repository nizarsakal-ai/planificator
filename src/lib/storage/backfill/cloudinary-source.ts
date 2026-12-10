/**
 * Source Cloudinary de la copie vers OVH : lecture seule, jamais de suppression.
 *
 * - Fichier public (adresse https://res.cloudinary.com/…) : lecture directe de l'adresse ; si Cloudinary la refuse
 *   (401/403/404, ex. PDF « bloqué pour la livraison »), lien signé de l'API (même méthode que /api/documents/[id]).
 * - Fichier privé (raw / authenticated : pièces Acquisition, pièces véhicule, sources d'import) : lien signé bref
 *   `private_download_url`, comme les lecteurs existants.
 * Délai et taille bornés. Aucune adresse ni lien signé n'est journalisé ou renvoyé dans une erreur.
 */
import { v2 as cloudinary } from "cloudinary"
import { ensureCloudinaryConfigured, resolveCloudinaryConfigSource } from "@/lib/vehicules/cloudinary-config"
import { BackfillError, type BackfillSource, type BackfillSourceFile, type BackfillSourceRef } from "./types"

type FetchFn = typeof fetch
type DownloadOptions = { maxBytes: number; timeoutMs: number; signed: boolean }

const PUBLIC_HOST = "res.cloudinary.com"
const SIGNED_LINK_SECONDS = 300

/** Découpe d'une adresse publique Cloudinary (même règle que /api/documents/[id]). */
export function parseCloudinaryDeliveryUrl(url: string): {
  resourceType: "image" | "video" | "raw"
  publicId: string
  format: string
} | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.hostname !== PUBLIC_HOST) return null
  const match = parsed.pathname.match(/^\/[^/]+\/(image|video|raw)\/upload\/(?:v\d+\/)?(.+)$/)
  if (!match) return null
  const resourceType = match[1] as "image" | "video" | "raw"
  let publicId = decodeURIComponent(match[2])
  let format = ""
  if (resourceType !== "raw") {
    const ext = publicId.match(/^(.+)\.([^./]+)$/)
    if (ext) { publicId = ext[1]; format = ext[2] }
  }
  return { resourceType, publicId, format }
}

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new BackfillError("SOURCE_TOO_LARGE")
  }
  if (!response.body) return new Uint8Array(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new BackfillError("SOURCE_TOO_LARGE")
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return bytes
}

function statusError(status: number): BackfillError {
  return new BackfillError(status === 404 ? "SOURCE_NOT_FOUND" : "SOURCE_HTTP_ERROR")
}

export class CloudinaryBackfillSource implements BackfillSource {
  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  isConfigured(): boolean {
    return resolveCloudinaryConfigSource(this.env) !== "missing"
  }

  private configure(): void {
    try { ensureCloudinaryConfigured("SOURCE_NOT_CONFIGURED", this.env) } catch { throw new BackfillError("SOURCE_NOT_CONFIGURED") }
  }

  private async get(url: string, options: DownloadOptions): Promise<Response> {
    try {
      return await this.fetchFn(url, {
        cache: "no-store",
        // Adresse publique : aucune redirection suivie. Lien signé de l'API : Cloudinary peut rediriger vers son CDN.
        redirect: options.signed ? "follow" : "error",
        signal: AbortSignal.timeout(options.timeoutMs),
      })
    } catch (error) {
      const name = (error as { name?: string } | null)?.name
      throw new BackfillError(name === "TimeoutError" || name === "AbortError" ? "SOURCE_TIMEOUT" : "SOURCE_FETCH_FAILED")
    }
  }

  private async download(url: string, options: DownloadOptions): Promise<BackfillSourceFile> {
    const response = await this.get(url, options)
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw statusError(response.status)
    }
    try {
      return { bytes: await readBounded(response, options.maxBytes), contentType: response.headers.get("content-type") }
    } catch (error) {
      if (error instanceof BackfillError) throw error
      const name = (error as { name?: string } | null)?.name
      throw new BackfillError(name === "TimeoutError" || name === "AbortError" ? "SOURCE_TIMEOUT" : "SOURCE_FETCH_FAILED")
    }
  }

  async fetch(ref: BackfillSourceRef, options: { maxBytes: number; timeoutMs: number }): Promise<BackfillSourceFile> {
    const expiresAt = Math.floor(Date.now() / 1000) + SIGNED_LINK_SECONDS
    if (ref.kind === "private-raw") {
      this.configure()
      let signed: string
      try {
        signed = cloudinary.utils.private_download_url(ref.publicId, "", {
          resource_type: "raw", type: "authenticated", expires_at: expiresAt, attachment: false,
        })
      } catch {
        throw new BackfillError("SOURCE_NOT_CONFIGURED")
      }
      return this.download(signed, { ...options, signed: true })
    }

    const parts = parseCloudinaryDeliveryUrl(ref.url)
    if (!parts) throw new BackfillError("UNSUPPORTED_REFERENCE")
    const publicUrl = new URL(ref.url)
    publicUrl.protocol = "https:"
    try {
      return await this.download(publicUrl.toString(), { ...options, signed: false })
    } catch (error) {
      const code = error instanceof BackfillError ? error.code : null
      if (code !== "SOURCE_NOT_FOUND" && code !== "SOURCE_HTTP_ERROR") throw error
    }
    // Livraison publique refusée : lien signé de l'API Cloudinary (fonctionne pour les fichiers bloqués).
    this.configure()
    let signed: string
    try {
      signed = cloudinary.utils.private_download_url(parts.publicId, parts.format, {
        resource_type: parts.resourceType, type: "upload", expires_at: expiresAt, attachment: false,
      })
    } catch {
      throw new BackfillError("SOURCE_NOT_CONFIGURED")
    }
    return this.download(signed, { ...options, signed: true })
  }
}
