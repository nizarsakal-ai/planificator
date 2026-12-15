// Dépôt délégué de factures clients (SPEC-INVOICE-IMPORT-001 §12) — tests PostgreSQL sur base jetable migrée.
// Habilitation (variable, rôle, fiche, société, comptes actifs), cloisonnement entre déposants et sociétés, corrections
// limitées, aucune validation possible par le déposant, validation par l'administrateur. Aucun appel OCR.
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { buildFlateCompressedMultiBlockPdf } from "@/lib/acquisition/extraction/pdf-text-extract"
import { INVOICE_DEPOSIT_GRANTS_NAME, resolveInvoiceDepositAccessWith } from "@/lib/invoice-import/deposit-access"
import { DEPOSIT_ERRORS, MAX_DEPOSIT_FILES, addDepositFile, cancelDeposit, createDeposit, getDepositFile, getDepositView, listDeposits, updateDepositRows, type DepositRowPatch } from "@/lib/invoice-import/deposit.service"
import { IMPORT_ERRORS, commitBatch, createBatch, getBatchView, updateBatchRows } from "@/lib/invoice-import/import.service"
import { SYNTHETIC_TIIME_CSV, buildZip } from "../helpers"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const ADMIN = { companyId: "dpA", userId: "dpAdm" }
const INES = { companyId: "dpA", userId: "dpInes" }
const OTHER = { companyId: "dpA", userId: "dpOther" }
const FOREIGN = { companyId: "dpB", userId: "dpForeign" }
async function must<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T> { const r = await p; if (!r.ok) throw new Error(r.error); return r.value }
const pdf = (n: string) => buildFlateCompressedMultiBlockPdf([`Facture no ${n}`, "Date : 10/01/2026", "Client : Client Depot", "Total HT 100,00", "Total TVA 20,00", "Total TTC 120,00"])
const ON = { INVOICE_IMPORT_ENABLED: "true", BILLING_COMPLETE_ENABLED: "true" }
const session = (id: string, role: string, companyId: string | null = "dpA") => async () => ({ user: { id, role, companyId } })
const access = (env: Record<string, string | undefined>, s: Parameters<typeof resolveInvoiceDepositAccessWith>[2]) => resolveInvoiceDepositAccessWith(db, env, s)

before(async () => {
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('dpA','GALYA TEST','dp-a',now()),('dpB','Autre Société','dp-b',now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId","updatedAt","aiConsentAt") VALUES
    ('dpAdm','dp-adm@example.test','x','ADMIN','dpA',now(),now()),('dpInes','dp-ines@example.test','x','EMPLOYEE','dpA',now(),now()),
    ('dpOther','dp-other@example.test','x','TEAM_LEADER','dpA',now(),now()),('dpForeign','dp-foreign@example.test','x','EMPLOYEE','dpB',now(),now())`)
  await db.$executeRawUnsafe(`INSERT INTO employees(id,"companyId","userId","firstName","lastName",role,"updatedAt") VALUES
    ('dpEmpInes','dpA','dpInes','Ines','Fictive','EMPLOYEE',now()),('dpEmpOther','dpA','dpOther','Autre','Fictif','TEAM_LEADER',now()),
    ('dpEmpForeign','dpB','dpForeign','Ailleurs','Fictif','EMPLOYEE',now())`)
  await db.$executeRawUnsafe(`INSERT INTO clients(id,"companyId",name,"updatedAt") VALUES ('dpCl','dpA','Client Depot',now())`)
})
// Les autres suites de l'import comptent des lignes sans filtre de société : ce fichier ne laisse rien derrière lui.
after(async () => {
  const where = { companyId: { in: ["dpA", "dpB"] } }
  await db.importedInvoice.deleteMany({ where })
  await db.invoiceImportBatch.deleteMany({ where })
  await db.importedDocumentFile.deleteMany({ where })
  await db.historyLog.deleteMany({ where })
  await db.client.deleteMany({ where })
  await db.employee.deleteMany({ where })
  await db.user.deleteMany({ where })
  await db.company.deleteMany({ where: { id: { in: ["dpA", "dpB"] } } })
  await db.$disconnect()
})

describe("habilitation de dépôt", () => {
  const grant = (...ids: string[]) => ({ ...ON, [INVOICE_DEPOSIT_GRANTS_NAME]: JSON.stringify(ids) })
  it("fiche listée, compte et société actifs : accès au dépôt, société de session", async () => {
    assert.deepEqual(await access(grant("dpEmpInes"), session("dpInes", "EMPLOYEE")), { userId: "dpInes", companyId: "dpA" })
    assert.deepEqual(await access(grant("dpEmpInes", "dpEmpOther"), session("dpOther", "TEAM_LEADER")), { userId: "dpOther", companyId: "dpA" })
  })
  it("refus : variable absente, vide, invalide, ou fiche non listée", async () => {
    for (const raw of [undefined, "", "dpEmpInes", "{}", JSON.stringify([""]), JSON.stringify(["dpEmpOther"]), JSON.stringify(["dp-ines@example.test"]), JSON.stringify(["dpInes"])]) {
      assert.equal(await access({ ...ON, [INVOICE_DEPOSIT_GRANTS_NAME]: raw }, session("dpInes", "EMPLOYEE")), null, String(raw))
    }
  })
  it("refus : l'un des deux drapeaux éteint", async () => {
    for (const env of [{ INVOICE_IMPORT_ENABLED: "true" }, { BILLING_COMPLETE_ENABLED: "true" }, { INVOICE_IMPORT_ENABLED: "1", BILLING_COMPLETE_ENABLED: "true" }]) {
      assert.equal(await access({ ...env, [INVOICE_DEPOSIT_GRANTS_NAME]: JSON.stringify(["dpEmpInes"]) }, session("dpInes", "EMPLOYEE")), null)
    }
  })
  it("refus : administrateur, client, session sans société, rôle de session qui ne correspond pas à la fiche, autre société", async () => {
    const env = grant("dpEmpInes", "dpEmpForeign")
    assert.equal(await access(env, session("dpAdm", "ADMIN")), null)
    assert.equal(await access(env, session("dpInes", "CLIENT")), null)
    assert.equal(await access(env, session("dpInes", "EMPLOYEE", null)), null)
    assert.equal(await access(env, session("dpInes", "TEAM_LEADER")), null)
    assert.equal(await access(env, session("dpInes", "EMPLOYEE", "dpB")), null, "fiche d'une société, session d'une autre")
    assert.equal(await access(env, async () => null), null)
  })
  it("refus dès que la fiche ou le compte est désactivé", async () => {
    const env = grant("dpEmpInes")
    await db.employee.update({ where: { id: "dpEmpInes" }, data: { active: false } })
    assert.equal(await access(env, session("dpInes", "EMPLOYEE")), null)
    await db.employee.update({ where: { id: "dpEmpInes" }, data: { active: true } })
    await db.user.update({ where: { id: "dpInes" }, data: { active: false } })
    assert.equal(await access(env, session("dpInes", "EMPLOYEE")), null)
    await db.user.update({ where: { id: "dpInes" }, data: { active: true } })
    assert.ok(await access(env, session("dpInes", "EMPLOYEE")))
  })
})

describe("dépôt, corrections et cloisonnement", () => {
  let id = ""
  it("le déposant dépose un PDF et voit sa ligne, sans rien de l'état de la société", async () => {
    id = (await createDeposit(db, INES)).id
    const r = await must(addDepositFile(db, INES, id, { name: "facture.pdf", data: pdf("DEP-1") }))
    assert.equal(r.added, 1)
    const v = await getDepositView(db, INES, id)
    assert.ok(v)
    assert.deepEqual([v.status, v.rows.length, v.rows[0].number, v.rows[0].clientName, v.rows[0].ttcCents, v.summary], ["PREVIEW", 1, "DEP-1", "Client Depot", "12000", null])
    assert.deepEqual(Object.keys(v.rows[0]).sort(), ["clientName", "dueDate", "excluded", "fileId", "fileName", "htCents", "id", "issueDate", "kind", "notes", "number", "ttcCents", "vatCents"])
    assert.deepEqual((await listDeposits(db, INES)).map((d) => [d.id, d.status]), [[id, "PREVIEW"]])
  })
  it("refus des exports tabulaires, des archives et des fichiers inconnus", async () => {
    for (const [name, data] of [["export.csv", Buffer.from(SYNTHETIC_TIIME_CSV)], ["lot.zip", buildZip([{ name: "a.pdf", data: pdf("Z-1") }])], ["note.txt", Buffer.from("bonjour")]] as const) {
      assert.deepEqual(await addDepositFile(db, INES, id, { name, data }), { ok: false, error: DEPOSIT_ERRORS.fileType }, name)
    }
    assert.equal((await getDepositView(db, INES, id))?.rows.length, 1)
  })
  it("un autre employé, une autre société et un lot d'administrateur sont hors d'atteinte", async () => {
    const v = await getDepositView(db, INES, id)
    assert.ok(v)
    const fileId = v.rows[0].fileId
    assert.ok(fileId)
    const adminBatch = (await createBatch(db, ADMIN, { sourceSystem: "PDF", sourceLabel: null })).id
    for (const who of [OTHER, FOREIGN]) {
      assert.equal(await getDepositView(db, who, id), null)
      assert.equal(await getDepositFile(db, who, id, fileId), null)
      assert.deepEqual(await addDepositFile(db, who, id, { name: "x.pdf", data: pdf("X-1") }), { ok: false, error: DEPOSIT_ERRORS.notFound })
      assert.deepEqual(await updateDepositRows(db, who, id, v.version, [{ id: v.rows[0].id, number: "PIRATE" }]), { ok: false, error: DEPOSIT_ERRORS.notFound })
      assert.deepEqual(await cancelDeposit(db, who, id), { ok: false, error: DEPOSIT_ERRORS.notFound })
      assert.deepEqual(await listDeposits(db, who), [])
    }
    assert.equal(await getDepositView(db, INES, adminBatch), null, "le déposant ne lit pas un import de l'administrateur")
    assert.deepEqual(await addDepositFile(db, INES, adminBatch, { name: "x.pdf", data: pdf("X-2") }), { ok: false, error: DEPOSIT_ERRORS.notFound })
    assert.deepEqual(await cancelDeposit(db, INES, adminBatch), { ok: false, error: DEPOSIT_ERRORS.notFound })
    assert.ok(await getDepositFile(db, INES, id, fileId), "le déposant relit sa propre pièce")
    assert.equal(await getDepositFile(db, INES, id, "inconnu"), null)
    assert.equal((await getDepositView(db, INES, id))?.rows[0].number, "DEP-1", "aucune écriture étrangère n'a pris")
  })
  it("corrections limitées : un rattachement client, chantier ou une décision glissés dans la demande sont écartés", async () => {
    const v = await getDepositView(db, INES, id)
    assert.ok(v)
    const smuggled = { id: v.rows[0].id, number: "DEP-001", clientId: "dpCl", createClient: true, worksiteId: "w", decision: "KEEP", status: "PAID", kind: "SUPPLIER" } as unknown as DepositRowPatch
    await must(updateDepositRows(db, INES, id, v.version, [smuggled]))
    const row = (await getBatchView(db, ADMIN, id))?.analyzed[0].row
    assert.ok(row)
    assert.deepEqual([row.number, row.kind, row.clientId, row.createClient, row.worksiteId, row.decision, row.status], ["DEP-001", "INVOICE", null, false, null, null, "UNKNOWN"])
    assert.deepEqual(await updateDepositRows(db, INES, id, v.version, [{ id: v.rows[0].id, number: "TROP-TARD" }]), { ok: false, error: IMPORT_ERRORS.stale }, "verrou optimiste conservé")
  })
  it("le déposant n'a aucune voie de validation ; l'administrateur valide, le dépôt passe en lecture seule", async () => {
    const service = await import("@/lib/invoice-import/deposit.service")
    const actions = await import("node:fs").then((fs) => fs.readFileSync("src/lib/actions/invoice-deposit.actions.ts", "utf8"))
    assert.deepEqual(Object.keys(service).filter((k) => /commit|valid/i.test(k)), [])
    assert.ok(!/commitBatch|requireInvoiceImportAdmin|requireBillingAdmin/.test(actions))
    assert.equal(await db.importedInvoice.count({ where: { companyId: "dpA" } }), 0, "rien n'est importé tant que l'administrateur n'a pas validé")

    let admin = await getBatchView(db, ADMIN, id)
    assert.ok(admin)
    await must(updateBatchRows(db, ADMIN, id, admin.version, [{ id: admin.analyzed[0].row.id, clientId: "dpCl" }]))
    admin = await getBatchView(db, ADMIN, id)
    assert.ok(admin)
    await must(commitBatch(db, ADMIN, id, admin.version))
    const piece = await db.importedInvoice.findFirstOrThrow({ where: { companyId: "dpA" }, select: { number: true, createdById: true } })
    assert.deepEqual(piece, { number: "DEP-001", createdById: "dpAdm" })
    assert.equal((await db.invoiceImportBatch.findUniqueOrThrow({ where: { id }, select: { committedById: true } })).committedById, "dpAdm")

    const v = await getDepositView(db, INES, id)
    assert.ok(v)
    assert.deepEqual([v.status, v.rows.length, v.summary?.toImport], ["COMMITTED", 0, 1])
    assert.deepEqual(await addDepositFile(db, INES, id, { name: "tard.pdf", data: pdf("DEP-2") }), { ok: false, error: IMPORT_ERRORS.closed })
    assert.deepEqual(await cancelDeposit(db, INES, id), { ok: false, error: IMPORT_ERRORS.closed })
    assert.equal(await getDepositFile(db, INES, id, "x"), null)
  })
  it("un dépôt redéposé ne révèle pas au déposant qu'une pièce existe déjà", async () => {
    const again = (await createDeposit(db, INES)).id
    await must(addDepositFile(db, INES, again, { name: "facture-bis.pdf", data: pdf("DEP-001") }))
    const v = await getDepositView(db, INES, again)
    assert.ok(v)
    assert.deepEqual(v.rows[0].notes, [], "doublon et conflit restent une information de l'administrateur")
    assert.equal((await getBatchView(db, ADMIN, again))?.analyzed[0].outcome !== "IMPORT", true, "l'administrateur, lui, voit le doublon")
    await must(cancelDeposit(db, INES, again))
    assert.equal((await getDepositView(db, INES, again))?.status, "CANCELLED")
  })
  it("plafond de pièces d'un dépôt", async () => {
    const capped = (await createDeposit(db, INES)).id
    await must(addDepositFile(db, INES, capped, { name: "a.pdf", data: pdf("CAP-1") }, { maxFiles: 1 }))
    const r = await addDepositFile(db, INES, capped, { name: "b.pdf", data: pdf("CAP-2") }, { maxFiles: 9999 })
    assert.equal(r.ok, true, "sous le plafond par défaut")
    const full = await addDepositFile(db, INES, capped, { name: "c.pdf", data: pdf("CAP-3") }, { maxFiles: 2 })
    assert.ok(!full.ok || full.value.remaining === 1, "au plafond : la pièce n'est pas ajoutée")
    assert.equal((await getDepositView(db, INES, capped))?.rows.length, 2)
    assert.ok(MAX_DEPOSIT_FILES <= 50)
    await must(cancelDeposit(db, INES, capped))
  })
})
