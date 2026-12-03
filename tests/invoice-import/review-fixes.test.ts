// Correctifs de la revue du 24/11/2026 (SPEC-INVOICE-IMPORT-001 §11) — tests unitaires, sans base.
// M1 : un PDF déjà rattaché à une pièce importée ne crée jamais une autre pièce. M2 : lecture du texte d'un PDF.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { analyzeBatch, rowContentHash, summarize, type AnalysisState, type ExistingImported } from "@/lib/invoice-import/analyze"
import { numberKey } from "@/lib/invoice-import/normalize"
import { parseInvoiceText } from "@/lib/invoice-import/pdf-extract"
import { isBulkClientCandidate } from "@/lib/invoice-import/format"
import type { PreviewRow } from "@/lib/invoice-import/types"

let n = 0
const row = (p: Partial<PreviewRow>): PreviewRow => ({
  id: `r${++n}`, origin: { type: "pdf", file: "piece.pdf" }, kind: "INVOICE", number: "000017", clientName: "Client Fictif", clientId: null, createClient: false, worksiteId: null,
  issueDate: "2026-01-10", dueDate: null, htCents: "10000", vatCents: "2000", ttcCents: "12000", sourceStatus: null, status: "UNKNOWN", sourceReference: null, creditedNumber: null,
  fileId: "file1", fileName: "piece.pdf", expectedFileName: null, decision: null, excluded: false, extractionNote: null, ...p,
})
const existing = (r: PreviewRow, p: Partial<ExistingImported> = {}): ExistingImported => ({
  id: "imp1", kind: r.kind as "INVOICE" | "CREDIT_NOTE", number: r.number, numberKey: numberKey(r.number), contentHash: rowContentHash(r, "c1"), fileId: r.fileId, clientId: "c1", clientName: "Client Fictif",
  issueDate: r.issueDate as string, dueDate: null, htCents: r.htCents as string, vatCents: r.vatCents as string, ttcCents: r.ttcCents as string, status: r.status, creditedNumber: null, ...p,
})
const state = (imported: ExistingImported[]): AnalysisState => ({ clients: [{ id: "c1", name: "Client Fictif" }], imported, native: [], worksiteIds: new Set() })
const blocking = (rows: PreviewRow[], imported: ExistingImported[]) => analyzeBatch(rows, state(imported))[0]

describe("M1 — même PDF redéposé après correction au premier import", () => {
  const stored = existing(row({ number: "000017" }))
  it("numéro corrigé puis PDF relu avec l'ancien numéro : bloqué, jamais « À importer »", () => {
    const a = blocking([row({ number: "000O17" })], [stored])
    assert.deepEqual([a.outcome, a.anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", ["FILE_ALREADY_IMPORTED"]])
    assert.deepEqual(a.conflict, { existingId: "imp1", differences: [{ field: "Numéro", existing: "000017", incoming: "000O17" }] })
    assert.equal(summarize([a]).toImport, 0)
  })
  it("nature corrigée (facture → avoir) puis PDF relu comme facture : bloqué, différence de type affichée", () => {
    const a = blocking([row({ number: "AV-2" })], [existing(row({ kind: "CREDIT_NOTE", number: "AV-2" }))])
    assert.equal(a.outcome, "BLOCKED")
    assert.deepEqual(a.conflict?.differences, [{ field: "Type de pièce", existing: "Avoir", incoming: "Facture" }])
  })
  it("« Conserver l'existant » : ligne ignorée ; exclusion : ignorée ; rien n'est importé dans les deux cas", () => {
    assert.equal(blocking([row({ number: "000O17", decision: "KEEP" })], [stored]).outcome, "SKIP")
    assert.equal(blocking([row({ number: "000O17", excluded: true })], [stored]).outcome, "SKIP")
  })
  it("le PDF prime : même si le numéro relu désigne une AUTRE pièce importée, c'est la pièce du fichier qui est signalée", () => {
    const other = existing(row({ number: "000099", fileId: "file9" }), { id: "imp9" })
    const a = blocking([row({ number: "000099" })], [stored, other])
    assert.deepEqual([a.outcome, a.conflict?.existingId, a.anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", "imp1", ["FILE_ALREADY_IMPORTED"]])
  })
  it("non-régression : même PDF, même identité ⇒ « déjà importée » ; PDF neuf ⇒ importable ; PDF manquant ajouté", () => {
    assert.deepEqual([blocking([row({})], [stored]).outcome, blocking([row({})], [stored]).anomalies.map((x) => x.code)], ["SKIP", ["ALREADY_IMPORTED"]])
    assert.equal(blocking([row({ number: "000018", fileId: "file2" })], [stored]).outcome, "IMPORT")
    assert.equal(blocking([row({})], [existing(row({}), { fileId: null })]).outcome, "ATTACH")
  })
  it("même numéro déjà importé sous l'autre nature, sans PDF commun : alerte non bloquante", () => {
    const a = blocking([row({ kind: "CREDIT_NOTE", number: "000017", fileId: "file2" })], [stored])
    assert.deepEqual([a.outcome, a.anomalies.map((x) => [x.code, x.blocking])], ["IMPORT", [["NUMBER_USED_BY_OTHER_KIND", false]]])
  })
})

describe("plusieurs pièces légitimes dans un même PDF", () => {
  const first = existing(row({ number: "F-1" }))
  const second = (p: Partial<PreviewRow> = {}) => row({ number: "F-2", ...p })
  it("par défaut bloqué (c'est aussi le scénario M1), avec l'issue « Autre pièce du même PDF » proposée", () => {
    const a = blocking([second()], [first])
    assert.deepEqual([a.outcome, a.canImportAsDistinct, a.anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", true, ["FILE_ALREADY_IMPORTED"]])
    assert.match(a.anomalies[0].message, /Autre pièce du même PDF/)
  })
  it("confirmation explicite : la seconde pièce est importable sur le même fichier, la première n'est pas touchée", () => {
    const a = blocking([second({ decision: "DISTINCT" })], [first])
    assert.deepEqual([a.outcome, a.anomalies.map((x) => [x.code, x.blocking])], ["IMPORT", [["FILE_ALREADY_IMPORTED", false]]])
    assert.ok(a.conflict?.differences.length, "le détail reste affiché pour pouvoir revenir sur la décision")
  })
  it("troisième pièce : comparée à TOUTES les pièces du fichier ; une pièce déjà importée depuis ce PDF est reconnue", () => {
    const both = [first, existing(row({ number: "F-2" }), { id: "imp2" })]
    assert.equal(blocking([row({ number: "F-3", decision: "DISTINCT" })], both).outcome, "IMPORT")
    assert.deepEqual([blocking([second()], both).outcome, blocking([second()], both).anomalies.map((x) => x.code)], ["SKIP", ["ALREADY_IMPORTED"]])
    assert.match(blocking([row({ number: "F-3" })], both).anomalies[0].message, /F-1, F-2/)
  })
  it("garde-fous : « DISTINCT » refusé si seul le type diffère (même numéro), et n'efface jamais un conflit de numéro", () => {
    const avoir = existing(row({ kind: "CREDIT_NOTE", number: "AV-2" }))
    const sameNumber = blocking([row({ number: "AV-2", decision: "DISTINCT" })], [avoir])
    assert.deepEqual([sameNumber.outcome, sameNumber.canImportAsDistinct ?? false], ["BLOCKED", false])
    // Le numéro de la ligne est celui d'une AUTRE pièce importée, au contenu différent : le conflit reste bloquant.
    const other = existing(row({ number: "F-9", fileId: "file9", ttcCents: "99900", htCents: "97900" }), { id: "imp9" })
    const a = blocking([row({ number: "F-9", decision: "DISTINCT" })], [first, other])
    assert.deepEqual([a.outcome, a.anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", ["CONFLICT"]])
    assert.equal(blocking([second({ decision: "DISTINCT", issueDate: null })], [first]).outcome, "BLOCKED") // les autres contrôles restent entiers
  })
  it("« DISTINCT » sans objet (PDF neuf, ou conflit ordinaire) : aucun effet", () => {
    assert.equal(blocking([row({ number: "F-7", fileId: "neuf", decision: "DISTINCT" })], [first]).outcome, "IMPORT")
    const changed = row({ number: "F-1", ttcCents: "13000", htCents: "11000", fileId: "neuf", decision: "DISTINCT" })
    assert.deepEqual([blocking([changed], [first]).outcome, blocking([changed], [first]).anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", ["CONFLICT"]])
  })
})

describe("M2 — lecture du texte d'un PDF", () => {
  const read = (t: string) => { const p = parseInvoiceText(t); return { kind: p.kind, number: p.number, date: p.issueDate, due: p.dueDate, ht: p.htCents, vat: p.vatCents, ttc: p.ttcCents, warnings: p.warnings } }
  it("un taux à deux décimales n'est plus lu comme le montant de TVA ; « Montant total » est le TTC", () => {
    const r = read("Facture n° F-1\nDate de facture : 03/02/2026\nTotal HT 1 000,00\nTVA 20,00 % 200,00\nMontant total 1 200,00")
    assert.deepEqual([r.ht, r.vat, r.ttc, r.warnings], [BigInt(100000), BigInt(20000), BigInt(120000), []])
  })
  it("taux courants : « TVA 20 % », « TVA (20%) », « TVA 5,5 % », TVA nulle", () => {
    for (const [line, vat] of [["TVA 20 % 20,00", 2000], ["TVA (20%) 20,00", 2000], ["TVA 5,5 % 5,50", 550], ["TVA 10,00% 10,00", 1000], ["Total TVA 0,00", 0]] as const) {
      assert.equal(read(`Facture n° F-9\nDate : 03/02/2026\nTotal HT 100,00\n${line}`).vat, BigInt(vat), line)
    }
    assert.equal(read("Facture n° F-9\nDate : 03/02/2026\nTotal HT 100,00\nTVA 20,00 %").vat, null) // un taux seul n'est pas un montant
  })
  it("TTC non lu : toujours complété (HT + TVA), mais signalé pour vérification", () => {
    const r = read("Facture n° F-1b\nDate : 03/02/2026\nTotal HT 1 000,00\nTVA 20,00 % 200,00")
    assert.equal(r.ttc, BigInt(120000))
    assert.match(r.warnings.join(" "), /TTC non lu/)
    assert.deepEqual(read("Facture n° F-1c\nDate : 03/02/2026\nTotal HT 100,00\nTotal TVA 20,00\nTotal TTC 120,00").warnings, [])
  })
  it("une facture qui déduit un avoir reste une facture, avec une alerte ; un avoir reste un avoir", () => {
    const f = read("Facture n° F-2\nDate de facture : 03/02/2026\nAvoir n° AV-2 déduit\nTotal HT 100,00\nTotal TVA 20,00\nTotal TTC 120,00")
    assert.deepEqual([f.kind, f.number], ["INVOICE", "F-2"])
    assert.match(f.warnings.join(" "), /mentionnant un avoir/)
    const a = parseInvoiceText("Avoir n° AV-2025-003\nAvoir sur la facture n° FA-2025-014\nDate : 10/02/2025\nTotal HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00")
    assert.deepEqual([a.kind, a.number, a.creditedNumber, a.warnings], ["CREDIT_NOTE", "AV-2025-003", "FA-2025-014", []])
    assert.equal(parseInvoiceText("FACTURE D'AVOIR\nFacture n° FA-7\nAvoir n° AV-7\nDate : 10/02/2025\nTotal TTC 12,00").kind, "CREDIT_NOTE")
    assert.equal(parseInvoiceText("Avoir\nNuméro : AV-8\nDate : 10/02/2025\nTotal TTC 12,00").kind, "CREDIT_NOTE")
  })
  it("la date d'émission n'est plus une date de livraison, d'échéance ou de commande", () => {
    assert.equal(read("Facture n° F-3\nDate de livraison : 01/01/2026\nDate de facture : 03/02/2026\nTotal TTC 120,00").date, "2026-02-03")
    const r = read("Facture n° F-4\nDate de commande : 15/12/2025\nDate de livraison : 01/01/2026\nDate : 03/02/2026\nDate d'échéance : 05/03/2026\nTotal TTC 120,00")
    assert.deepEqual([r.date, r.due], ["2026-02-03", "2026-03-05"])
    assert.equal(read("Facture n° F-5\nDate d'échéance : 05/03/2026\nTotal TTC 120,00").date, null) // rien d'inventé
    assert.equal(read("Facture n° F-6\nDate : 03/02/2026\nTotal TTC 120,00").date, "2026-02-03")
  })
})

describe("constats mineurs — analyse", () => {
  const st = (p: Partial<AnalysisState> = {}): AnalysisState => ({ ...state([]), ...p })
  it("m2 : client repéré dans le texte libre ⇒ à confirmer ; confirmé, saisi à la main ou libellé ⇒ retenu", () => {
    const guessed = analyzeBatch([row({ fileId: "f2", clientGuessed: true })], st())[0]
    assert.deepEqual([guessed.outcome, guessed.resolvedClientId, guessed.anomalies.filter((x) => x.blocking).map((x) => x.code), guessed.clientCandidates.map((c) => c.id)], ["BLOCKED", null, ["CLIENT_TO_CONFIRM"], ["c1"]])
    assert.match(guessed.anomalies.find((x) => x.blocking)?.message ?? "", /repéré dans le texte du PDF/)
    assert.equal(analyzeBatch([row({ fileId: "f2", clientGuessed: true, clientId: "c1" })], st())[0].outcome, "IMPORT")
    assert.equal(analyzeBatch([row({ fileId: "f2" })], st())[0].outcome, "IMPORT")
  })
  it("m5 : chantier d'un autre client ⇒ bloquant ; chantier du client, ou contrôle indisponible ⇒ accepté", () => {
    const worksites = { worksiteIds: new Set(["w1", "w2"]), worksiteClient: new Map([["w1", "c1"], ["w2", "autre-client"]]) }
    assert.equal(analyzeBatch([row({ fileId: "f2", worksiteId: "w1" })], st(worksites))[0].outcome, "IMPORT")
    const other = analyzeBatch([row({ fileId: "f2", worksiteId: "w2" })], st(worksites))[0]
    assert.deepEqual([other.outcome, other.anomalies.filter((x) => x.blocking).map((x) => x.code)], ["BLOCKED", ["WORKSITE_OTHER_CLIENT"]])
    // Client à créer : aucun chantier existant ne peut être le sien.
    assert.equal(analyzeBatch([row({ fileId: "f2", clientName: "Nouveau", createClient: true, worksiteId: "w1" })], st(worksites))[0].outcome, "BLOCKED")
    assert.equal(analyzeBatch([row({ fileId: "f2", worksiteId: "w2" })], st({ worksiteIds: new Set(["w2"]) }))[0].outcome, "IMPORT")
  })
})

describe("seconde relecture — lecture du texte d'un PDF", () => {
  const read = (t: string) => { const p = parseInvoiceText(t); return { kind: p.kind, number: p.number, date: p.issueDate, ht: p.htCents, vat: p.vatCents, ttc: p.ttcCents, warnings: p.warnings } }
  it("« Montant total » n'est le TTC qu'à défaut de libellé explicite, et jamais s'il qualifie autre chose", () => {
    const remise = read("Facture n° F-1\nDate : 03/02/2026\nRemise 10 %\nMontant total net HT : 1 000,00\nTVA 20 % : 200,00\nTotal TTC : 1 200,00")
    assert.deepEqual([remise.vat, remise.ttc], [BigInt(20000), BigInt(120000)])
    for (const line of ["Montant total de la TVA : 200,00", "Montant total de la remise : 100,00", "Montant total HT : 1 000,00", "Montant total des acomptes : 300,00"]) {
      assert.equal(read(`Facture n° F-2\nDate : 03/02/2026\n${line}\nTotal TTC : 1 200,00`).ttc, BigInt(120000), line)
      assert.notEqual(read(`Facture n° F-2\nDate : 03/02/2026\n${line}`).ttc, line.endsWith("200,00") ? BigInt(20000) : BigInt(-1), line)
    }
    assert.equal(read("Facture n° F-3\nDate : 03/02/2026\nMontant total de la remise : 100,00").ttc, null, "aucun TTC inventé à partir d'une remise")
    assert.equal(read("Facture n° F-4\nDate : 03/02/2026\nTotal HT 1 000,00\nTVA 20 % 200,00\nMontant total 1 200,00").ttc, BigInt(120000))
    assert.equal(read("Facture n° F-5\nDate : 03/02/2026\nMontant total 1 300,00\nNet à payer 1 200,00").ttc, BigInt(120000), "le libellé explicite l'emporte")
  })
  it("« avoir noté », « facture non réglée » ne sont pas des numéros de pièce", () => {
    const a = read("Numéro de facture : F-2026-002\nDate : 03/02/2026\nLe client reconnaît avoir noté les conditions\nTotal TTC 120,00")
    assert.deepEqual([a.kind, a.number, a.warnings], ["INVOICE", "F-2026-002", []])
    const b = read("Avoir no AV-9\nDate : 03/02/2026\nSuite à la facture non réglée\nTotal TTC 120,00")
    assert.deepEqual([b.kind, b.number], ["CREDIT_NOTE", "AV-9"])
  })
  it("un titre « AVOIR N° … » seul sur sa ligne fait foi, même précédé de « Facture n° … »", () => {
    assert.equal(read("Réf. Facture n° F-12\nAVOIR N° AV-3\nDate : 03/02/2026\nTotal TTC 120,00").kind, "CREDIT_NOTE")
    assert.equal(read("Facture n° F-12\nAVOIR\nNuméro : AV-3\nDate : 03/02/2026\nTotal TTC 120,00").kind, "CREDIT_NOTE")
    assert.equal(read("Facture n° F-2\nAvoir n° AV-2 déduit\nDate : 03/02/2026\nTotal TTC 120,00").kind, "INVOICE", "une ligne « avoir … déduit » n'est pas un titre")
  })
  it("date d'émission : intervention, exécution, réalisation, événement sont écartées", () => {
    for (const label of ["Date de l'intervention", "Date d'exécution", "Date de réalisation", "Date de l’événement", "Date de livraison"]) {
      assert.equal(read(`Facture n° F-6\n${label} : 15/03/2026\nDate : 01/04/2026\nTotal TTC 120,00`).date, "2026-04-01", label)
    }
  })
})

describe("seconde relecture — confirmation en masse des clients", () => {
  const draft = { excluded: false, kind: "INVOICE" as const, clientId: null, createClient: false, clientName: "Paris Events" }
  it("une ligne dont le client est une supposition tirée du texte n'est jamais confirmée en masse", () => {
    assert.equal(isBulkClientCandidate({ clientGuessed: true }, draft), false)
    assert.equal(isBulkClientCandidate({}, draft), true)
  })
  it("non-régression du bouton : exclue, fournisseur, client déjà choisi, client à créer ou nom vide ⇒ hors liste", () => {
    for (const d of [{ ...draft, excluded: true }, { ...draft, kind: "SUPPLIER" as const }, { ...draft, clientId: "c1" }, { ...draft, createClient: true }, { ...draft, clientName: "  " }]) assert.equal(isBulkClientCandidate({}, d), false)
  })
  it("« DISTINCT » sur une ligne identique à une pièce déjà importée : le message ne dit pas « import confirmé »", () => {
    const first = existing(row({ number: "F-1" }))
    const twin = existing(row({ number: "F-2", fileId: "autre" }), { id: "imp2" })
    const a = blocking([row({ number: "F-2", decision: "DISTINCT" })], [first, twin])
    assert.equal(a.outcome, "SKIP")
    assert.ok(!a.anomalies.some((x) => /import confirmé/.test(x.message)))
  })
})

// SPEC-INVOICE-IMPORT-001 §12 — entrée de menu du dépôt délégué : affichage seulement, résolu côté serveur.
describe("§12 — menu « Dépôt factures clients »", () => {
  it("absente par défaut ; ajoutée une seule fois avant le profil, rangée en Finance, pour un employé habilité", async () => {
    const { getNavItems, withInvoiceDepositNavItem } = await import("@/lib/navigation/nav-config")
    const { groupNavItems } = await import("@/lib/navigation/nav-categories")
    const base = getNavItems("EMPLOYEE")
    assert.deepEqual(withInvoiceDepositNavItem(base, false).map((i) => i.href), base.map((i) => i.href))
    assert.deepEqual(withInvoiceDepositNavItem(base, "true" as unknown as boolean).map((i) => i.href), base.map((i) => i.href))
    const once = withInvoiceDepositNavItem(base, true)
    const twice = withInvoiceDepositNavItem(once, true)
    assert.equal(twice.filter((i) => i.href === "/depot-factures-clients").length, 1)
    assert.equal(once.length, base.length + 1)
    const finance = groupNavItems(once).categories.find((c) => c.id === "finance")
    assert.deepEqual(finance?.items.map((i) => i.href), ["/depot-factures-clients"])
  })
  it("Sidebar et MobileNav : même composition, visibilité transmise par le serveur, aucun drapeau lu côté client", async () => {
    const { readFileSync } = await import("node:fs")
    for (const f of ["src/components/layout/Sidebar.tsx", "src/components/layout/MobileNav.tsx"]) {
      const src = readFileSync(f, "utf8")
      assert.ok(src.includes("withBudgetNavItem(withInvoiceDepositNavItem(withMarketingShopNavItems(") && src.includes("user.marketingShopNavVisible === true), user.invoiceDepositNavVisible === true), user.budgetNavVisible === true)"), f)
      assert.equal((src.match(/withInvoiceDepositNavItem\(/g) ?? []).length, 1, `${f} : helper appliqué une seule fois`)
      assert.doesNotMatch(src, /INVOICE_IMPORT_DEPOSIT_EMPLOYEE_IDS|deposit-access/, f)
    }
    assert.match(readFileSync("src/app/(dashboard)/layout.tsx", "utf8"), /const invoiceDepositNavVisible = !!\(await resolveInvoiceDepositAccess\(\)\)/)
  })
})
