/**
 * Adaptateurs OVH des stockages privés et aiguillage des lectures sur données mixtes (Cloudinary + OVH) :
 * pièces jointes Acquisition (stockage + lien signé), pièces véhicule V3, sources d'import d'adresses.
 * Stockage OVH en mémoire ; adaptateurs Cloudinary doublés (aucun réseau).
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, it } from "node:test"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { setObjectStorageForTests } from "@/lib/storage/object-storage"
import {
  S3AttachmentStorageAdapter,
  SwitchingAttachmentStorage,
  buildAcquisitionAttachmentObjectKey,
} from "@/lib/acquisition/attachments/attachment-storage.s3"
import type { AttachmentStoragePort } from "@/lib/acquisition/attachments/attachment-storage.port"
import { S3AttachmentUrlSigner, SwitchingAttachmentUrlSigner } from "@/lib/acquisition/access/attachment-url-signer"
import {
  S3DocumentStorageAdapter,
  SwitchingDocumentStorage,
  buildDocumentStorageKey,
  type DocumentStoragePort,
} from "@/lib/vehicules/v3/document-storage.port"
import { deleteImportSource, readImportSource, storeImportSource } from "@/lib/vehicules/import-storage"
import { makeAvatarDeleter } from "@/lib/account/avatar-deletion"
import { shouldDeleteObjectStorageOnDocumentDelete, shouldDestroyCloudinaryOnDocumentDelete } from "@/lib/documents/document-delete.policy"

const ATTACHMENT = { companyId: "c1", acquisitionMessageId: "m1", attachmentId: "a1", generatedFilename: "a1-abc.pdf", mimeType: "application/pdf" }

let previousProvider: string | undefined
beforeEach(() => { previousProvider = process.env.FILE_STORAGE_PROVIDER })
afterEach(() => {
  if (previousProvider === undefined) delete process.env.FILE_STORAGE_PROVIDER
  else process.env.FILE_STORAGE_PROVIDER = previousProvider
  setObjectStorageForTests(null)
})

function recordingCloudinaryAttachmentStorage() {
  const calls: string[] = []
  const port: AttachmentStoragePort = {
    store: async () => { calls.push("store"); return { created: true, storagePublicId: "planificator/c1/acquisition/m1/a1/a1-abc", storageUrl: "https://res.cloudinary.com/x" } },
    destroy: async (input) => { calls.push(`destroy:${input.storagePublicId}`) },
    verifyExisting: async () => { calls.push("verify"); return { storageUrl: "https://res.cloudinary.com/x" } },
  }
  return { calls, port }
}

describe("Acquisition — pièces jointes chez OVH", () => {
  it("clé par entreprise/message/pièce, référence ovh-s3: dans storagePublicId et storageUrl", async () => {
    const storage = new MemoryObjectStorage()
    const adapter = new S3AttachmentStorageAdapter(() => storage)
    const result = await adapter.store({ ...ATTACHMENT, buffer: Buffer.from("%PDF") })
    const key = "companies/c1/acquisition/m1/a1/a1-abc.pdf"
    assert.equal(buildAcquisitionAttachmentObjectKey(ATTACHMENT), key)
    assert.deepEqual(result, { created: true, storagePublicId: `ovh-s3:${key}`, storageUrl: `ovh-s3:${key}` })
    assert.equal(storage.objects.get(key)?.contentType, "application/pdf")
    assert.throws(() => buildAcquisitionAttachmentObjectKey({ ...ATTACHMENT, attachmentId: "../x" }), /KEY_INVALID/)
  })

  it("objet déjà présent : collision (created:false), puis rattachement seulement si taille et SHA-256 identiques", async () => {
    const storage = new MemoryObjectStorage()
    const adapter = new S3AttachmentStorageAdapter(() => storage)
    const bytes = Buffer.from("contenu exact")
    await adapter.store({ ...ATTACHMENT, buffer: bytes })
    const again = await adapter.store({ ...ATTACHMENT, buffer: Buffer.from("autre") })
    assert.equal(again.created, false)
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const base = { ...ATTACHMENT, storagePublicId: again.storagePublicId }
    assert.deepEqual(await adapter.verifyExisting({ ...base, sha256, sizeBytes: bytes.length }), { storageUrl: again.storagePublicId })
    assert.equal(await adapter.verifyExisting({ ...base, sha256: "0".repeat(64), sizeBytes: bytes.length }), null)
    assert.equal(await adapter.verifyExisting({ ...base, sha256, sizeBytes: bytes.length + 1 }), null)
    assert.equal(await adapter.verifyExisting({ ...base, storagePublicId: "ovh-s3:companies/c2/x", sha256, sizeBytes: bytes.length }), null)
  })

  it("compensation : suppression idempotente ; référence non OVH refusée", async () => {
    const storage = new MemoryObjectStorage()
    const adapter = new S3AttachmentStorageAdapter(() => storage)
    const { storagePublicId } = await adapter.store({ ...ATTACHMENT, buffer: Buffer.from("x") })
    await adapter.destroy({ storagePublicId })
    await adapter.destroy({ storagePublicId })
    assert.equal(storage.objects.size, 0)
    await assert.rejects(adapter.destroy({ storagePublicId: "planificator/c1/x" }), /ATTACHMENT_COMPENSATION_FAILED/)
  })

  it("aiguillage : écriture selon FILE_STORAGE_PROVIDER ; suppression et vérification selon la référence (données mixtes)", async () => {
    const storage = new MemoryObjectStorage()
    const cloud = recordingCloudinaryAttachmentStorage()
    let provider: "cloudinary" | "ovh" = "cloudinary"
    const switching = new SwitchingAttachmentStorage(cloud.port, new S3AttachmentStorageAdapter(() => storage), () => provider)

    const viaCloudinary = await switching.store({ ...ATTACHMENT, buffer: Buffer.from("x") })
    assert.equal(viaCloudinary.storagePublicId, "planificator/c1/acquisition/m1/a1/a1-abc")
    assert.equal(storage.objects.size, 0)

    provider = "ovh"
    const viaOvh = await switching.store({ ...ATTACHMENT, buffer: Buffer.from("x") })
    assert.match(viaOvh.storagePublicId, /^ovh-s3:/)
    assert.equal(storage.objects.size, 1)

    // Revenir à Cloudinary ne rend pas l'objet OVH ingérable, et inversement.
    provider = "cloudinary"
    await switching.destroy({ storagePublicId: viaOvh.storagePublicId })
    assert.equal(storage.objects.size, 0)
    provider = "ovh"
    await switching.destroy({ storagePublicId: viaCloudinary.storagePublicId })
    assert.deepEqual(cloud.calls, ["store", `destroy:${viaCloudinary.storagePublicId}`])
    await switching.verifyExisting({ ...ATTACHMENT, storagePublicId: viaCloudinary.storagePublicId, sha256: "a".repeat(64), sizeBytes: 1 })
    assert.equal(cloud.calls.at(-1), "verify")
  })

  it("lien signé : OVH pour ovh-s3:, Cloudinary sinon — quel que soit FILE_STORAGE_PROVIDER", async () => {
    const storage = new MemoryObjectStorage()
    const cloudinaryCalls: string[] = []
    const signer = new SwitchingAttachmentUrlSigner(
      { createSignedUrl: async (input) => { cloudinaryCalls.push(input.storagePublicId); return { url: "https://api.cloudinary.com/signed" } } },
      new S3AttachmentUrlSigner(() => storage),
    )
    const expiresAt = new Date(Date.now() + 60_000)
    process.env.FILE_STORAGE_PROVIDER = "ovh"
    assert.equal((await signer.createSignedUrl({ storagePublicId: "planificator/c1/acquisition/m1/a1/x", expiresAt })).url, "https://api.cloudinary.com/signed")
    delete process.env.FILE_STORAGE_PROVIDER
    const ovh = await signer.createSignedUrl({ storagePublicId: "ovh-s3:companies/c1/acquisition/m1/a1/x.pdf", expiresAt })
    assert.match(ovh.url, /^memory:\/\/companies\/c1\/acquisition\/m1\/a1\/x\.pdf\?expires=(59|60)$/)
    assert.deepEqual(cloudinaryCalls, ["planificator/c1/acquisition/m1/a1/x"])
    await assert.rejects(new S3AttachmentUrlSigner(() => storage).createSignedUrl({ storagePublicId: "planificator/x", expiresAt }), /SIGN_FAILED/)
  })
})

describe("Véhicules V3 — pièces chez OVH", () => {
  const location = { companyId: "c1", truckId: "t1", documentId: "d1", versionId: "v1", sha256: "a".repeat(64), extension: "pdf" }

  it("même clé déterministe que Cloudinary, fournisseur « ovh-s3 », pas d'écrasement", async () => {
    const storage = new MemoryObjectStorage()
    const adapter = new S3DocumentStorageAdapter(() => storage)
    assert.equal(adapter.provider, "ovh-s3")
    const first = await adapter.store(location, new Uint8Array([1]))
    assert.deepEqual(first, { storageKey: buildDocumentStorageKey(location), created: true })
    assert.equal((await adapter.store(location, new Uint8Array([2]))).created, false)
    assert.deepEqual([...storage.objects.get(first.storageKey)!.body], [1])
    assert.match(await adapter.createSignedUrl(first.storageKey, new Date(Date.now() + 30_000)), /^memory:\/\//)
    await adapter.destroy(first.storageKey)
    await adapter.destroy(first.storageKey)
    assert.equal(storage.objects.size, 0)
  })

  it("stockage non configuré : erreur métier 503 avant tout octet", async () => {
    const adapter = new S3DocumentStorageAdapter()
    const saved = process.env.OVH_S3_BUCKET
    delete process.env.OVH_S3_BUCKET
    try {
      await assert.rejects(adapter.store(location, new Uint8Array([1])), (error: unknown) => {
        assert.equal((error as { code?: string }).code, "DOCUMENT_STORAGE_NOT_CONFIGURED")
        assert.equal((error as { status?: number }).status, 503)
        return true
      })
    } finally {
      if (saved !== undefined) process.env.OVH_S3_BUCKET = saved
    }
  })

  it("aiguillage : fournisseur d'écriture selon le réglage, lecture selon la version enregistrée (données mixtes)", async () => {
    const storage = new MemoryObjectStorage()
    const cloudCalls: string[] = []
    const cloudinary: DocumentStoragePort = {
      provider: "cloudinary",
      store: async () => { cloudCalls.push("store"); return { storageKey: "cloud-key", created: true } },
      destroy: async (key) => { cloudCalls.push(`destroy:${key}`) },
      createSignedUrl: async (key) => { cloudCalls.push(`sign:${key}`); return "https://api.cloudinary.com/signed" },
    }
    let provider: "cloudinary" | "ovh" = "cloudinary"
    const switching = new SwitchingDocumentStorage(cloudinary, new S3DocumentStorageAdapter(() => storage), () => provider)
    assert.equal(switching.provider, "cloudinary")
    provider = "ovh"
    assert.equal(switching.provider, "ovh-s3")
    const stored = await switching.store(location, new Uint8Array([1]))
    assert.equal(storage.objects.size, 1)

    const expiresAt = new Date(Date.now() + 30_000)
    // Version ancienne (Cloudinary) lue chez Cloudinary alors que le réglage est « ovh ».
    assert.equal(await switching.createSignedUrl("cloud-key", expiresAt, "cloudinary"), "https://api.cloudinary.com/signed")
    // Version OVH lue chez OVH même après retour à Cloudinary.
    provider = "cloudinary"
    assert.match(await switching.createSignedUrl(stored.storageKey, expiresAt, "ovh-s3"), /^memory:\/\//)
    await switching.destroy(stored.storageKey, "ovh-s3")
    assert.equal(storage.objects.size, 0)
    assert.deepEqual(cloudCalls, ["sign:cloud-key"])
  })
})

describe("Imports d'adresses — sources chez OVH", () => {
  it("écriture OVH (référence ovh-s3:vehicle-imports/…), relecture, suppression", async () => {
    const storage = new MemoryObjectStorage()
    process.env.FILE_STORAGE_PROVIDER = "ovh"
    const id = await storeImportSource(Buffer.from("csv"), "c1", "t1", () => storage)
    assert.match(id, /^ovh-s3:vehicle-imports\/[a-f0-9]{24}\/[a-f0-9]{24}\/[0-9a-f-]{36}$/)
    assert.equal((await readImportSource(id, fetch, () => storage)).toString(), "csv")
    await deleteImportSource(id, () => storage)
    assert.equal(storage.objects.size, 0)
    await assert.rejects(readImportSource(id, fetch, () => storage), /SOURCE_UNAVAILABLE/)
  })

  it("référence OVH mal formée refusée ; identifiants « pending/… » ignorés à la suppression", async () => {
    const storage = new MemoryObjectStorage()
    await assert.rejects(readImportSource("ovh-s3:companies/c1/x", fetch, () => storage), /SOURCE_UNAVAILABLE/)
    await deleteImportSource("pending/123", () => storage)
    assert.equal(storage.calls.length, 0)
  })

  it("source Cloudinary existante toujours lue chez Cloudinary, même réglée sur « ovh »", async () => {
    const storage = new MemoryObjectStorage()
    process.env.FILE_STORAGE_PROVIDER = "ovh"
    const saved = { name: process.env.CLOUDINARY_CLOUD_NAME, key: process.env.CLOUDINARY_API_KEY, secret: process.env.CLOUDINARY_API_SECRET }
    Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "k", CLOUDINARY_API_SECRET: "s" })
    try {
      let fetchedHost = ""
      const bytes = await readImportSource(`vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/00000000-0000-4000-8000-000000000000`,
        (async (url: string) => { fetchedHost = new URL(url).host; return new Response("legacy") }) as unknown as typeof fetch, () => storage)
      assert.equal(bytes.toString(), "legacy")
      assert.equal(fetchedHost, "api.cloudinary.com")
      assert.equal(storage.calls.length, 0)
    } finally {
      for (const [env, value] of [["CLOUDINARY_CLOUD_NAME", saved.name], ["CLOUDINARY_API_KEY", saved.key], ["CLOUDINARY_API_SECRET", saved.secret]] as const) {
        if (value === undefined) delete process.env[env]
        else process.env[env] = value
      }
    }
  })
})

describe("Suppressions des fichiers historiques", () => {
  it("document : objet OVH supprimé pour /api/fichiers, Cloudinary pour une adresse Cloudinary, rien pour une pièce jointe reliée", () => {
    const ovh = { sourceAcquisitionAttachmentId: null, url: "/api/fichiers/companies/c1/documents/w1/u.pdf" }
    const cloud = { sourceAcquisitionAttachmentId: null, url: "https://res.cloudinary.com/x/raw/upload/v1/a.pdf" }
    const bridged = { sourceAcquisitionAttachmentId: "att", url: ovh.url }
    assert.deepEqual([shouldDeleteObjectStorageOnDocumentDelete(ovh), shouldDestroyCloudinaryOnDocumentDelete(ovh)], [true, false])
    assert.deepEqual([shouldDeleteObjectStorageOnDocumentDelete(cloud), shouldDestroyCloudinaryOnDocumentDelete(cloud)], [false, true])
    assert.deepEqual([shouldDeleteObjectStorageOnDocumentDelete(bridged), shouldDestroyCloudinaryOnDocumentDelete(bridged)], [false, false])
  })

  it("suppression de compte : photo OVH supprimée chez OVH, photo Cloudinary chez Cloudinary, autre adresse ignorée", async () => {
    const storage = new MemoryObjectStorage()
    await storage.put("companies/c1/avatars/u.jpg", new Uint8Array([1]))
    const destroyed: string[] = []
    const deleteAvatars = makeAvatarDeleter({ storage: () => storage, destroyCloudinaryImage: async (id) => { destroyed.push(id) } })
    await deleteAvatars([
      "/api/fichiers/companies/c1/avatars/u.jpg",
      "https://res.cloudinary.com/demo/image/upload/v12/planificator/c1/avatars/employee-e1.jpg",
      "https://example.com/photo.jpg",
    ])
    assert.equal(storage.objects.size, 0)
    assert.deepEqual(destroyed, ["planificator/c1/avatars/employee-e1"])
  })
})
