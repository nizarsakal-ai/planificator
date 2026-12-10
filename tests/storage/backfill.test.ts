/**
 * Copie Cloudinary → OVH : modes, idempotence, mise à jour gardée, contrôles d'empreinte, isolement des échecs,
 * journal sans adresse ni secret, route cron (CRON_SECRET), entrée vercel.json. Aucun réseau, aucune base :
 * stockage OVH en mémoire, Cloudinary et base doublés.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, it } from "node:test"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { ObjectStorageNotConfiguredError, type ObjectStorage } from "@/lib/storage/object-storage"
import { legacyFileKeyFromUrl } from "@/lib/storage/legacy-files"
import {
  BACKFILL_LOG_PREFIX,
  formatBackfillLog,
  getBackfillMode,
  objectStorageHealthcheck,
  runFileStorageBackfill,
} from "@/lib/storage/backfill/service"
import { planRelocation } from "@/lib/storage/backfill/plan"
import { CloudinaryBackfillSource, parseCloudinaryDeliveryUrl } from "@/lib/storage/backfill/cloudinary-source"
import {
  BACKFILL_CATEGORIES,
  BackfillError,
  type BackfillCategory,
  type BackfillReason,
  type BackfillRecord,
  type BackfillRepository,
  type BackfillSource,
  type BackfillSourceRef,
  type BackfillUpdate,
} from "@/lib/storage/backfill/types"
import { GET } from "@/app/api/cron/file-storage-backfill/route"

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const bytesOf = (text: string) => new TextEncoder().encode(text)

const CLOUD = "https://res.cloudinary.com/demo-cloud"
const IMPORT_ID = `vehicle-imports/${"a".repeat(24)}/${"b".repeat(24)}/12345678-1234-4123-8123-123456789abc`
const FILES = {
  doc: bytesOf("%PDF-1.4 devis chantier"),
  sig: bytesOf("signature-png"),
  avatar: bytesOf("avatar-jpeg"),
  receipt: bytesOf("ticket-jpeg"),
  att: bytesOf("piece jointe acquisition"),
  veh: bytesOf("carte grise"),
  imp: bytesOf("adresse;ville\n1 rue;Paris"),
}

/** Base doublée : une valeur par enregistrement, mise à jour uniquement si l'ancienne valeur correspond. */
class FakeRepo implements BackfillRepository {
  records = new Map<string, BackfillRecord>()
  updates: BackfillUpdate[] = []
  bridged = new Map<string, string>() // attachmentId → Document.storagePublicId
  failApplyFor = new Set<string>()

  add(record: BackfillRecord) { this.records.set(`${record.category}:${record.id}`, record); return this }

  private onCloudinary(record: BackfillRecord): boolean {
    switch (record.category) {
      case "acquisition": return !record.storagePublicId.startsWith("ovh-s3:")
      case "vehicle-documents": return (record as { provider?: string }).provider !== "ovh-s3"
      case "vehicle-imports": return record.storageId.startsWith("vehicle-imports/")
      default: return record.url.startsWith("https://res.cloudinary.com/")
    }
  }

  async countRemaining(category: BackfillCategory) {
    return [...this.records.values()].filter(r => r.category === category && this.onCloudinary(r)).length
  }

  async listBatch(category: BackfillCategory, limit: number) {
    return [...this.records.values()].filter(r => r.category === category && this.onCloudinary(r)).slice(0, limit)
      .map(r => structuredClone(r))
  }

  async applyRelocation(update: BackfillUpdate) {
    if (this.failApplyFor.has(update.id)) throw new BackfillError("DB_GUARD_REJECTED")
    const record = this.records.get(`${update.category}:${update.id}`)
    if (!record) return false
    this.updates.push(update)
    switch (update.category) {
      case "acquisition": {
        const r = record as Extract<BackfillRecord, { category: "acquisition" }>
        if (r.storagePublicId !== update.oldPublicId) return false
        r.storagePublicId = update.newRef
        if (this.bridged.get(r.id) === update.oldPublicId) this.bridged.set(r.id, update.newRef)
        return true
      }
      case "vehicle-documents": {
        const r = record as Extract<BackfillRecord, { category: "vehicle-documents" }> & { provider?: string }
        if (r.provider === "ovh-s3" || r.storageKey !== update.storageKey) return false
        r.provider = "ovh-s3"
        return true
      }
      case "vehicle-imports": {
        const r = record as Extract<BackfillRecord, { category: "vehicle-imports" }>
        if (r.storageId !== update.oldStorageId) return false
        r.storageId = update.newStorageId
        return true
      }
      default: {
        const r = record as { url: string }
        if (r.url !== update.oldUrl) return false
        r.url = update.newUrl
        return true
      }
    }
  }
}

class FakeSource implements BackfillSource {
  files = new Map<string, Uint8Array>()
  errors = new Map<string, BackfillReason>()
  fetched: BackfillSourceRef[] = []
  configured = true
  isConfigured() { return this.configured }
  async fetch(ref: BackfillSourceRef) {
    this.fetched.push(ref)
    const id = ref.kind === "public-url" ? ref.url : ref.publicId
    const error = this.errors.get(id)
    if (error) throw new BackfillError(error)
    const bytes = this.files.get(id)
    if (!bytes) throw new BackfillError("SOURCE_NOT_FOUND")
    return { bytes: new Uint8Array(bytes), contentType: null }
  }
}

function fixture() {
  const repo = new FakeRepo()
  const source = new FakeSource()
  const target = new MemoryObjectStorage()
  const docUrl = `${CLOUD}/raw/upload/v1/documents/devis.pdf`
  const sigUrl = `${CLOUD}/image/upload/v2/signatures/s1.png`
  const avatarUrl = `${CLOUD}/image/upload/v3/avatars/employee-e1.jpg`
  const receiptUrl = `${CLOUD}/image/upload/v4/receipts/r1.jpg`
  const attId = "planificator/c1/acquisition/m1/att1/att1-0123456789abcdef"
  const vehKey = `planificator/c1/vehicles/t1/documents/d1/v1-${sha(FILES.veh).slice(0, 16)}.pdf`
  repo
    .add({ category: "documents", id: "doc1", companyId: "c1", worksiteId: "w1", url: docUrl, name: "Devis client.pdf", mimeType: "application/pdf" })
    .add({ category: "signatures", id: "sig1", companyId: "c1", url: sigUrl })
    .add({ category: "avatars", id: "emp1", companyId: "c1", url: avatarUrl })
    .add({ category: "receipts", id: "exp1", companyId: "c1", url: receiptUrl })
    .add({ category: "acquisition", id: "att1", companyId: "c1", acquisitionMessageId: "m1", storagePublicId: attId, filename: "Bon de commande.PDF", mimeType: "application/pdf", sizeBytes: FILES.att.byteLength, sha256: sha(FILES.att) })
    .add({ category: "vehicle-documents", id: "ver1", storageKey: vehKey, sizeBytes: FILES.veh.byteLength, sha256: sha(FILES.veh) })
    .add({ category: "vehicle-imports", id: "imp1", storageId: IMPORT_ID, sourceHash: sha(FILES.imp) })
  repo.bridged.set("att1", attId)
  source.files.set(docUrl, FILES.doc).set(sigUrl, FILES.sig).set(avatarUrl, FILES.avatar).set(receiptUrl, FILES.receipt)
    .set(attId, FILES.att).set(vehKey, FILES.veh).set(IMPORT_ID, FILES.imp)
  return { repo, source, target, docUrl, attId, vehKey }
}

const run = (f: ReturnType<typeof fixture>, mode: "off" | "check" | "dry-run" | "copy", extra: Partial<Parameters<typeof runFileStorageBackfill>[0]> = {}) =>
  runFileStorageBackfill({ mode, repo: f.repo, source: f.source, target: () => f.target, ...extra })

describe("réglage FILE_STORAGE_BACKFILL_MODE", () => {
  it("absent, vide, off ou inconnu → off ; check, dry-run, copy reconnus", () => {
    assert.equal(getBackfillMode({}), "off")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: "" }), "off")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: "off" }), "off")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: "yes" }), "off")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: "check" }), "check")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: " Dry-Run " }), "dry-run")
    assert.equal(getBackfillMode({ FILE_STORAGE_BACKFILL_MODE: "copy" }), "copy")
  })
})

describe("modes", () => {
  it("off : rien lu, rien écrit", async () => {
    const f = fixture()
    const summary = await run(f, "off")
    assert.equal(summary.status, "SKIPPED")
    assert.equal(f.source.fetched.length, 0)
    assert.equal(f.target.calls.length, 0)
    assert.deepEqual(summary.categories, {})
  })

  it("check : test OVH complet (objet _healthcheck écrit, relu, supprimé) + décompte, aucune copie", async () => {
    const f = fixture()
    const summary = await run(f, "check")
    assert.equal(summary.healthcheck, "OK")
    assert.equal(summary.sourceConfigured, true)
    for (const category of BACKFILL_CATEGORIES) assert.equal(summary.categories[category]?.remaining, 1, category)
    assert.equal(f.source.fetched.length, 0)
    assert.equal(f.target.objects.size, 0, "objet de test supprimé")
    const ops = f.target.calls.map(c => c.op)
    assert.deepEqual(ops, ["put", "head", "get", "delete", "head"])
    assert.ok(f.target.calls.every(c => c.key.startsWith("_healthcheck/")))
    assert.equal(f.repo.updates.length, 0)
  })

  it("check : OVH non configuré → code clair, pas de plantage", async () => {
    const f = fixture()
    const summary = await run(f, "check", { target: () => { throw new ObjectStorageNotConfiguredError(["OVH_S3_BUCKET"]) } })
    assert.equal(summary.healthcheck, "TARGET_NOT_CONFIGURED")
    assert.equal(summary.status, "DONE")
  })

  it("check : relecture différente → TARGET_VERIFY_FAILED, objet de test quand même supprimé", async () => {
    const storage = new MemoryObjectStorage()
    const broken: ObjectStorage = Object.assign(Object.create(storage), {
      get: async () => ({ body: bytesOf("autre"), contentType: null, contentLength: 5 }),
    })
    assert.equal(await objectStorageHealthcheck(broken), "TARGET_VERIFY_FAILED")
    assert.equal(storage.objects.size, 0)
  })

  it("check : écriture refusée par OVH → détail sûr (étape, nom d'erreur, statut) sans donnée sensible", async () => {
    const storage = new MemoryObjectStorage()
    const refused: ObjectStorage = Object.assign(Object.create(storage), {
      put: async () => {
        throw Object.assign(new Error("Access Denied for https://secret.example/bucket?X-Amz-Signature=abc"), {
          name: "AccessDenied",
          $metadata: { httpStatusCode: 403 },
        })
      },
    })
    let detail: unknown = null
    assert.equal(await objectStorageHealthcheck(refused, d => { detail = d }), "TARGET_PUT_FAILED")
    assert.deepEqual(detail, { step: "put", error: "AccessDenied", status: 403 })
    assert.ok(!JSON.stringify(detail).includes("secret"))

    const weird: ObjectStorage = Object.assign(Object.create(storage), {
      put: async () => { throw { name: "https://leak.example/x y", $metadata: {} } },
    })
    let weirdDetail: unknown = null
    await objectStorageHealthcheck(weird, d => { weirdDetail = d })
    assert.deepEqual(weirdDetail, { step: "put", error: "Unknown", status: null })
  })

  it("dry-run : télécharge et contrôle chaque fichier, n'écrit rien (ni OVH ni base)", async () => {
    const f = fixture()
    const summary = await run(f, "dry-run")
    assert.equal(f.source.fetched.length, 7)
    assert.equal(f.target.calls.length, 0)
    assert.equal(f.repo.updates.length, 0)
    for (const category of BACKFILL_CATEGORIES) {
      assert.deepEqual(summary.categories[category], { remaining: 1, copied: 0, verified: 1, skipped: 0, failed: 0 }, category)
    }
  })

  it("dry-run : fonctionne même sans configuration OVH", async () => {
    const f = fixture()
    const summary = await run(f, "dry-run", { target: () => { throw new ObjectStorageNotConfiguredError(["OVH_S3_BUCKET"]) } })
    assert.equal(summary.status, "DONE")
    assert.equal(summary.failures.length, 0)
  })

  it("copy : chaque famille copiée à la bonne clé, vérifiée, puis basculée en base", async () => {
    const f = fixture()
    const summary = await run(f, "copy")
    assert.equal(summary.status, "DONE")
    assert.deepEqual(summary.failures, [])
    for (const category of BACKFILL_CATEGORIES) {
      assert.deepEqual(summary.categories[category], { remaining: 0, copied: 1, verified: 0, skipped: 0, failed: 0 }, category)
    }
    const doc = f.repo.records.get("documents:doc1") as { url: string }
    assert.equal(doc.url, "/api/fichiers/companies/c1/documents/w1/doc1.pdf")
    assert.equal(legacyFileKeyFromUrl(doc.url), "companies/c1/documents/w1/doc1.pdf")
    assert.equal((f.repo.records.get("signatures:sig1") as { url: string }).url, "/api/fichiers/companies/c1/signatures/sig1.png")
    assert.equal((f.repo.records.get("avatars:emp1") as { url: string }).url, "/api/fichiers/companies/c1/avatars/emp1.jpg")
    assert.equal((f.repo.records.get("receipts:exp1") as { url: string }).url, "/api/fichiers/companies/c1/receipts/exp1.jpg")
    const attKey = `companies/c1/acquisition/m1/att1/att1-${sha(FILES.att).slice(0, 16)}.pdf`
    assert.equal((f.repo.records.get("acquisition:att1") as { storagePublicId: string }).storagePublicId, `ovh-s3:${attKey}`)
    assert.equal(f.repo.bridged.get("att1"), `ovh-s3:${attKey}`, "Document de chantier rattaché aligné")
    assert.equal((f.repo.records.get("vehicle-documents:ver1") as { provider?: string }).provider, "ovh-s3")
    assert.equal((f.repo.records.get("vehicle-imports:imp1") as { storageId: string }).storageId, `ovh-s3:${IMPORT_ID}`)

    assert.deepEqual([...f.target.objects.keys()].sort(), [
      "companies/c1/avatars/emp1.jpg",
      "companies/c1/documents/w1/doc1.pdf",
      "companies/c1/receipts/exp1.jpg",
      "companies/c1/signatures/sig1.png",
      attKey,
      f.vehKey,
      IMPORT_ID,
    ].sort())
    assert.equal(sha(f.target.objects.get(f.vehKey)!.body), sha(FILES.veh))
    assert.equal(f.target.objects.get("companies/c1/documents/w1/doc1.pdf")!.contentType, "application/pdf")
    assert.ok(f.target.calls.every(c => c.op !== "delete"), "rien n'est supprimé")
  })

  it("copy : OVH non configuré → passage en échec, rien téléchargé ni modifié", async () => {
    const f = fixture()
    const summary = await run(f, "copy", { target: () => { throw new ObjectStorageNotConfiguredError(["OVH_S3_BUCKET"]) } })
    assert.equal(summary.status, "FAILED")
    assert.equal(summary.error, "TARGET_NOT_CONFIGURED")
    assert.equal(f.source.fetched.length, 0)
    assert.equal(f.repo.updates.length, 0)
  })
})

describe("idempotence et sûreté", () => {
  it("second passage : rien à copier, rien téléchargé", async () => {
    const f = fixture()
    await run(f, "copy")
    const fetchedBefore = f.source.fetched.length
    const putsBefore = f.target.calls.filter(c => c.op === "put").length
    const second = await run(f, "copy")
    assert.equal(f.source.fetched.length, fetchedBefore)
    assert.equal(f.target.calls.filter(c => c.op === "put").length, putsBefore)
    for (const category of BACKFILL_CATEGORIES) assert.equal(second.categories[category]?.copied, 0)
    for (const category of BACKFILL_CATEGORIES) assert.equal(second.categories[category]?.remaining, 0)
  })

  it("objet déjà présent et identique (passage interrompu avant la base) : rattaché sans réécriture", async () => {
    const f = fixture()
    await f.target.put("companies/c1/documents/w1/doc1.pdf", FILES.doc, {})
    const summary = await run(f, "copy")
    assert.equal(summary.categories.documents?.copied, 1)
    assert.equal((f.repo.records.get("documents:doc1") as { url: string }).url, "/api/fichiers/companies/c1/documents/w1/doc1.pdf")
  })

  it("objet déjà présent mais différent : TARGET_CONFLICT, base intacte, objet existant intact", async () => {
    const f = fixture()
    await f.target.put("companies/c1/documents/w1/doc1.pdf", bytesOf("autre contenu"), {})
    const summary = await run(f, "copy")
    assert.deepEqual(summary.failures, [{ category: "documents", recordId: "doc1", reason: "TARGET_CONFLICT" }])
    assert.equal((f.repo.records.get("documents:doc1") as { url: string }).url, f.docUrl)
    assert.equal(new TextDecoder().decode(f.target.objects.get("companies/c1/documents/w1/doc1.pdf")!.body), "autre contenu")
  })

  it("ligne modifiée entre-temps (nouvel envoi) : rien écrasé, compté « skipped »", async () => {
    const f = fixture()
    const original = f.repo.listBatch.bind(f.repo)
    f.repo.listBatch = async (category, limit) => {
      const rows = await original(category, limit)
      // La ligne change après la lecture du lot : l'utilisateur a remplacé le document.
      if (category === "documents") (f.repo.records.get("documents:doc1") as { url: string }).url = "/api/fichiers/companies/c1/documents/w1/nouveau.pdf"
      return rows
    }
    const summary = await run(f, "copy")
    assert.equal(summary.categories.documents?.skipped, 1)
    assert.equal(summary.categories.documents?.copied, 0)
    assert.equal((f.repo.records.get("documents:doc1") as { url: string }).url, "/api/fichiers/companies/c1/documents/w1/nouveau.pdf")
  })

  it("empreinte différente de celle enregistrée : SHA_MISMATCH, rien écrit chez OVH ni en base", async () => {
    const f = fixture()
    f.source.files.set(f.vehKey, bytesOf("carte grisE")) // même taille, contenu altéré
    f.source.files.set(f.attId, bytesOf("piece jointe acquisitioN"))
    const summary = await run(f, "copy")
    assert.deepEqual(summary.failures.filter(x => x.reason === "SHA_MISMATCH").map(x => x.recordId).sort(), ["att1", "ver1"])
    assert.equal(f.target.objects.has(f.vehKey), false)
    assert.equal((f.repo.records.get("vehicle-documents:ver1") as { provider?: string }).provider, undefined)
    assert.equal((f.repo.records.get("acquisition:att1") as { storagePublicId: string }).storagePublicId, f.attId)
    assert.equal(f.repo.bridged.get("att1"), f.attId)
  })

  it("taille différente : SIZE_MISMATCH ; source d'import altérée : SHA_MISMATCH", async () => {
    const f = fixture()
    f.source.files.set(f.vehKey, bytesOf("carte grise plus longue"))
    f.source.files.set(IMPORT_ID, bytesOf("autre source"))
    const summary = await run(f, "copy")
    assert.deepEqual(summary.failures.map(x => [x.recordId, x.reason]).sort(), [["imp1", "SHA_MISMATCH"], ["ver1", "SIZE_MISMATCH"]])
  })

  it("un échec n'arrête pas le lot ; le fichier en échec est retenté au passage suivant", async () => {
    const f = fixture()
    f.source.errors.set(f.docUrl, "SOURCE_TIMEOUT")
    f.repo.failApplyFor.add("ver1")
    const first = await run(f, "copy")
    assert.deepEqual(first.failures.map(x => [x.category, x.recordId, x.reason]).sort(), [
      ["documents", "doc1", "SOURCE_TIMEOUT"],
      ["vehicle-documents", "ver1", "DB_GUARD_REJECTED"],
    ])
    const copied = BACKFILL_CATEGORIES.reduce((n, c) => n + (first.categories[c]?.copied ?? 0), 0)
    assert.equal(copied, 5)
    assert.equal(first.categories.documents?.remaining, 1)

    f.source.errors.clear()
    f.repo.failApplyFor.clear()
    const second = await run(f, "copy")
    assert.equal(second.categories.documents?.copied, 1)
    assert.equal(second.categories["vehicle-documents"]?.copied, 1, "objet déjà écrit au premier passage : rattaché")
    assert.deepEqual(second.failures, [])
  })

  it("limites : au plus maxFiles fichiers par passage, arrêt au-delà du temps imparti", async () => {
    const f = fixture()
    const limited = await run(f, "copy", { limits: { maxFiles: 3 } })
    assert.equal(BACKFILL_CATEGORIES.reduce((n, c) => n + (limited.categories[c]?.copied ?? 0), 0), 3)
    assert.equal(limited.budgetExhausted, true)

    const g = fixture()
    let clock = 0
    const timed = await run(g, "copy", { limits: { maxDurationMs: 1000 }, now: () => (clock += 400) })
    const done = BACKFILL_CATEGORIES.reduce((n, c) => n + (timed.categories[c]?.copied ?? 0), 0)
    assert.ok(done >= 1 && done < 7, `copiés : ${done}`)
    assert.equal(timed.budgetExhausted, true)
  })

  it("référence inattendue (adresse Cloudinary non publique) : UNSUPPORTED_REFERENCE, rien téléchargé", async () => {
    const f = fixture()
    ;(f.repo.records.get("signatures:sig1") as { url: string }).url = `${CLOUD}/image/authenticated/s--x--/v1/s1.png`
    const summary = await run(f, "copy")
    assert.ok(summary.failures.some(x => x.recordId === "sig1" && x.reason === "UNSUPPORTED_REFERENCE"))
    assert.ok(!f.source.fetched.some(r => r.kind === "public-url" && r.url.includes("authenticated")))
  })
})

describe("journal", () => {
  it("une ligne préfixée, JSON, sans adresse, clé, nom de fichier ni secret", async () => {
    const f = fixture()
    f.source.errors.set(f.docUrl, "SOURCE_NOT_FOUND")
    const summary = await run(f, "copy")
    const line = formatBackfillLog(summary)
    assert.ok(line.startsWith(`${BACKFILL_LOG_PREFIX} {`))
    assert.equal(line.includes("\n"), false)
    const parsed = JSON.parse(line.slice(BACKFILL_LOG_PREFIX.length + 1))
    assert.equal(parsed.mode, "copy")
    assert.deepEqual(parsed.failures, [{ category: "documents", recordId: "doc1", reason: "SOURCE_NOT_FOUND" }])
    for (const forbidden of ["http", "cloudinary.com", "res.", "companies/", "ovh-s3:", "vehicle-imports/", "/api/fichiers", "Devis", "devis", "Bon de commande", ".pdf", ".jpg", "planificator/", "secret", "signature="]) {
      assert.equal(line.includes(forbidden), false, `journal sans « ${forbidden} »`)
    }
  })

  it("au plus 50 échecs détaillés dans la ligne", async () => {
    const repo = new FakeRepo()
    const source = new FakeSource()
    for (let i = 0; i < 60; i++) repo.add({ category: "avatars", id: `e${i}`, companyId: "c1", url: `${CLOUD}/image/upload/v1/a${i}.jpg` })
    const summary = await runFileStorageBackfill({ mode: "copy", repo, source, target: () => new MemoryObjectStorage(), limits: { maxFiles: 100 } })
    assert.equal(summary.categories.avatars?.failed, 60)
    assert.equal(summary.failures.length, 50)
  })
})

describe("plan des clés", () => {
  it("documents : extension tirée du nom, sinon de l'adresse, sinon du type MIME", () => {
    const base = { category: "documents" as const, id: "d1", companyId: "c1", worksiteId: "w1", mimeType: null }
    assert.equal(planRelocation({ ...base, url: `${CLOUD}/raw/upload/v1/x/plan.dwg`, name: "Plan" }).key, "companies/c1/documents/w1/d1.dwg")
    assert.equal(planRelocation({ ...base, url: `${CLOUD}/image/upload/v1/x/photo`, name: "photo", mimeType: "image/png" }).key, "companies/c1/documents/w1/d1.png")
    assert.equal(planRelocation({ ...base, url: `${CLOUD}/raw/upload/v1/x/a.pdf`, name: "Rapport.PDF" }).key, "companies/c1/documents/w1/d1.pdf")
  })

  it("clé invalide (identifiant hors format) : KEY_INVALID", () => {
    assert.throws(() => planRelocation({ category: "avatars", id: "../x", companyId: "c1", url: `${CLOUD}/image/upload/v1/a.jpg` }),
      (e: unknown) => e instanceof BackfillError && e.code === "KEY_INVALID")
  })

  it("source d'import hors format (pending/…) : UNSUPPORTED_REFERENCE", () => {
    assert.throws(() => planRelocation({ category: "vehicle-imports", id: "i1", storageId: "pending/abc", sourceHash: "a".repeat(64) }),
      (e: unknown) => e instanceof BackfillError && e.code === "UNSUPPORTED_REFERENCE")
  })
})

describe("source Cloudinary (réseau doublé)", () => {
  const env = { CLOUDINARY_CLOUD_NAME: "demo-cloud", CLOUDINARY_API_KEY: "123", CLOUDINARY_API_SECRET: "test-secret-value" } as unknown as NodeJS.ProcessEnv

  it("découpe des adresses publiques (même règle que /api/documents/[id])", () => {
    assert.deepEqual(parseCloudinaryDeliveryUrl(`${CLOUD}/image/upload/v12/dossier/photo.jpg`), { resourceType: "image", publicId: "dossier/photo", format: "jpg" })
    assert.deepEqual(parseCloudinaryDeliveryUrl(`${CLOUD}/raw/upload/v12/dossier/devis.pdf`), { resourceType: "raw", publicId: "dossier/devis.pdf", format: "" })
    assert.equal(parseCloudinaryDeliveryUrl("https://evil.example/demo/image/upload/x.jpg"), null)
  })

  it("adresse publique lue directement, sans redirection ; refus → lien signé de l'API", async () => {
    const calls: { url: string; redirect?: RequestRedirect }[] = []
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, redirect: init?.redirect })
      if (calls.length === 1) return new Response("blocked", { status: 401 })
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-length": "3" } })
    }) as typeof fetch
    const source = new CloudinaryBackfillSource(fetchFn, env)
    const file = await source.fetch({ kind: "public-url", url: `${CLOUD}/raw/upload/v1/docs/devis.pdf` }, { maxBytes: 100, timeoutMs: 1000 })
    assert.deepEqual([...file.bytes], [1, 2, 3])
    assert.equal(calls[0].url, `${CLOUD}/raw/upload/v1/docs/devis.pdf`)
    assert.equal(calls[0].redirect, "error")
    assert.match(calls[1].url, /^https:\/\/api\.cloudinary\.com\/v1_1\/demo-cloud\/raw\/download\?/)
  })

  it("fichier privé : lien signé raw/authenticated ; trop gros → SOURCE_TOO_LARGE ; 404 → SOURCE_NOT_FOUND", async () => {
    let lastUrl = ""
    const big = (async (url: string) => { lastUrl = url; return new Response(new Uint8Array(10), { status: 200 }) }) as typeof fetch
    await assert.rejects(new CloudinaryBackfillSource(big, env).fetch({ kind: "private-raw", publicId: "vehicle-imports/x" }, { maxBytes: 5, timeoutMs: 1000 }),
      (e: unknown) => e instanceof BackfillError && e.code === "SOURCE_TOO_LARGE")
    assert.match(lastUrl, /raw\/download\?/)
    assert.match(lastUrl, /type=authenticated/)
    const missing = (async () => new Response("", { status: 404 })) as typeof fetch
    await assert.rejects(new CloudinaryBackfillSource(missing, env).fetch({ kind: "private-raw", publicId: "x" }, { maxBytes: 5, timeoutMs: 1000 }),
      (e: unknown) => e instanceof BackfillError && e.code === "SOURCE_NOT_FOUND")
  })

  it("sans configuration Cloudinary : fichier privé → SOURCE_NOT_CONFIGURED, aucune requête", async () => {
    let called = false
    const fetchFn = (async () => { called = true; return new Response("") }) as typeof fetch
    const source = new CloudinaryBackfillSource(fetchFn, {} as NodeJS.ProcessEnv)
    assert.equal(source.isConfigured(), false)
    await assert.rejects(source.fetch({ kind: "private-raw", publicId: "x" }, { maxBytes: 5, timeoutMs: 1000 }),
      (e: unknown) => e instanceof BackfillError && e.code === "SOURCE_NOT_CONFIGURED")
    assert.equal(called, false)
  })
})

describe("route cron /api/cron/file-storage-backfill", () => {
  const SECRET = "cron-secret-test"
  const previous = process.env.CRON_SECRET
  beforeEach(() => { process.env.CRON_SECRET = SECRET })
  afterEach(() => { if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous })
  const req = (auth?: string) => new Request("https://x/api/cron/file-storage-backfill", { headers: auth ? { authorization: auth } : {} })

  it("401 sans CRON_SECRET valide, avant toute lecture", async () => {
    const f = fixture()
    const deps = { repo: f.repo, source: f.source, target: () => f.target, env: { FILE_STORAGE_BACKFILL_MODE: "copy" } }
    assert.equal((await GET(req(), undefined, deps)).status, 401)
    assert.equal((await GET(req("Bearer faux"), undefined, deps)).status, 401)
    delete process.env.CRON_SECRET
    assert.equal((await GET(req(`Bearer ${SECRET}`), undefined, deps)).status, 401)
    assert.equal(f.source.fetched.length, 0)
    assert.equal(f.target.calls.length, 0)
  })

  it("réglage absent : 200, rien fait ; une ligne de journal", async () => {
    const f = fixture()
    const logs: string[] = []
    const info = console.info
    console.info = (...args: unknown[]) => { logs.push(args.join(" ")) }
    try {
      const res = await GET(req(`Bearer ${SECRET}`), undefined, { repo: f.repo, source: f.source, target: () => f.target, env: {} })
      assert.equal(res.status, 200)
      assert.equal((await res.json()).status, "SKIPPED")
    } finally { console.info = info }
    assert.equal(f.target.calls.length, 0)
    assert.equal(logs.length, 1)
    assert.ok(logs[0].startsWith(BACKFILL_LOG_PREFIX))
  })

  it("copy : 200 et compteurs ; journal sans adresse ni secret", async () => {
    const f = fixture()
    const logs: string[] = []
    const info = console.info
    console.info = (...args: unknown[]) => { logs.push(args.join(" ")) }
    try {
      const res = await GET(req(`Bearer ${SECRET}`), undefined, { repo: f.repo, source: f.source, target: () => f.target, env: { FILE_STORAGE_BACKFILL_MODE: "copy" } })
      assert.equal(res.status, 200)
      const body = await res.json()
      assert.equal(body.categories.documents.copied, 1)
    } finally { console.info = info }
    assert.equal(logs.length, 1)
    assert.equal(/https?:|cloudinary\.com|companies\/|cron-secret-test/.test(logs[0]), false)
  })

  it("Node, durée maximale explicite ; planifiée toutes les 10 minutes dans vercel.json", () => {
    const src = readFileSync("src/app/api/cron/file-storage-backfill/route.ts", "utf8")
    assert.match(src, /export const runtime = "nodejs"/)
    assert.match(src, /export const maxDuration = 120\b/)
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[]; regions: string[] }
    assert.deepEqual(vercel.crons.filter(c => c.path === "/api/cron/file-storage-backfill"), [{ path: "/api/cron/file-storage-backfill", schedule: "*/10 * * * *" }])
    assert.deepEqual(vercel.regions, ["fra1"])
  })
})
