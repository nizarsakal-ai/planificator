/**
 * Stockage d'objets en mémoire — double de test du contrat `ObjectStorage` (aucun réseau).
 * Les liens « signés » sont de la forme memory://<clé>?expires=<secondes> et lisibles par `fetchSigned`.
 */
import type { ObjectStorage, ObjectStorageHead, ObjectStorageObject, ObjectStoragePutOptions } from "./object-storage"

export class MemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, { body: Uint8Array; contentType: string | null }>()
  readonly calls: { op: string; key: string }[] = []

  async put(key: string, body: Uint8Array, options: ObjectStoragePutOptions = {}): Promise<{ created: boolean }> {
    this.calls.push({ op: "put", key })
    if (options.ifNoneMatch && this.objects.has(key)) return { created: false }
    this.objects.set(key, { body: new Uint8Array(body), contentType: options.contentType ?? null })
    return { created: true }
  }

  async get(key: string): Promise<ObjectStorageObject | null> {
    this.calls.push({ op: "get", key })
    const found = this.objects.get(key)
    if (!found) return null
    return { body: new Uint8Array(found.body), contentType: found.contentType, contentLength: found.body.byteLength }
  }

  async head(key: string): Promise<ObjectStorageHead | null> {
    this.calls.push({ op: "head", key })
    const found = this.objects.get(key)
    return found ? { contentType: found.contentType, contentLength: found.body.byteLength } : null
  }

  async delete(key: string): Promise<void> {
    this.calls.push({ op: "delete", key })
    this.objects.delete(key)
  }

  async signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    this.calls.push({ op: "sign", key })
    return `memory://${key}?expires=${expiresInSeconds}`
  }

  /** Lecture d'un lien produit par `signedGetUrl`, à la manière d'un `fetch`. */
  async fetchSigned(url: string): Promise<Response> {
    const key = url.replace(/^memory:\/\//, "").replace(/\?.*$/, "")
    const found = this.objects.get(key)
    if (!found) return new Response("not found", { status: 404 })
    return new Response(new Uint8Array(found.body), { status: 200, headers: { "content-length": String(found.body.byteLength) } })
  }
}
