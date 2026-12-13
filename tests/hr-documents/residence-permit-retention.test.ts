/**
 * RGPD : effacement des titres de séjour 5 ans après le départ du salarié. Données synthétiques, aucune base, aucun Drive.
 */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  isResidencePermitPurgeEnabled, purgeExpiredResidencePermits, RESIDENCE_PERMIT_PURGE_BATCH, RESIDENCE_PERMIT_RETENTION_YEARS,
  type FileErasure, type ResidencePermitDb,
} from "@/lib/hr-documents/residence-permit-retention"
import { createDriveResidencePermitEraser } from "@/lib/hr-documents/residence-permit-drive"
import { DriveProviderError } from "@/lib/worksite-photos/drive/drive.errors"
import type { DriveApiClient, DriveFileMetadata } from "@/lib/worksite-photos/drive/drive-api.client"
import { GET } from "@/app/api/cron/residence-permits-retention/route"

const flat = (q: string) => q.replace(/\s+/g, " ").trim()
type Emp = { id: string; companyId: string }
type Doc = { id: string; rootId: string; files: string[] }

function fakeDb(employees: Emp[][], docs: Record<string, Doc[]>) {
  const queries: string[] = []
  const writes: string[] = []
  const pages = [...employees]
  const exec = (async (s: TemplateStringsArray, ...v: unknown[]) => {
    writes.push(flat(s.join("?")))
    void v
    return 1
  }) as never
  const db = {
    $queryRaw: (async (s: TemplateStringsArray, ...v: unknown[]) => {
      const q = flat(s.join("?"))
      queries.push(q)
      if (q.includes('FROM "employees" e')) return pages.shift() ?? []
      if (q.includes('FROM "hr_documents" d WHERE d."employeeId"')) return docs[String(v[0])] ?? []
      throw new Error(`requête inattendue: ${q}`)
    }) as never,
    $executeRaw: exec,
    $transaction: async <T>(fn: (tx: never) => Promise<T>) => fn({ $executeRaw: exec } as never),
  } as unknown as ResidencePermitDb
  return { db, queries, writes }
}
const FLAG = { RESIDENCE_PERMIT_PURGE_ENABLED: "true" }
const req = (auth?: string) => new Request("https://x/api/cron/residence-permits-retention", { headers: auth ? { authorization: auth } : {} })

describe("titres de séjour : 5 ans après le départ", () => {
  it("drapeau : seule la valeur exacte \"true\" active", () => {
    assert.equal(isResidencePermitPurgeEnabled({}), false)
    assert.equal(isResidencePermitPurgeEnabled({ RESIDENCE_PERMIT_PURGE_ENABLED: "yes" }), false)
    assert.equal(isResidencePermitPurgeEnabled(FLAG), true)
  })

  it("sélection : fiche désactivée, aucun contrat en cours, dernier contrat fini depuis plus de 5 ans (horloge de la base)", async () => {
    const { db, queries } = fakeDb([[]], {})
    await purgeExpiredResidencePermits(db, async () => "DELETED")
    assert.equal(RESIDENCE_PERMIT_RETENTION_YEARS, 5)
    const q = queries[0]
    assert.match(q, /e\."active" = false/)
    assert.match(q, /NOT EXISTS \(SELECT 1 FROM "employee_contracts" c WHERE .* c\."endDate" IS NULL\)/)
    assert.match(q, /\(SELECT max\(c\."endDate"\) FROM "employee_contracts" c WHERE .*\) < \(\(now\(\) AT TIME ZONE 'UTC'\) - make_interval\(years => \?::int\)\)::date/)
    assert.match(q, /d\."category" = \?/)
    assert.match(q, /ORDER BY e\."companyId", e\."id" LIMIT \?::int/)
  })

  it("efface les fichiers puis la ligne, ses traces, les échéances liées et les champs de la fiche préremplie", async () => {
    const { db, writes } = fakeDb([[{ id: "e1", companyId: "c1" }]], { e1: [{ id: "d1", rootId: "root", files: ["f-v1", "f-v2"] }] })
    const erased: string[] = []
    const s = await purgeExpiredResidencePermits(db, async (_c, _r, f) => { erased.push(f); return f === "f-v1" ? "ABSENT" : "DELETED" })
    assert.deepEqual(erased, ["f-v1", "f-v2"])
    assert.deepEqual(s, { employeesProcessed: 1, documentsDeleted: 1, filesDeleted: 1, documentsKept: 0, deadlinesDeleted: 2, draftsCleared: 1, complete: true })
    const order = writes.map((w) => /^(DELETE FROM|UPDATE) "(\w+)"/.exec(w)?.slice(1).join(" "))
    assert.deepEqual(order, [
      "DELETE FROM employee_deadline_reminders", "DELETE FROM employee_deadlines", "UPDATE hr_messages",
      "DELETE FROM hr_document_events", "DELETE FROM hr_document_receipts", "DELETE FROM hr_document_notices",
      "DELETE FROM hr_document_accesses", "DELETE FROM hr_documents",
      "DELETE FROM employee_deadline_reminders", "DELETE FROM employee_deadlines", "UPDATE hr_employee_drafts",
    ])
    assert.match(writes[7], /"category" = \?/)
    assert.match(writes[10], /SET "identityExpiry" = NULL, "documentNumberEnd" = NULL, "nationality" = NULL, "sourceSha256" = NULL/)
    // Jamais la fiche salarié, ses contrats ni les autres documents.
    for (const w of writes) assert.doesNotMatch(w, /"employees"|"employee_contracts"|"users"/)
  })

  it("Drive indisponible ou fichier déplacé : la ligne et les autres fichiers restent", async () => {
    const { db, writes } = fakeDb([[{ id: "e1", companyId: "c1" }]], { e1: [{ id: "d1", rootId: "root", files: ["a", "b"] }] })
    const seen: string[] = []
    const s = await purgeExpiredResidencePermits(db, async (_c, _r, f): Promise<FileErasure> => { seen.push(f); return "KEEP" })
    assert.deepEqual(seen, ["a"])
    assert.equal(s.documentsKept, 1); assert.equal(s.documentsDeleted, 0)
    assert.equal(writes.some((w) => /DELETE FROM "hr_documents"|hr_document_events/.test(w)), false)
  })

  it("par lots, avec un curseur (un document gardé n'est pas relu en boucle)", async () => {
    const page = Array.from({ length: RESIDENCE_PERMIT_PURGE_BATCH }, (_, i) => ({ id: `e${String(i).padStart(3, "0")}`, companyId: "c1" }))
    const { db, queries } = fakeDb([page, [{ id: "z", companyId: "c2" }]], {})
    const s = await purgeExpiredResidencePermits(db, async () => "KEEP")
    assert.equal(s.employeesProcessed, RESIDENCE_PERMIT_PURGE_BATCH + 1)
    assert.equal(queries.filter((q) => q.includes('FROM "employees" e')).length, 2)
    assert.match(queries[0], /\(e\."companyId", e\."id"\) > \(\?, \?\)/)
  })

  it("route : refus sans secret, rien si éteint, compteurs si allumé", async () => {
    const prev = process.env.CRON_SECRET
    process.env.CRON_SECRET = "s3cret"
    try {
      const a = fakeDb([], {}); assert.equal((await GET(req(), undefined, { db: a.db, env: FLAG, eraseFile: async () => "DELETED" })).status, 401); assert.equal(a.queries.length, 0)
      const b = fakeDb([], {}); const off = await GET(req("Bearer s3cret"), undefined, { db: b.db, env: {}, eraseFile: async () => "DELETED" })
      assert.deepEqual(await off.json(), { status: "SKIPPED", reason: "DISABLED" }); assert.equal(b.queries.length, 0)
      const c = fakeDb([[]], {}); const on = await GET(req("Bearer s3cret"), undefined, { db: c.db, env: FLAG, eraseFile: async () => "DELETED" })
      assert.deepEqual(await on.json(), { status: "SUCCESS", employeesProcessed: 0, documentsDeleted: 0, filesDeleted: 0, documentsKept: 0, deadlinesDeleted: 0, draftsCleared: 0, complete: true })
    } finally { process.env.CRON_SECRET = prev }
  })

  it("planifié une fois par jour dans vercel.json", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> }
    const e = v.crons.filter((x) => x.path === "/api/cron/residence-permits-retention")
    assert.equal(e.length, 1); assert.match(e[0].schedule, /^\d+ \d+ \* \* \*$/)
  })
})

describe("effacement du fichier sur le Drive RH", () => {
  const meta = (id: string, parents: string[], mimeType = "application/pdf"): DriveFileMetadata => ({ id, name: id, mimeType, size: 1, md5Checksum: null, trashed: false, parents })
  const folder = (id: string) => meta(id, [], "application/vnd.google-apps.folder")
  function api(files: Record<string, DriveFileMetadata | "404" | "500">, deleteError?: "404" | "500") {
    const deleted: string[] = []
    const fail = (c: "404" | "500") => { throw c === "404" ? new DriveProviderError("DRIVE_NOT_FOUND", 404, false) : new DriveProviderError("DRIVE_UNAVAILABLE", 502, true) }
    const client = {
      getFile: async (_t: string, id: string) => { const f = files[id]; if (!f) return fail("404"); if (typeof f === "string") return fail(f); return f },
      deleteFile: async (_t: string, id: string) => { if (deleteError) fail(deleteError); deleted.push(id) },
    } as unknown as DriveApiClient
    return { client, deleted }
  }
  const store = (generation = "g1", accountEmail = "rh@x.test") => ({ hrDocumentStore: { findUnique: async () => ({ connectionGeneration: generation, accountEmail }) } }) as never
  const access = async () => ({ token: "t", generation: "g1", accountEmail: "rh@x.test" })

  it("supprime un fichier rangé dans le dossier RH ; déjà absent = ABSENT", async () => {
    const a = api({ root: folder("root"), f1: meta("f1", ["root"]) })
    const erase = createDriveResidencePermitEraser(store(), a.client, access)
    assert.equal(await erase("c1", "root", "f1"), "DELETED")
    assert.equal(await erase("c1", "root", "gone"), "ABSENT")
    assert.deepEqual(a.deleted, ["f1"])
  })
  it("garde tout si le compte ou la génération diffèrent, si le dossier est illisible, ou si le fichier est ailleurs", async () => {
    const files = { root: folder("root"), f1: meta("f1", ["root"]), moved: meta("moved", ["other"]) }
    const otherGen = api(files); assert.equal(await createDriveResidencePermitEraser(store("g2"), otherGen.client, access)("c1", "root", "f1"), "KEEP")
    const otherAcc = api(files); assert.equal(await createDriveResidencePermitEraser(store("g1", "autre@x.test"), otherAcc.client, access)("c1", "root", "f1"), "KEEP")
    const noAccess = api(files); assert.equal(await createDriveResidencePermitEraser(store(), noAccess.client, async () => { throw new Error("STORAGE_NOT_READY") })("c1", "root", "f1"), "KEEP")
    const noRoot = api({ f1: meta("f1", ["root"]) }); assert.equal(await createDriveResidencePermitEraser(store(), noRoot.client, access)("c1", "root", "f1"), "KEEP")
    const moved = api(files); assert.equal(await createDriveResidencePermitEraser(store(), moved.client, access)("c1", "root", "moved"), "KEEP")
    const down = api({ root: folder("root"), f1: "500" }); assert.equal(await createDriveResidencePermitEraser(store(), down.client, access)("c1", "root", "f1"), "KEEP")
    const delFail = api(files, "500"); assert.equal(await createDriveResidencePermitEraser(store(), delFail.client, access)("c1", "root", "f1"), "KEEP")
    for (const x of [otherGen, otherAcc, noAccess, noRoot, moved, down, delFail]) assert.deepEqual(x.deleted, [])
  })
})
