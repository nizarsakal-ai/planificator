/**
 * Adaptateurs OVH des stockages privés (seul stockage de l'application) : pièces jointes Acquisition (stockage + lien
 * signé), pièces véhicule V3, sources d'import d'adresses. Une ancienne référence hors OVH est « fichier indisponible ».
 * Stockage OVH en mémoire (aucun réseau).
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { afterEach, describe, it } from "node:test"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { setObjectStorageForTests } from "@/lib/storage/object-storage"
import {
  S3AttachmentStorageAdapter,
  buildAcquisitionAttachmentObjectKey,
  defaultAttachmentStorage,
} from "@/lib/acquisition/attachments/attachment-storage.s3"
import { ATTACHMENT_FILE_UNAVAILABLE, S3AttachmentUrlSigner, defaultAttachmentUrlSigner } from "@/lib/acquisition/access/attachment-url-signer"
import {
  S3DocumentStorageAdapter,
  buildDocumentStorageKey,
  defaultDocumentStorage,
} from "@/lib/vehicules/v3/document-storage.port"
import { deleteImportSource, readImportSource, storeImportSource } from "@/lib/vehicules/import-storage"
import { makeAvatarDeleter } from "@/lib/account/avatar-deletion"
import { shouldDeleteObjectStorageOnDocumentDelete } from "@/lib/documents/document-delete.policy"

const ATTACHMENT = { companyId: "c1", acquisitionMessageId: "m1", attachmentId: "a1", generatedFilename: "a1-abc.pdf", mimeType: "application/pdf" }

afterEach(() => { setObjectStorageForTests(null) })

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

  it("adaptateur par défaut : OVH, sans réglage de fournisseur", async () => {
    const storage = new MemoryObjectStorage()
    setObjectStorageForTests(storage)
    const stored = await defaultAttachmentStorage.store({ ...ATTACHMENT, buffer: Buffer.from("x") })
    assert.match(stored.storagePublicId, /^ovh-s3:/)
    assert.equal(storage.objects.size, 1)
    await defaultAttachmentStorage.destroy({ storagePublicId: stored.storagePublicId })
    assert.equal(storage.objects.size, 0)
  })

  it("lien signé : OVH pour ovh-s3: ; ancienne référence hors OVH → fichier indisponible (sans appel au stockage)", async () => {
    const storage = new MemoryObjectStorage()
    setObjectStorageForTests(storage)
    const expiresAt = new Date(Date.now() + 60_000)
    const ovh = await defaultAttachmentUrlSigner.createSignedUrl({ storagePublicId: "ovh-s3:companies/c1/acquisition/m1/a1/x.pdf", expiresAt })
    assert.match(ovh.url, /^memory:\/\/companies\/c1\/acquisition\/m1\/a1\/x\.pdf\?expires=(59|60)$/)
    const calls = storage.calls.length
    await assert.rejects(new S3AttachmentUrlSigner(() => storage).createSignedUrl({ storagePublicId: "planificator/x", expiresAt }), new RegExp(ATTACHMENT_FILE_UNAVAILABLE))
    assert.equal(storage.calls.length, calls)
  })
})

describe("Véhicules V3 — pièces chez OVH", () => {
  const location = { companyId: "c1", truckId: "t1", documentId: "d1", versionId: "v1", sha256: "a".repeat(64), extension: "pdf" }

  it("clé déterministe, fournisseur « ovh-s3 », pas d'écrasement", async () => {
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

  it("adaptateur par défaut : OVH (« ovh-s3 »)", async () => {
    const storage = new MemoryObjectStorage()
    setObjectStorageForTests(storage)
    assert.equal(defaultDocumentStorage.provider, "ovh-s3")
    const stored = await defaultDocumentStorage.store(location, new Uint8Array([1]))
    assert.equal(storage.objects.size, 1)
    assert.match(await defaultDocumentStorage.createSignedUrl(stored.storageKey, new Date(Date.now() + 30_000)), /^memory:\/\//)
    await defaultDocumentStorage.destroy(stored.storageKey)
    assert.equal(storage.objects.size, 0)
  })
})

describe("Imports d'adresses — sources chez OVH", () => {
  it("écriture OVH (référence ovh-s3:vehicle-imports/…), relecture, suppression", async () => {
    const storage = new MemoryObjectStorage()
    const id = await storeImportSource(Buffer.from("csv"), "c1", "t1", () => storage)
    assert.match(id, /^ovh-s3:vehicle-imports\/[a-f0-9]{24}\/[a-f0-9]{24}\/[0-9a-f-]{36}$/)
    assert.equal((await readImportSource(id, () => storage)).toString(), "csv")
    await deleteImportSource(id, () => storage)
    assert.equal(storage.objects.size, 0)
    await assert.rejects(readImportSource(id, () => storage), /SOURCE_UNAVAILABLE/)
  })

  it("référence OVH mal formée refusée ; identifiants « pending/… » ignorés à la suppression", async () => {
    const storage = new MemoryObjectStorage()
    await assert.rejects(readImportSource("ovh-s3:companies/c1/x", () => storage), /SOURCE_UNAVAILABLE/)
    await deleteImportSource("pending/123", () => storage)
    assert.equal(storage.calls.length, 0)
  })

  it("ancien identifiant hors OVH : fichier indisponible (410), sans appel au stockage", async () => {
    const storage = new MemoryObjectStorage()
    await assert.rejects(readImportSource(`vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/00000000-0000-4000-8000-000000000000`, () => storage),
      (error: unknown) => (error as { code?: string; status?: number }).code === "SOURCE_UNAVAILABLE" && (error as { status?: number }).status === 410)
    await deleteImportSource(`vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/00000000-0000-4000-8000-000000000000`, () => storage)
    assert.equal(storage.calls.length, 0)
  })
})

describe("Suppressions des fichiers historiques", () => {
  it("document : objet OVH supprimé pour /api/fichiers ; rien pour une autre adresse ou une pièce jointe reliée", () => {
    const ovh = { sourceAcquisitionAttachmentId: null, url: "/api/fichiers/companies/c1/documents/w1/u.pdf" }
    const other = { sourceAcquisitionAttachmentId: null, url: "https://files.example.test/raw/upload/v1/a.pdf" }
    const bridged = { sourceAcquisitionAttachmentId: "att", url: ovh.url }
    assert.equal(shouldDeleteObjectStorageOnDocumentDelete(ovh), true)
    assert.equal(shouldDeleteObjectStorageOnDocumentDelete(other), false)
    assert.equal(shouldDeleteObjectStorageOnDocumentDelete(bridged), false)
  })

  it("suppression de compte : photo OVH supprimée chez OVH, toute autre adresse ignorée", async () => {
    const storage = new MemoryObjectStorage()
    await storage.put("companies/c1/avatars/u.jpg", new Uint8Array([1]))
    const deleteAvatars = makeAvatarDeleter({ storage: () => storage })
    await deleteAvatars([
      "/api/fichiers/companies/c1/avatars/u.jpg",
      "https://images.example.test/image/upload/v12/planificator/c1/avatars/employee-e1.jpg",
      "https://example.com/photo.jpg",
    ])
    assert.equal(storage.objects.size, 0)
    assert.equal(storage.calls.filter(call => call.op === "delete").length, 1)
  })
})
