/**
 * Planificator Pilote, lot S2 : file de contrôle sur un jeu FICTIF (deux sociétés). Seuils (3 jours banque, 7 jours
 * brouillon, 60 jours d'impayé, échéance dépassée), retrait des éléments « vérifiés » dans le même état, retour d'un élément
 * dont l'état change, tri, filtres et saisie bornée. Menu réservé au super-administrateur.
 * Exécution : `node --import tsx --test tests/pilot-mission/review-queue-core.test.ts`.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildReviewQueue, checkKey, filterQueue, parseCheckInput, parseReviewFilter, type ReviewFacts } from "@/lib/pilot-mission/review-queue.core"

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
const NOW = new Date("2026-12-23T10:00:00Z")
const C = (n: number) => BigInt(n)

const facts = (): ReviewFacts => ({
  companies: new Map([["g", "GALYA EVENTS"], ["b", "Société B"]]),
  supplierInvoices: [{ id: "s1", companyId: "g", supplierName: "Loxam", number: "F-12", totalTTCCents: C(48000), createdAt: new Date("2026-12-20T08:00:00Z") }],
  bankTransactions: [
    { id: "t1", companyId: "g", date: day("2026-12-10"), label: "VIR SEPA", amountCents: C(-124000) },
    { id: "t2", companyId: "g", date: day("2026-12-21"), label: "CB", amountCents: C(-1000) }, // 2 jours : pas encore
    { id: "t3", companyId: "g", date: day("2026-12-20"), label: "CB", amountCents: C(-2000) }, // 3 jours : en file
  ],
  drafts: [
    { id: "d1", companyId: "g", number: "BROUILLON-1", clientName: "Client A", createdAt: new Date("2026-12-15T08:00:00Z") }, // 8 jours
    { id: "d2", companyId: "g", number: "BROUILLON-2", clientName: "Client A", createdAt: new Date("2026-12-17T08:00:00Z") }, // 6 jours
  ],
  overdue: [
    { id: "o1", companyId: "b", number: "FAC-1", clientName: "Client Z", dueDate: day("2026-10-01"), totalTTCCents: C(300000) }, // 83 jours
    { id: "o2", companyId: "b", number: "FAC-2", clientName: "Client Z", dueDate: day("2026-11-01"), totalTTCCents: C(1000) }, // 52 jours
  ],
  deadlines: [
    { id: "e1", companyId: "b", label: "Titre de séjour", employeeName: "Jean Test", dueDate: day("2026-12-01") },
    { id: "e2", companyId: "b", label: "Visite médicale", employeeName: "Jean Test", dueDate: day("2026-12-23") }, // aujourd'hui : pas dépassée
  ],
})

describe("file de contrôle", () => {
  const q = buildReviewQueue(facts(), new Set(), NOW)
  it("seuils appliqués, tri du plus ancien au plus récent", () => {
    assert.deepEqual(q.map((i) => i.targetId), ["o1", "e1", "t1", "d1", "s1", "t3"])
    assert.deepEqual(q.map((i) => i.days), [83, 22, 13, 8, 3, 3])
  })
  it("libellés, société, lien et version", () => {
    const o = q.find((i) => i.targetId === "o1")!
    assert.equal(o.companyName, "Société B")
    assert.equal(o.href, "/factures/o1")
    assert.equal(o.version, "2026-10-01")
    assert.match(o.label, /FAC-1 .*Client Z.*3\s000,00/)
    const t = q.find((i) => i.targetId === "t1")!
    assert.match(t.label, /10\/12\/2026.*1\s240,00/)
    assert.equal(q.find((i) => i.targetId === "e1")!.label, "Jean Test : « Titre de séjour » dépassé depuis le 01/12/2026")
  })
  it("un élément vérifié dans le même état disparaît ; un nouvel état le fait revenir", () => {
    const checked = new Set([checkKey({ companyId: "b", kind: "EMPLOYEE_DEADLINE", targetId: "e1", version: "2026-12-01" }), checkKey({ companyId: "g", kind: "SUPPLIER_INVOICE", targetId: "s1", version: "PENDING" })])
    assert.deepEqual(buildReviewQueue(facts(), checked, NOW).map((i) => i.targetId), ["o1", "t1", "d1", "t3"])
    const f = facts()
    f.deadlines[0] = { ...f.deadlines[0], dueDate: day("2026-12-05") } // pièce renouvelée puis de nouveau dépassée
    assert.ok(buildReviewQueue(f, checked, NOW).some((i) => i.targetId === "e1"))
    // Vérifié dans une AUTRE société : sans effet.
    assert.ok(buildReviewQueue(facts(), new Set([checkKey({ companyId: "g", kind: "EMPLOYEE_DEADLINE", targetId: "e1", version: "2026-12-01" })]), NOW).some((i) => i.targetId === "e1"))
  })
  it("filtres par société et par type ; valeurs inconnues ignorées", () => {
    const companies = facts().companies
    const f = parseReviewFilter({ societe: "b", type: "INVOICE_OVERDUE" }, companies)
    assert.deepEqual(filterQueue(q, f).map((i) => i.targetId), ["o1"])
    assert.deepEqual(parseReviewFilter({ societe: "inconnue", type: "AUTRE" }, companies), { companyId: null, kind: null })
    assert.deepEqual(parseReviewFilter({ societe: ["g", "b"] }, companies), { companyId: null, kind: null })
  })
  it("saisie d'un « vérifié » : champs requis, bornés, type connu", () => {
    assert.deepEqual(parseCheckInput({ companyId: "g", kind: "BANK_TRANSACTION", targetId: "t1", version: "PENDING" }), { companyId: "g", kind: "BANK_TRANSACTION", targetId: "t1", version: "PENDING" })
    assert.equal(parseCheckInput({ companyId: "g", kind: "AUTRE", targetId: "t1", version: "PENDING" }), null)
    assert.equal(parseCheckInput({ companyId: "", kind: "BANK_TRANSACTION", targetId: "t1", version: "PENDING" }), null)
    assert.equal(parseCheckInput({ companyId: "g", kind: "BANK_TRANSACTION", targetId: "x".repeat(65), version: "PENDING" }), null)
    assert.equal(parseCheckInput({ companyId: 1, kind: "BANK_TRANSACTION", targetId: "t1", version: "PENDING" }), null)
  })
  it("file vide sans faits", () => {
    assert.deepEqual(buildReviewQueue({ companies: new Map(), supplierInvoices: [], bankTransactions: [], drafts: [], overdue: [], deadlines: [] }, new Set(), NOW), [])
  })
})

describe("menu « File de contrôle »", () => {
  it("super-administrateur seulement, dans « Administration » après « Administration », idempotent", async () => {
    const { getNavItems, withPilotReviewNavItem, PILOT_REVIEW_NAV_ITEM } = await import("@/lib/navigation/nav-config")
    const { groupNavItems, navCategoryOf } = await import("@/lib/navigation/nav-categories")
    const base = getNavItems("SUPER_ADMIN")
    assert.deepEqual(withPilotReviewNavItem(base, false).map((i) => i.href), base.map((i) => i.href))
    const full = withPilotReviewNavItem(base, true)
    assert.equal(full.length, base.length + 1)
    assert.equal(withPilotReviewNavItem(full, true).length, full.length)
    assert.equal(navCategoryOf(PILOT_REVIEW_NAV_ITEM.href), "administration")
    const admin = groupNavItems(full).categories.find((c) => c.id === "administration")?.items.map((i) => i.href) ?? []
    assert.equal(admin[admin.indexOf("/super-admin/entreprises") + 1], "/file-de-controle")
  })
})
