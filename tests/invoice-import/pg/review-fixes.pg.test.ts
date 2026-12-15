// Correctifs de la revue du 24/11/2026 (SPEC-INVOICE-IMPORT-001 §11) — tests PostgreSQL sur base jetable migrée.
// M1 : réimport du même PDF après correction du numéro ou de la nature. M3 : ZIP de scans avec OCR FICTIF (aucun appel réel) —
// interruption, reprise sans relecture, budget de temps, pièce illisible, purge des pièces orphelines.
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { buildFlateCompressedMultiBlockPdf, buildMinimalEmptyPdf } from "@/lib/acquisition/extraction/pdf-text-extract"
import { IMPORT_ERRORS, MAX_LIST_PAGE, SAVE_EVERY_FILES, addFileToBatch, cancelBatch, clientHintFromText, commitBatch, createBatch, expireStalePreviews, getBatchView, getImportedFile, listImportedInvoices, purgeOrphanFiles, updateBatchRows, type RowPatch } from "@/lib/invoice-import/import.service"
import { setOcrProviderForTests, type OcrExtraction } from "@/lib/accounting/c5/ocr-provider"
import type { ExtractedDocument } from "@/lib/invoice-import/pdf-extract"
import { buildZip } from "../helpers"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const A = { companyId: "rfA", userId: "rfAdmA" }
const B = { companyId: "rfB", userId: "rfAdmB" }
async function must<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T> { const r = await p; if (!r.ok) throw new Error(r.error); return r.value }
async function view(id: string, ctx = A) { const v = await getBatchView(db, ctx, id); if (!v) throw new Error("lot introuvable"); return v }
const newBatch = async (ctx = A) => (await createBatch(db, ctx, { sourceSystem: "PDF", sourceLabel: null })).id
const files = (companyId = "rfA") => db.importedDocumentFile.count({ where: { companyId } })
const pieces = () => db.importedInvoice.findMany({ where: { companyId: "rfA" }, orderBy: { number: "asc" }, select: { number: true, kind: true, totalTTCCents: true, fileId: true } })
const textPdf = (lines: string[]) => buildFlateCompressedMultiBlockPdf(lines)
/** Scan fictif : PDF sans couche texte, rendu unique par un suffixe (empreinte distincte). */
const scan = (i: number) => Buffer.concat([buildMinimalEmptyPdf(), Buffer.from(`\n%scan-fictif-${i}\n`)])
const ocr = (number: string): ExtractedDocument => ({ kind: "INVOICE", number, issueDate: "2026-01-10", dueDate: null, htCents: BigInt(10000), vatCents: BigInt(2000), ttcCents: BigInt(12000), issuerName: null, issuerSiret: null, creditedNumber: null, text: "", method: "OCR", note: null })
const zipOf = (count: number, from = 1) => buildZip(Array.from({ length: count }, (_, i) => ({ name: `scan-${from + i}.pdf`, data: scan(from + i) })))

before(async () => {
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('rfA','GALYA TEST','rf-a',now()),('rfB','Autre Société','rf-b',now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId","updatedAt","aiConsentAt") VALUES ('rfAdmA','rf-a@example.test','x','ADMIN','rfA',now(),now()),('rfAdmB','rf-b@example.test','x','ADMIN','rfB',now(),now())`)
  await db.$executeRawUnsafe(`INSERT INTO clients(id,"companyId",name,"updatedAt") VALUES ('rfCl','rfA','Client Fictif',now())`)
})
after(async () => { setOcrProviderForTests(null); await db.$disconnect() })

describe("M1 — réimport du même PDF après correction", () => {
  const invoicePdf = textPdf(["Facture no 000O17", "Date : 10/01/2026", "Client : Client Fictif", "Total HT 100,00", "Total TVA 20,00", "Total TTC 120,00"])
  it("numéro corrigé au premier import : le PDF redéposé est bloqué, la validation refusée, aucune seconde pièce", async () => {
    let id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "piece.pdf", data: invoicePdf }))
    let v = await view(id)
    assert.deepEqual([v.analyzed[0].row.number, v.analyzed[0].outcome], ["000O17", "IMPORT"])
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: "000017" }]))
    await must(commitBatch(db, A, id, (await view(id)).version))

    id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "piece-copie.pdf", data: invoicePdf }))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].row.number, v.analyzed[0].outcome, v.analyzed[0].anomalies.filter((a) => a.blocking).map((a) => a.code)], ["000O17", "BLOCKED", ["FILE_ALREADY_IMPORTED"]])
    assert.deepEqual(v.analyzed[0].conflict?.differences, [{ field: "Numéro", existing: "000017", incoming: "000O17" }])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    assert.deepEqual((await pieces()).map((p) => [p.number, p.totalTTCCents]), [["000017", BigInt(12000)]])

    // « Conserver l'existant » : la ligne est ignorée, il n'y a donc rien à importer ; la pièce d'origine est intacte.
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, decision: "KEEP" }]))
    v = await view(id)
    assert.deepEqual([v.summary.toImport, v.summary.skipped, v.summary.blocked], [0, 1, 0])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    assert.equal((await pieces()).length, 1)
    await must(cancelBatch(db, A, id))
    assert.ok((await pieces())[0].fileId, "le PDF de la pièce importée survit à l'annulation du lot de réimport")
  })
  it("nature corrigée (lue « facture », validée « avoir ») : le PDF redéposé ne crée pas de facture en plus de l'avoir", async () => {
    const pdf = textPdf(["Facture no AV-55", "Date : 12/01/2026", "Client : Client Fictif", "Total HT 50,00", "Total TVA 10,00", "Total TTC 60,00"])
    let id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "av.pdf", data: pdf }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, kind: "CREDIT_NOTE" }]))
    await must(commitBatch(db, A, id, (await view(id)).version))
    id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "av.pdf", data: pdf }))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].row.kind, v.analyzed[0].outcome, v.analyzed[0].conflict?.differences], ["INVOICE", "BLOCKED", [{ field: "Type de pièce", existing: "Avoir", incoming: "Facture" }]])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    assert.deepEqual((await pieces()).map((p) => [p.number, p.kind]), [["000017", "INVOICE"], ["AV-55", "CREDIT_NOTE"]])
    await must(cancelBatch(db, A, id))
  })
  it("non-régression : même PDF, même identité ⇒ « déjà importée » ; un même PDF déposé par une autre société n'est pas concerné", async () => {
    let id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "piece.pdf", data: invoicePdf }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: "000017" }]))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].outcome, v.analyzed[0].anomalies.map((a) => a.code)], ["SKIP", ["ALREADY_IMPORTED"]])
    await must(cancelBatch(db, A, id))
    id = await newBatch(B)
    await must(addFileToBatch(db, B, id, { name: "piece.pdf", data: invoicePdf }))
    v = await view(id, B)
    assert.ok(!v.analyzed[0].anomalies.some((a) => a.code === "FILE_ALREADY_IMPORTED"))
    await must(cancelBatch(db, B, id))
  })
})

describe("M3 — ZIP de scans, OCR fictif", () => {
  it("interruption en cours de dépôt : le travail déjà enregistré est conservé, la reprise ne relit que le reste", async () => {
    const zip = zipOf(12)
    const id = await newBatch()
    const before = await files()
    let calls = 0
    // Arrêt brutal simulé après 7 lectures (durée maximale de la plateforme atteinte) : l'horloge injectée lève, l'exception sort
    // de addFileToBatch sans passer par l'enregistrement final — comme un processus tué.
    const extract = async (): Promise<ExtractedDocument> => { calls++; return ocr(`S-${calls}`) }
    const clock = () => { if (calls >= 7) throw new Error("arrêt simulé"); return 0 }
    await assert.rejects(addFileToBatch(db, A, id, { name: "scans.zip", data: zip }, { extract, now: clock }), /arrêt simulé/)
    const saved = (await view(id)).analyzed.length
    assert.equal(saved, SAVE_EVERY_FILES, "la première tranche est enregistrée malgré l'interruption")
    assert.ok((await files()) - before <= saved + SAVE_EVERY_FILES, "au plus une tranche de pièces hors lot")

    calls = 0
    const r = await must(addFileToBatch(db, A, id, { name: "scans.zip", data: zip }, { extract: async () => { calls++; return ocr(`R-${calls}`) } }))
    assert.equal(calls, 12 - saved, "les pièces déjà dans le lot ne sont pas relues")
    assert.deepEqual([r.added, r.remaining], [12 - saved, 0])
    assert.match(r.warnings.join(" "), new RegExp(`${saved} pièces déjà présentes`))
    assert.equal((await view(id)).analyzed.length, 12)
    assert.equal((await files()) - before, 12, "aucune pièce en double, aucune pièce orpheline après la reprise")
    await must(cancelBatch(db, A, id))
    assert.equal(await files(), before, "l'annulation supprime les 12 pièces du lot")
  })
  it("budget de temps épuisé : arrêt propre, lot enregistré, reste annoncé, puis reprise jusqu'au bout sans relecture", async () => {
    const zip = zipOf(9, 100)
    const id = await newBatch()
    const before = await files()
    let clock = 0, calls = 0
    const slow = async () => { calls++; clock += 1_000; return ocr(`T-${calls}`) }
    let r = await must(addFileToBatch(db, A, id, { name: "lot.zip", data: zip }, { extract: slow, now: () => clock, budgetMs: 4_000 }))
    assert.deepEqual([calls, r.added, r.remaining], [4, 4, 5])
    assert.match(r.warnings.join(" "), /5 pièce\(s\) non traitée\(s\) faute de temps/)
    assert.deepEqual([(await view(id)).analyzed.length, (await files()) - before], [4, 4], "les pièces non traitées ne sont pas stockées")
    r = await must(addFileToBatch(db, A, id, { name: "lot.zip", data: zip }, { extract: slow, now: () => clock, budgetMs: 60_000 }))
    assert.deepEqual([calls, r.added, r.remaining, (await view(id)).analyzed.length], [9, 5, 0, 9])
    await must(cancelBatch(db, A, id))
    assert.equal(await files(), before)
  })
  it("une pièce illisible ou trop lente ne fait plus échouer le dépôt : ligne à compléter, pièce conservée", async () => {
    const id = await newBatch()
    let calls = 0
    const flaky = async (): Promise<ExtractedDocument> => { calls++; if (calls === 2) throw new Error("lecteur en échec"); if (calls === 3) return new Promise<ExtractedDocument>(() => undefined); return ocr(`U-${calls}`) }
    const r = await must(addFileToBatch(db, A, id, { name: "mix.zip", data: zipOf(4, 200) }, { extract: flaky, perFileMs: 1_000 }))
    assert.equal(r.added, 4)
    const rows = (await view(id)).analyzed
    // Numéro illisible : celui du nom du fichier est proposé (comportement existant, #170) ; les autres champs restent à saisir.
    assert.deepEqual(rows.map((a) => [a.row.number, a.row.ttcCents]), [["U-1", "12000"], ["scan-201", null], ["scan-202", null], ["U-4", "12000"]])
    assert.match(rows[1].row.extractionNote ?? "", /impossible/)
    assert.match(rows[2].row.extractionNote ?? "", /trop longue/)
    assert.ok(rows.every((a) => a.row.fileId), "chaque pièce reste rattachée à sa ligne")
    assert.deepEqual([rows[1].outcome, rows[2].outcome], ["BLOCKED", "BLOCKED"])
    await must(cancelBatch(db, A, id))
  })
  it("purge : seules les pièces sans facture, hors lot en aperçu et hors délai de grâce sont supprimées ; jamais celles d'une autre société", async () => {
    const before = await files()
    const insert = (companyId: string, sha: string) => db.importedDocumentFile.create({ data: { companyId, sha256: sha, mime: "application/pdf", size: 4, data: Buffer.from("%PDF"), originalName: "orphelin.pdf" } })
    await insert("rfA", "orphelin-a"); await insert("rfB", "orphelin-b")
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "en-cours.zip", data: zipOf(2, 300) }, { extract: async () => ocr("P-1") }))
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000)
    assert.equal(await purgeOrphanFiles(db, A), 0, "dans le délai de grâce : rien n'est supprimé (un dépôt peut être en cours)")
    assert.equal(await purgeOrphanFiles(db, A, later), 1, "hors délai : l'orphelin de la société est supprimé")
    assert.equal((await files()) - before, 2, "les 2 pièces du lot en aperçu sont conservées")
    assert.equal((await pieces()).filter((p) => p.fileId).length, 2, "les PDF des pièces importées sont conservés")
    assert.equal(await files("rfB"), 1, "l'orphelin de l'autre société n'est pas touché")
    assert.equal(await purgeOrphanFiles(db, A, later), 0, "idempotent")
    await must(cancelBatch(db, A, id))
    assert.equal(await files(), before)
  })
})

describe("plusieurs pièces légitimes dans un même PDF", () => {
  const combined = textPdf(["Facture no M-1", "Date : 05/02/2026", "Client : Client Fictif", "Total HT 100,00", "Total TVA 20,00", "Total TTC 120,00", "Facture no M-2 en page 2"])
  it("la seconde pièce s'importe sur confirmation explicite ; les deux partagent le PDF ; le redépôt reconnaît les deux", async () => {
    let id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "fevrier.pdf", data: combined }))
    await must(commitBatch(db, A, id, (await view(id)).version))

    // Redépôt du même PDF pour saisir la seconde pièce qu'il contient : le numéro est corrigé en M-2.
    id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "fevrier.pdf", data: combined }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: "M-2", htCents: "20000", vatCents: "4000", ttcCents: "24000" }]))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].outcome, v.analyzed[0].canImportAsDistinct], ["BLOCKED", true])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false, "sans confirmation, rien n'est importé")
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, decision: "DISTINCT" }]))
    v = await view(id)
    assert.equal(v.analyzed[0].outcome, "IMPORT")
    await must(commitBatch(db, A, id, v.version))

    const both = (await pieces()).filter((p) => p.number.startsWith("M-"))
    assert.deepEqual(both.map((p) => [p.number, p.totalTTCCents]), [["M-1", BigInt(12000)], ["M-2", BigInt(24000)]])
    assert.ok(both[0].fileId && both[0].fileId === both[1].fileId, "un seul PDF stocké pour les deux pièces")
    const [one, two] = await db.importedInvoice.findMany({ where: { companyId: "rfA", number: { in: ["M-1", "M-2"] } }, orderBy: { number: "asc" }, select: { id: true } })
    assert.equal((await getImportedFile(db, "rfA", { invoiceId: one.id }))?.mime, "application/pdf")
    assert.equal((await getImportedFile(db, "rfA", { invoiceId: two.id }))?.mime, "application/pdf")

    // Troisième dépôt : la lecture redonne M-1, reconnue « déjà importée » ; aucune troisième pièce.
    id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "fevrier.pdf", data: combined }))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].row.number, v.analyzed[0].outcome], ["M-1", "SKIP"])
    await must(cancelBatch(db, A, id))
    assert.equal((await pieces()).filter((p) => p.number.startsWith("M-")).length, 2)
    assert.ok((await pieces()).filter((p) => p.number.startsWith("M-")).every((p) => p.fileId), "l'annulation ne supprime pas le PDF partagé")
  })
  it("« DISTINCT » forgé sur une ligne sans rapport (conflit de numéro) : la validation reste refusée", async () => {
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "fevrier.pdf", data: combined }))
    let v = await view(id)
    // Le numéro est forcé sur celui d'une AUTRE pièce importée (000017) avec un autre montant, et « DISTINCT » est envoyé.
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: "000017", ttcCents: "99900", htCents: "97900", vatCents: "2000", decision: "DISTINCT" }]))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].outcome, v.analyzed[0].anomalies.filter((a) => a.blocking).map((a) => a.code)], ["BLOCKED", ["CONFLICT"]])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    await must(cancelBatch(db, A, id))
  })
})

describe("nettoyage après échec", () => {
  const later = () => new Date(Date.now() + 2 * 60 * 60 * 1000)
  it("écriture concurrente pendant un dépôt : le dépôt échoue proprement, ses pièces hors lot sont purgées, le lot de l'autre écrivain est intact", async () => {
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "depart.zip", data: zipOf(1, 400) }, { extract: async () => ocr("C-0") }))
    const before = await files()
    let bumped = false
    // Pendant la lecture, un autre onglet enregistre une correction : la version du lot change.
    const extract = async (): Promise<ExtractedDocument> => {
      if (!bumped) { bumped = true; const v = await view(id); await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: "C-0-corrige" }])) }
      return ocr("C-x")
    }
    const r = await addFileToBatch(db, A, id, { name: "suite.zip", data: zipOf(3, 410) }, { extract })
    assert.deepEqual(r, { ok: false, error: IMPORT_ERRORS.stale })
    const v = await view(id)
    assert.deepEqual(v.analyzed.map((a) => a.row.number), ["C-0-corrige"], "la correction concurrente n'est pas écrasée, aucune ligne à moitié écrite")
    assert.equal((await files()) - before, 3, "les 3 pièces du dépôt refusé sont en base, hors lot")
    assert.equal(await purgeOrphanFiles(db, A, later()), 3, "la purge les supprime")
    assert.equal((await files()) - before, 0)
    assert.ok((await view(id)).analyzed[0].row.fileId, "la pièce du lot en aperçu est conservée")
    await must(cancelBatch(db, A, id))
  })
  it("validation refusée (ligne bloquée) : rien n'est écrit, les pièces restent dans le lot en aperçu et survivent à la purge", async () => {
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "bloque.zip", data: zipOf(2, 420) }, { extract: async () => ({ ...ocr(""), number: null, issueDate: null }) }))
    const [filesBefore, piecesBefore] = [await files(), (await pieces()).length]
    const v = await view(id)
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    assert.equal(await purgeOrphanFiles(db, A, later()), 0)
    assert.deepEqual([await files(), (await pieces()).length, (await view(id)).status], [filesBefore, piecesBefore, "PREVIEW"])
    await must(cancelBatch(db, A, id))
    assert.equal(await files(), filesBefore - 2, "l'annulation supprime les pièces du lot")
  })
  it("lot validé avec une ligne exclue : sa pièce, devenue inutile, est purgée ; celles des pièces importées restent", async () => {
    const id = await newBatch()
    let i = 0
    await must(addFileToBatch(db, A, id, { name: "mixte.zip", data: zipOf(2, 430) }, { extract: async () => ocr(`X-${++i}`) }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, clientId: "rfCl" }, { id: v.analyzed[1].row.id, excluded: true }]))
    v = await view(id)
    await must(commitBatch(db, A, id, v.version))
    const before = await files()
    assert.equal(await purgeOrphanFiles(db, A, later()), 1)
    assert.equal(await files(), before - 1)
    const kept = await db.importedInvoice.findFirstOrThrow({ where: { companyId: "rfA", number: "X-1" }, select: { id: true } })
    assert.ok(await getImportedFile(db, "rfA", { invoiceId: kept.id }), "le PDF de la pièce importée est toujours lisible")
  })
})

describe("limites ZIP et OCR (OCR fictif)", () => {
  it("archive refusée en bloc, sans rien stocker : 501 entrées, archive chiffrée, contenu illisible", async () => {
    const id = await newBatch()
    const before = await files()
    const tooMany = buildZip(Array.from({ length: 501 }, (_, i) => ({ name: `s-${i}.pdf`, data: Buffer.from("x") })))
    const cases: [string, Buffer, RegExp][] = [
      ["501.zip", tooMany, /501 fichiers, maximum 500/],
      ["chiffre.zip", buildZip([{ name: "a.pdf", data: scan(1), flags: 1 }]), /mot de passe/],
      ["casse.zip", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("pas une archive")]), /illisible/],
    ]
    for (const [name, data, message] of cases) {
      const r = await addFileToBatch(db, A, id, { name, data }, { extract: async () => { throw new Error("ne doit pas être appelé") } })
      assert.ok(!r.ok && message.test(r.error), `${name} : ${r.ok ? "accepté" : r.error}`)
    }
    assert.deepEqual([await files(), (await view(id)).analyzed.length], [before, 0])
    await must(cancelBatch(db, A, id))
  })
  it("entrées non prises en charge ou vides : signalées, les autres sont traitées", async () => {
    const id = await newBatch()
    const zip = buildZip([{ name: "ok.pdf", data: scan(440) }, { name: "notes.exe", data: Buffer.from("MZ binaire") }, { name: "vide.pdf", data: Buffer.alloc(0) }])
    const r = await must(addFileToBatch(db, A, id, { name: "mix.zip", data: zip }, { extract: async () => ocr("Z-1") }))
    assert.deepEqual([r.added, r.warnings.length], [1, 2])
    assert.equal((await view(id)).analyzed.length, 1)
    await must(cancelBatch(db, A, id))
  })
  it("lot plein : les pièces en trop ne sont ni stockées ni lues, et leur nombre est annoncé", async () => {
    const id = await newBatch()
    const before = await files()
    let calls = 0
    const r = await must(addFileToBatch(db, A, id, { name: "plein.zip", data: zipOf(7, 450) }, { extract: async () => { calls++; return ocr(`L-${calls}`) }, maxFiles: 4 }))
    assert.deepEqual([calls, r.added, r.remaining, (await files()) - before], [4, 4, 3, 4])
    assert.match(r.warnings.join(" "), /Trop de pièces/)
    await must(cancelBatch(db, A, id))
    assert.equal(await files(), before)
  })
  it("appels OCR : un PDF avec texte n'en déclenche aucun, un scan en déclenche un seul, un scan déjà dans le lot aucun", async () => {
    let calls = 0
    const fake: OcrExtraction = { supplier: "Galya Test", siret: null, invoiceNumber: "O-1", date: "2026-02-01", totalHTCents: BigInt(1000), vatCents: BigInt(200), totalTTCCents: BigInt(1200), vatRateBp: 2000, category: null, confidence: {}, amountsAdjusted: false, rawText: "" }
    setOcrProviderForTests({ name: "fictif", extract: async () => { calls++; return fake } })
    const id = await newBatch()
    const zip = buildZip([{ name: "texte.pdf", data: textPdf(["Facture no O-9", "Date : 01/02/2026", "Client : Client Fictif", "Total HT 10,00", "Total TVA 2,00", "Total TTC 12,00"]) }, { name: "scan.pdf", data: scan(460) }])
    await must(addFileToBatch(db, A, id, { name: "ocr.zip", data: zip }))
    assert.equal(calls, 1, "seul le scan appelle l'OCR")
    await must(addFileToBatch(db, A, id, { name: "ocr.zip", data: zip }))
    assert.equal(calls, 1, "redépôt : aucune relecture")
    const v = await view(id)
    assert.deepEqual(v.analyzed.map((a) => a.row.number).sort(), ["O-1", "O-9"])
    setOcrProviderForTests(null)
    // OCR désactivé (réglage par défaut hors production) : le scan est conservé, la ligne est à saisir, aucun appel.
    await must(addFileToBatch(db, A, id, { name: "scan2.pdf", data: scan(461) }))
    assert.equal(calls, 1)
    assert.match((await view(id)).analyzed.find((a) => a.row.fileName === "scan2.pdf")?.row.extractionNote ?? "", /OCR.*désactivée/)
    await must(cancelBatch(db, A, id))
  })
})

describe("constats mineurs (m1 à m8)", () => {
  const scanOcr: OcrExtraction = { supplier: "Galya Test", siret: null, invoiceNumber: "AVS-1", date: "2026-03-01", totalHTCents: BigInt(1000), vatCents: BigInt(200), totalTTCCents: BigInt(1200), vatRateBp: 2000, category: null, confidence: {}, amountsAdjusted: false, rawText: "" }
  it("m1 : un scan nommé « avoir » est proposé comme avoir, avec une note ; un scan ordinaire reste une facture", async () => {
    setOcrProviderForTests({ name: "fictif", extract: async () => scanOcr })
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "2026-03-01_Avoir_AVS-1_Client_Fictif.pdf", data: scan(500) }))
    await must(addFileToBatch(db, A, id, { name: "2026-03-01_Facture_FS-1_Savoir_Faire.pdf", data: scan(501) }))
    setOcrProviderForTests(null)
    const rows = (await view(id)).analyzed
    assert.deepEqual(rows.map((a) => a.row.kind), ["CREDIT_NOTE", "INVOICE"], "« Savoir » ne contient pas le mot « avoir » isolé")
    assert.match(rows[0].row.extractionNote ?? "", /proposé comme avoir/)
    await must(cancelBatch(db, A, id))
  })
  it("m2 : client cité dans le texte libre ⇒ à confirmer ; sur une ligne « Client : » ou appuyé par le nom du fichier ⇒ retenu", async () => {
    await db.$executeRawUnsafe(`INSERT INTO clients(id,"companyId",name,"updatedAt") VALUES ('rfParis','rfA','Paris Events',now())`)
    const body = (number: string, lines: string[]) => textPdf([`Facture no ${number}`, "Date : 02/03/2026", ...lines, "Total HT 10,00", "Total TVA 2,00", "Total TTC 12,00"])
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "g1.pdf", data: body("G-1", ["Lieu de la prestation : salon Paris Events, hall 4"]) }))
    await must(addFileToBatch(db, A, id, { name: "g2.pdf", data: body("G-2", ["Client : Paris Events"]) }))
    await must(addFileToBatch(db, A, id, { name: "2026-03-02_Facture_G-3_GALYA_TEST_PARIS_EVENTS.pdf", data: body("G-3", ["Prestation au salon Paris Events"]) }))
    let v = await view(id)
    const by = (n: string) => v.analyzed.find((a) => a.row.number === n)!
    assert.deepEqual([by("G-1").outcome, by("G-1").anomalies.filter((a) => a.blocking).map((a) => a.code), by("G-1").clientCandidates.map((c) => c.id)], ["BLOCKED", ["CLIENT_TO_CONFIRM"], ["rfParis"]])
    assert.deepEqual([by("G-2").outcome, by("G-2").resolvedClientId], ["IMPORT", "rfParis"])
    assert.deepEqual([by("G-3").outcome, by("G-3").resolvedClientId], ["IMPORT", "rfParis"])
    // Confirmation : choisir le client lève le blocage ; saisir un autre nom à la main retire la supposition.
    await must(updateBatchRows(db, A, id, v.version, [{ id: by("G-1").row.id, clientId: "rfParis" }]))
    v = await view(id)
    assert.equal(by("G-1").outcome, "IMPORT")
    await must(cancelBatch(db, A, id))
  })
  it("m3 : un lot en aperçu inactif depuis 30 jours est annulé et ses pièces purgées ; un lot récent n'est pas touché", async () => {
    const old = await newBatch(), recent = await newBatch()
    await must(addFileToBatch(db, A, old, { name: "vieux.zip", data: zipOf(2, 510) }, { extract: async () => ocr("V-1") }))
    await must(addFileToBatch(db, A, recent, { name: "recent.zip", data: zipOf(1, 520) }, { extract: async () => ocr("V-2") }))
    const before = await files()
    const in31days = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000)
    assert.equal(await expireStalePreviews(db, A), 0, "rien n'expire avant le délai")
    await db.$executeRawUnsafe(`UPDATE invoice_import_batches SET "updatedAt" = now() + interval '30 days 12 hours' WHERE id = '${recent}'`)
    assert.equal(await expireStalePreviews(db, A, in31days), 1)
    assert.deepEqual([(await view(old)).status, (await view(recent)).status], ["CANCELLED", "PREVIEW"])
    assert.equal(await purgeOrphanFiles(db, A, in31days), 2, "les pièces du lot expiré sont purgées")
    assert.equal(await files(), before - 2)
    assert.equal(await expireStalePreviews(db, B, in31days), 0, "une société n'expire jamais les lots d'une autre")
    await must(cancelBatch(db, A, recent))
  })
  it("m4 : une clé de correction à « undefined » n'efface plus le champ ; l'aperçu reste affichable", async () => {
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "u.zip", data: zipOf(1, 530) }, { extract: async () => ocr("U4-1") }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, number: undefined, issueDate: undefined, clientId: "rfCl" } as RowPatch]))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].row.number, v.analyzed[0].row.issueDate, v.analyzed[0].row.clientId], ["U4-1", "2026-01-10", "rfCl"])
    // Effacement voulu : `null` reste appliqué.
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, issueDate: null }]))
    assert.equal((await view(id)).analyzed[0].row.issueDate, null)
    await must(cancelBatch(db, A, id))
  })
  it("m5 : chantier d'un autre client envoyé par un appel forgé ⇒ validation refusée ; chantier du client ⇒ accepté", async () => {
    await db.$executeRawUnsafe(`INSERT INTO worksites(id,"companyId","clientId","createdById",name,"updatedAt") VALUES ('rfW1','rfA','rfCl','rfAdmA','Chantier du client',now()),('rfW2','rfA','rfParis','rfAdmA','Chantier d''un autre client',now())`)
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "w.zip", data: zipOf(1, 540) }, { extract: async () => ocr("W5-1") }))
    let v = await view(id)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, clientId: "rfCl", worksiteId: "rfW2" }]))
    v = await view(id)
    assert.deepEqual([v.analyzed[0].outcome, v.analyzed[0].anomalies.filter((a) => a.blocking).map((a) => a.code)], ["BLOCKED", ["WORKSITE_OTHER_CLIENT"]])
    assert.equal((await commitBatch(db, A, id, v.version)).ok, false)
    await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, worksiteId: "rfW1" }]))
    v = await view(id)
    await must(commitBatch(db, A, id, v.version))
    assert.equal((await db.importedInvoice.findFirstOrThrow({ where: { companyId: "rfA", number: "W5-1" } })).worksiteId, "rfW1")
  })
  it("m6 et m7 : deux lots ajoutent en même temps le PDF manquant d'une même pièce ⇒ un seul passe, l'autre est annulé avec le bon message", async () => {
    await db.importedInvoice.updateMany({ where: { companyId: "rfA", number: "W5-1" }, data: { fileId: null } })
    const prepare = async (n: number) => {
      const id = await newBatch()
      await must(addFileToBatch(db, A, id, { name: `pdf-${n}.zip`, data: zipOf(1, 550 + n) }, { extract: async () => ocr("W5-1") }))
      const v = await view(id)
      await must(updateBatchRows(db, A, id, v.version, [{ id: v.analyzed[0].row.id, clientId: "rfCl", worksiteId: "rfW1" }]))
      const ready = await view(id)
      assert.equal(ready.analyzed[0].outcome, "ATTACH")
      return { id, version: ready.version }
    }
    const lots = [await prepare(1), await prepare(2)]
    const results = await Promise.all(lots.map((l) => commitBatch(db, A, l.id, l.version)))
    assert.equal(results.filter((r) => r.ok).length, 1, "un seul ajout de PDF est enregistré")
    const loser = results.find((r) => !r.ok)
    assert.ok(loser && !loser.ok && [IMPORT_ERRORS.concurrent, IMPORT_ERRORS.nothing].includes(loser.error as never), loser && !loser.ok ? loser.error : "")
    const logs = await db.historyLog.count({ where: { companyId: "rfA", entityType: "InvoiceImportBatch", entityId: { in: lots.map((l) => l.id) } } })
    assert.equal(logs, 1, "le journal n'annonce qu'un seul import")
    for (const [i, l] of lots.entries()) if (!results[i].ok) await must(cancelBatch(db, A, l.id))
  })
  it("m8 : rang de page démesuré, infini ou invalide ⇒ liste servie sans erreur", async () => {
    for (const page of [Infinity, -Infinity, NaN, 1e308, -5, 0, 2.7]) {
      const r = await listImportedInvoices(db, "rfA", { page })
      assert.ok(Number.isSafeInteger(r.page) && r.page >= 1 && r.page <= MAX_LIST_PAGE, String(page))
    }
    assert.equal((await listImportedInvoices(db, "rfA", { page: 1e9 })).page, MAX_LIST_PAGE)
    assert.ok((await listImportedInvoices(db, "rfA", { page: 1 })).rows.length > 0)
  })
})

describe("seconde relecture — service", () => {
  const later = () => new Date(Date.now() + 2 * 60 * 60 * 1000)
  const body = (number: string, lines: string[]) => textPdf([`Facture no ${number}`, "Date : 02/03/2026", ...lines, "Total HT 10,00", "Total TVA 2,00", "Total TTC 12,00"])
  it("client : libellés reconnus avec leurs accents (fonction pure, le PDF d'essai ne porte pas les accents)", () => {
    const clients = [{ name: "Paris Events" }], own = { name: "GALYA TEST", siret: null }
    for (const text of ["Facturé à Paris Events", "Facturée à : Paris Events", "Adressé à Paris Events", "Livré à Paris Events", "Client : Paris Events", "Destinataire\nParis Events", "FACTURÉ À\nParis Events\n12 rue Fictive"]) {
      assert.deepEqual(clientHintFromText(text, clients, own), { name: "Paris Events", labelled: true }, text)
    }
    for (const text of ["Montage au parc Paris Events", "Conditions générales du client\n\nSalon Paris Events", "Notre clientèle apprécie Paris Events"]) {
      assert.deepEqual(clientHintFromText(text, clients, own), { name: "Paris Events", labelled: false }, text)
    }
    assert.equal(clientHintFromText("Aucun nom connu", clients, own), null)
    // Un client dont le nom contient le mot « client » ne se désigne pas lui-même comme destinataire.
    const named = [{ name: "Client Test" }]
    assert.deepEqual(clientHintFromText("Montage sur le site Client Test", named, own), { name: "Client Test", labelled: false })
    assert.deepEqual(clientHintFromText("Client : Client Test", named, own), { name: "Client Test", labelled: true })
    assert.deepEqual(clientHintFromText("Destinataire\nClient Test", named, own), { name: "Client Test", labelled: true })
  })
  it("client : « Facture a », « Adressee a » et libellé sur la ligne du dessus sont reconnus ; un simple lieu reste à confirmer", async () => {
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "h1.pdf", data: body("H-1", ["Facture a Paris Events"]) }))
    await must(addFileToBatch(db, A, id, { name: "h2.pdf", data: body("H-2", ["Adressee a : Paris Events"]) }))
    await must(addFileToBatch(db, A, id, { name: "h3.pdf", data: body("H-3", ["Destinataire", "Paris Events"]) }))
    await must(addFileToBatch(db, A, id, { name: "h4.pdf", data: body("H-4", ["Montage au parc Paris Events le matin"]) }))
    const v = await view(id)
    const by = (n: string) => v.analyzed.find((a) => a.row.number === n)!
    assert.deepEqual(["H-1", "H-2", "H-3"].map((n) => [by(n).outcome, by(n).resolvedClientId]), Array(3).fill(["IMPORT", "rfParis"]))
    assert.deepEqual([by("H-4").outcome, by("H-4").row.clientGuessed], ["BLOCKED", true])
    await must(cancelBatch(db, A, id))
  })
  it("scan nommé « avoir » : la note de l'OCR (émetteur non identifié) est conservée à côté de la proposition d'avoir", async () => {
    setOcrProviderForTests({ name: "fictif", extract: async () => ({ supplier: null, siret: null, invoiceNumber: "AVS-2", date: "2026-03-01", totalHTCents: BigInt(1000), vatCents: BigInt(200), totalTTCCents: BigInt(1200), vatRateBp: 2000, category: null, confidence: {}, amountsAdjusted: false, rawText: "" }) })
    const id = await newBatch()
    await must(addFileToBatch(db, A, id, { name: "Avoir_AVS-2.pdf", data: scan(600) }))
    setOcrProviderForTests(null)
    const note = (await view(id)).analyzed[0].row.extractionNote ?? ""
    assert.match(note, /Émetteur non identifié/)
    assert.match(note, /proposé comme avoir/)
    await must(cancelBatch(db, A, id))
  })
  it("pièce orpheline ancienne réutilisée par un dépôt : une purge concurrente ne la supprime pas avant l'enregistrement du lot", async () => {
    const data = scan(610)
    // Pièce orpheline « ancienne » : déposée, puis lot annulé sans purge immédiate possible (délai de grâce).
    const first = await newBatch()
    await must(addFileToBatch(db, A, first, { name: "ancienne.pdf", data }, { extract: async () => ocr("P5-1") }))
    await db.invoiceImportBatch.updateMany({ where: { id: first }, data: { status: "CANCELLED" } })
    await db.$executeRawUnsafe(`UPDATE imported_document_files SET "createdAt" = now() - interval '3 hours' WHERE "companyId" = 'rfA' AND "originalName" = 'ancienne.pdf'`)
    // Le dépôt réutilise la pièce (même empreinte) ; la purge passe PENDANT la lecture, avant l'enregistrement du lot.
    await db.$executeRawUnsafe(`UPDATE imported_document_files SET "createdAt" = now() - interval '3 hours' WHERE "companyId" = 'rfA' AND "originalName" = 'ancienne.pdf'`)
    const lot = (await db.invoiceImportBatch.create({ data: { companyId: "rfA", sourceSystem: "PDF", rows: { rows: [], table: null }, createdById: "rfAdmA" }, select: { id: true } })).id
    let purged = -1
    await must(addFileToBatch(db, A, lot, { name: "ancienne.pdf", data }, { extract: async () => { purged = await purgeOrphanFiles(db, A); return ocr("P5-1") } }))
    assert.equal(purged, 0, "la pièce réutilisée est de nouveau dans son délai de grâce")
    const v = await view(lot)
    assert.ok(v.analyzed[0].row.fileId && (await getImportedFile(db, "rfA", { batchId: lot, fileId: v.analyzed[0].row.fileId })), "la pièce du lot est toujours lisible")
    await must(cancelBatch(db, A, lot))
  })
  it("purge : beaucoup de pièces protégées par un lot en aperçu ne masquent pas les vraies orphelines", async () => {
    await purgeOrphanFiles(db, A, later()) // restes des scénarios précédents
    const id = await newBatch()
    let i = 0
    await must(addFileToBatch(db, A, id, { name: "protege.zip", data: zipOf(6, 620) }, { extract: async () => ocr(`Q-${++i}`) }))
    await db.$executeRawUnsafe(`UPDATE imported_document_files SET "createdAt" = now() - interval '5 hours' WHERE "companyId" = 'rfA'`)
    await db.importedDocumentFile.create({ data: { companyId: "rfA", sha256: "orphelin-recent-mais-hors-delai", mime: "application/pdf", size: 4, data: Buffer.from("%PDF"), originalName: "orphelin.pdf", createdAt: new Date(Date.now() - 90 * 60 * 1000) } })
    const before = await files()
    assert.equal(await purgeOrphanFiles(db, A), 1, "seule l'orpheline est supprimée, bien que plus récente que les 6 pièces protégées")
    assert.equal(await files(), before - 1)
    assert.equal((await view(id)).analyzed.filter((a) => a.row.fileId).length, 6)
    await must(cancelBatch(db, A, id))
  })
  it("lot plein (2 000 lignes) : un PDF qui se rattache à une ligne du tableau est accepté, un PDF sans ligne est refusé sans être stocké", async () => {
    const csv = ["Numéro;Client;Date;Total HT;Total TVA;Total TTC", ...Array.from({ length: 2000 }, (_, k) => `K-${String(k + 1).padStart(4, "0")};Client Fictif;05/03/2026;10,00;2,00;12,00`)].join("\n")
    const id = (await createBatch(db, A, { sourceSystem: "OTHER", sourceLabel: "Lot plein" })).id
    await must(addFileToBatch(db, A, id, { name: "plein.csv", data: Buffer.from(csv) }))
    const before = await files()
    let calls = 0
    const r = await must(addFileToBatch(db, A, id, { name: "pieces.zip", data: buildZip([{ name: "K-0007.pdf", data: scan(630) }, { name: "sans-ligne.pdf", data: scan(631) }]) }, { extract: async () => { calls++; return ocr("ZZ-1") } }))
    assert.deepEqual([r.attached, r.added, r.remaining, calls, (await files()) - before], [1, 0, 1, 0, 1])
    assert.match(r.warnings.join(" "), /Trop de lignes/)
    await must(cancelBatch(db, A, id))
  })
})
