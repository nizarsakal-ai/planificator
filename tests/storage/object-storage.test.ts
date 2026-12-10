/**
 * Stockage OVH — aiguillage FILE_STORAGE_PROVIDER, configuration, références, clés des fichiers historiques,
 * double en mémoire et implémentation S3 (client S3 doublé : aucun réseau).
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  ObjectStorageNotConfiguredError,
  ensureObjectStorageConfigured,
  getFileStorageProvider,
  isSafeObjectKey,
  objectStorageOrigin,
  parseObjectStorageRef,
  toObjectStorageRef,
} from "@/lib/storage/object-storage"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { S3ObjectStorage } from "@/lib/storage/s3-object-storage"
import {
  buildLegacyFileKey,
  contentTypeFromFilename,
  deleteLegacyFileByUrl,
  isInlineSafeContentType,
  legacyFileExtension,
  legacyFileKeyFromUrl,
  parseLegacyFileKey,
  readLegacyFileByUrl,
  resolveServerImageSource,
  storeLegacyFile,
} from "@/lib/storage/legacy-files"

const FULL_ENV = {
  OVH_S3_ENDPOINT: "https://s3.gra.io.cloud.ovh.net",
  OVH_S3_REGION: "gra",
  OVH_S3_BUCKET: "planificator-fichiers",
  OVH_S3_ACCESS_KEY_ID: "test-access",
  OVH_S3_SECRET_ACCESS_KEY: "test-secret",
} as Record<string, string | undefined>

describe("aiguillage FILE_STORAGE_PROVIDER", () => {
  it("Cloudinary par défaut (variable absente, vide ou inconnue) ; OVH seulement pour « ovh »", () => {
    assert.equal(getFileStorageProvider({}), "cloudinary")
    assert.equal(getFileStorageProvider({ FILE_STORAGE_PROVIDER: "" }), "cloudinary")
    assert.equal(getFileStorageProvider({ FILE_STORAGE_PROVIDER: "cloudinary" }), "cloudinary")
    assert.equal(getFileStorageProvider({ FILE_STORAGE_PROVIDER: "s3" }), "cloudinary")
    assert.equal(getFileStorageProvider({ FILE_STORAGE_PROVIDER: "ovh" }), "ovh")
    assert.equal(getFileStorageProvider({ FILE_STORAGE_PROVIDER: " OVH " }), "ovh")
  })
})

describe("configuration OVH", () => {
  it("complète : valeurs lues ; origine des liens signés = hôte du point d'accès", () => {
    const config = ensureObjectStorageConfigured(FULL_ENV)
    assert.equal(config.bucket, "planificator-fichiers")
    assert.equal(objectStorageOrigin(FULL_ENV), "https://s3.gra.io.cloud.ovh.net")
  })

  it("incomplète : erreur 503 qui nomme les variables manquantes, jamais les valeurs", () => {
    const env = { ...FULL_ENV, OVH_S3_SECRET_ACCESS_KEY: "", OVH_S3_BUCKET: undefined }
    assert.throws(() => ensureObjectStorageConfigured(env), (error: unknown) => {
      assert.ok(error instanceof ObjectStorageNotConfiguredError)
      assert.equal(error.status, 503)
      assert.deepEqual(error.missing.sort(), ["OVH_S3_BUCKET", "OVH_S3_SECRET_ACCESS_KEY"])
      assert.doesNotMatch(error.message, /test-access/)
      return true
    })
    assert.equal(objectStorageOrigin({}), null)
  })

  it("point d'accès non HTTPS refusé (hors machine locale)", () => {
    assert.throws(() => ensureObjectStorageConfigured({ ...FULL_ENV, OVH_S3_ENDPOINT: "http://s3.example.com" }), ObjectStorageNotConfiguredError)
    assert.doesNotThrow(() => ensureObjectStorageConfigured({ ...FULL_ENV, OVH_S3_ENDPOINT: "http://127.0.0.1:9000" }))
  })
})

describe("références enregistrées en base", () => {
  it("ovh-s3:<clé> aller-retour ; une référence Cloudinary n'est jamais prise pour OVH", () => {
    const ref = toObjectStorageRef("companies/c1/acquisition/m1/a1/file.pdf")
    assert.equal(ref, "ovh-s3:companies/c1/acquisition/m1/a1/file.pdf")
    assert.equal(parseObjectStorageRef(ref), "companies/c1/acquisition/m1/a1/file.pdf")
    assert.equal(parseObjectStorageRef("planificator/c1/acquisition/m1/a1/file"), null)
    assert.equal(parseObjectStorageRef(null), null)
    assert.equal(parseObjectStorageRef("ovh-s3:../etc/passwd"), null)
    assert.equal(parseObjectStorageRef("ovh-s3:/abs"), null)
  })

  it("clés sûres : pas de .., pas de segment vide", () => {
    assert.ok(isSafeObjectKey("a/b/c.pdf"))
    assert.ok(!isSafeObjectKey("a//b"))
    assert.ok(!isSafeObjectKey("a/../b"))
    assert.ok(!isSafeObjectKey(""))
  })
})

describe("fichiers historiques : clés et chemins /api/fichiers", () => {
  it("clé par type ; documents rangés par chantier", () => {
    assert.equal(buildLegacyFileKey({ companyId: "c1", kind: "avatars", extension: "jpg", id: "u1" }), "companies/c1/avatars/u1.jpg")
    assert.equal(buildLegacyFileKey({ companyId: "c1", kind: "documents", worksiteId: "w1", extension: ".PDF", id: "u2" }), "companies/c1/documents/w1/u2.pdf")
    assert.throws(() => buildLegacyFileKey({ companyId: "c1", kind: "documents", extension: "pdf" }), /worksiteId/)
    assert.throws(() => buildLegacyFileKey({ companyId: "c1", kind: "receipts", worksiteId: "w1", extension: "pdf" }), /worksiteId/)
    assert.throws(() => buildLegacyFileKey({ companyId: "../x", kind: "receipts", extension: "pdf" }), /companyId/)
    assert.match(buildLegacyFileKey({ companyId: "c1", kind: "signatures", extension: "png" }), /^companies\/c1\/signatures\/[0-9a-f-]{36}\.png$/)
  })

  it("décomposition stricte ; chemin /api/fichiers seulement s'il est valide", () => {
    assert.deepEqual(parseLegacyFileKey("companies/c1/documents/w1/u.pdf"), { companyId: "c1", kind: "documents", worksiteId: "w1", filename: "u.pdf" })
    assert.deepEqual(parseLegacyFileKey("companies/c1/receipts/u.jpg"), { companyId: "c1", kind: "receipts", worksiteId: null, filename: "u.jpg" })
    assert.equal(parseLegacyFileKey("companies/c1/other/u.jpg"), null)
    assert.equal(parseLegacyFileKey("companies/c1/documents/u.pdf"), null)
    assert.equal(parseLegacyFileKey("companies/c1/receipts/x/u.jpg"), null)
    assert.equal(legacyFileKeyFromUrl("/api/fichiers/companies/c1/avatars/u.jpg"), "companies/c1/avatars/u.jpg")
    assert.equal(legacyFileKeyFromUrl("/api/fichiers/companies/c1/avatars/u.jpg?dl=1"), "companies/c1/avatars/u.jpg")
    assert.equal(legacyFileKeyFromUrl("https://res.cloudinary.com/x/image/upload/v1/a.jpg"), null)
    assert.equal(legacyFileKeyFromUrl("/api/fichiers/../../etc"), null)
  })

  it("extensions et types de contenu prudents", () => {
    assert.equal(legacyFileExtension("Plan.PDF"), "pdf")
    assert.equal(legacyFileExtension("sans-extension", "image/png"), "png")
    assert.equal(legacyFileExtension("x", null), "bin")
    assert.equal(contentTypeFromFilename("a.jpg"), "image/jpeg")
    assert.ok(isInlineSafeContentType("application/pdf"))
    assert.ok(!isInlineSafeContentType("image/svg+xml"))
    assert.ok(!isInlineSafeContentType("text/html"))
  })

  it("écriture, lecture et suppression par chemin ; adresses Cloudinary ignorées", async () => {
    const storage = new MemoryObjectStorage()
    const { key, url } = await storeLegacyFile({ companyId: "c1", kind: "receipts", bytes: new Uint8Array([1, 2]), contentType: "image/png", extension: "png" }, storage)
    assert.equal(url, `/api/fichiers/${key}`)
    assert.deepEqual([...(await readLegacyFileByUrl(url, () => storage))!.body], [1, 2])
    assert.equal(await deleteLegacyFileByUrl("https://res.cloudinary.com/x/image/upload/v1/a.jpg", () => storage), false)
    assert.equal(await deleteLegacyFileByUrl(url, () => storage), true)
    assert.equal(storage.objects.size, 0)
    assert.equal(await deleteLegacyFileByUrl(url, () => storage), true, "idempotent")
  })

  it("image pour un rendu serveur : octets OVH de la bonne entreprise, adresse Cloudinary inchangée", async () => {
    const storage = new MemoryObjectStorage()
    const { url } = await storeLegacyFile({ companyId: "c1", kind: "signatures", bytes: new Uint8Array([9]), contentType: "image/png", extension: "png" }, storage)
    const own = await resolveServerImageSource(url, "c1", () => storage)
    assert.ok(own && typeof own === "object")
    assert.equal(own.format, "png")
    assert.deepEqual([...own.data], [9])
    assert.equal(await resolveServerImageSource(url, "c2", () => storage), null, "autre entreprise")
    assert.equal(await resolveServerImageSource("https://res.cloudinary.com/x/a.png", "c1", () => storage), "https://res.cloudinary.com/x/a.png")
    assert.equal(await resolveServerImageSource("/api/fichiers/bad", "c1", () => storage), null)
  })
})

describe("double en mémoire", () => {
  it("If-None-Match : seconde écriture refusée sans écraser", async () => {
    const storage = new MemoryObjectStorage()
    assert.deepEqual(await storage.put("k", new Uint8Array([1]), { ifNoneMatch: true }), { created: true })
    assert.deepEqual(await storage.put("k", new Uint8Array([2]), { ifNoneMatch: true }), { created: false })
    assert.deepEqual([...(await storage.get("k"))!.body], [1])
    assert.equal(await storage.get("absent"), null)
    assert.equal(await storage.head("absent"), null)
  })
})

describe("implémentation S3 (client doublé)", () => {
  type Sent = { name: string; input: Record<string, unknown> }
  function client(respond: (command: Sent) => unknown) {
    const sent: Sent[] = []
    return {
      sent,
      send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        const entry = { name: command.constructor.name, input: command.input }
        sent.push(entry)
        return respond(entry)
      },
    }
  }
  const s3Error = (name: string, status: number) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } })

  it("put : conteneur et clé, If-None-Match: * demandé, 412 → created:false", async () => {
    const fake = client(cmd => { if (cmd.input.Key === "exists") throw s3Error("PreconditionFailed", 412); return {} })
    const storage = new S3ObjectStorage(ensureObjectStorageConfigured(FULL_ENV), fake as never)
    assert.deepEqual(await storage.put("new", new Uint8Array([1]), { contentType: "image/png", ifNoneMatch: true }), { created: true })
    assert.equal(fake.sent[0].name, "PutObjectCommand")
    assert.equal(fake.sent[0].input.Bucket, "planificator-fichiers")
    assert.equal(fake.sent[0].input.IfNoneMatch, "*")
    assert.equal(fake.sent[0].input.ContentType, "image/png")
    assert.deepEqual(await storage.put("exists", new Uint8Array([1]), { ifNoneMatch: true }), { created: false })
    await storage.put("plain", new Uint8Array([1]))
    assert.equal(fake.sent[2].input.IfNoneMatch, undefined)
  })

  it("get/head absents → null ; delete d'un absent sans erreur ; autre échec → erreur générique", async () => {
    const fake = client(cmd => {
      if (cmd.input.Key === "boom") throw s3Error("InternalError", 500)
      if (cmd.name === "GetObjectCommand" && cmd.input.Key === "here") {
        return { ContentType: "application/pdf", Body: { transformToByteArray: async () => new Uint8Array([7, 8]) } }
      }
      throw s3Error(cmd.name === "HeadObjectCommand" ? "NotFound" : "NoSuchKey", 404)
    })
    const original = console.error
    console.error = () => undefined
    try {
      const storage = new S3ObjectStorage(ensureObjectStorageConfigured(FULL_ENV), fake as never)
      assert.equal(await storage.get("absent"), null)
      assert.equal(await storage.head("absent"), null)
      await storage.delete("absent")
      const found = await storage.get("here")
      assert.deepEqual([...found!.body], [7, 8])
      assert.equal(found!.contentType, "application/pdf")
      await assert.rejects(storage.get("boom"), /OBJECT_STORAGE_FAILED/)
    } finally {
      console.error = original
    }
  })

  it("lien signé : adresse de type chemin sur le point d'accès OVH, durée bornée", async () => {
    const storage = new S3ObjectStorage(ensureObjectStorageConfigured(FULL_ENV))
    const url = new URL(await storage.signedGetUrl("companies/c1/avatars/u.jpg", 60))
    assert.equal(url.origin, "https://s3.gra.io.cloud.ovh.net")
    assert.equal(url.pathname, "/planificator-fichiers/companies/c1/avatars/u.jpg")
    assert.equal(url.searchParams.get("X-Amz-Expires"), "60")
    assert.ok(url.searchParams.get("X-Amz-Signature"))
  })
})
