/**
 * Planificator Pilote, lot S1 : « Mission du mois » sur un jeu FICTIF. Chaque rubrique a ses cas exclus (hors mois, fuseau de
 * Paris, brouillon, avoir, facture payée, échéance future), et les totaux additionnent fait / en attente / en retard.
 * Exécution : `node --import tsx --test tests/pilot-mission/mission-core.test.ts`.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { computeMission, monthDays, monthKey, monthLabel, parseMonth, queryWindow, shiftMonth, type MissionFacts, type MissionItem, type MissionView } from "@/lib/pilot-mission/mission.core"

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
const at = (s: string) => new Date(s)
const NOW = at("2026-12-23T10:00:00Z")
const DEC = { year: 2026, month: 12 }
const C = (n: number) => BigInt(n)

const empty = (): MissionFacts => ({
  invoices: [], payments: [], settledCents: new Map(), invoiceMails: [], pdp: "UNAVAILABLE", supplierInvoices: [],
  bank: { hasImports: false, transactions: [] }, payroll: { enabled: false, status: null }, deadlines: [],
})
const inv = (id: string, o: Partial<MissionFacts["invoices"][number]> = {}): MissionFacts["invoices"][number] => ({
  id, kind: "INVOICE", status: "SENT", sentAt: at("2026-12-10T09:00:00Z"), dueDate: null, totalTTCCents: C(12000), reminders: [null, null, null], ...o,
})
const item = (v: MissionView, section: string, key: string): MissionItem => {
  const it = v.sections.find((s) => s.key === section)?.items.find((i) => i.key === key)
  assert.ok(it, `${section}/${key} absent`)
  return it
}

describe("mois demandé", () => {
  it("mois en cours à Paris par défaut, invalide ou futur", () => {
    assert.deepEqual(parseMonth(undefined, NOW), DEC)
    assert.deepEqual(parseMonth("2026-13", NOW), DEC)
    assert.deepEqual(parseMonth("2027-01", NOW), DEC)
    assert.deepEqual(parseMonth("n'importe", NOW), DEC)
    assert.deepEqual(parseMonth("2026-11", NOW), { year: 2026, month: 11 })
    // 31/12/2026 23 h 30 UTC = 1er janvier 2027 à Paris.
    assert.deepEqual(parseMonth(undefined, at("2026-12-31T23:30:00Z")), { year: 2027, month: 1 })
    assert.deepEqual(parseMonth("2023-11", NOW), DEC, "plus de 36 mois en arrière : refusé")
    assert.deepEqual(parseMonth("2023-12", NOW), { year: 2023, month: 12 })
  })
  it("libellés, décalage et bornes", () => {
    assert.equal(monthKey({ year: 2026, month: 3 }), "2026-03")
    assert.equal(monthLabel(DEC), "Décembre 2026")
    assert.deepEqual(shiftMonth({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 })
    assert.deepEqual(shiftMonth(DEC, 1), { year: 2027, month: 1 })
    assert.deepEqual(monthDays(DEC), { from: day("2026-12-01"), to: day("2027-01-01") })
    assert.deepEqual(queryWindow(DEC), { gte: day("2026-11-30"), lt: day("2027-01-02") })
  })
})

describe("factures clients et encaissements", () => {
  const f = empty()
  f.invoices = [
    inv("a"), inv("b", { kind: "DEPOSIT", totalTTCCents: C(3000) }),
    // 30/11 23 h 30 UTC = 1er décembre à Paris : dans le mois.
    inv("c", { sentAt: at("2026-11-30T23:30:00Z"), status: "PAID" }),
    // 31/12 23 h 30 UTC = 1er janvier à Paris : hors du mois.
    inv("d", { sentAt: at("2026-12-31T23:30:00Z") }),
    inv("e", { sentAt: at("2026-11-15T09:00:00Z") }),
    inv("credit", { kind: "CREDIT_NOTE", totalTTCCents: C(1000) }),
    inv("draft1", { status: "DRAFT", sentAt: null }), inv("draft2", { status: "DRAFT", sentAt: null }),
    // En retard : échue hier, reste 100 € (payé 20 €) ; échue, payée en totalité (PAID) exclue ; échéance aujourd'hui exclue.
    inv("late", { sentAt: at("2026-10-01T09:00:00Z"), dueDate: day("2026-12-22"), totalTTCCents: C(12000), reminders: [at("2026-12-05T08:00:00Z"), at("2026-11-20T08:00:00Z"), null] }),
    inv("paidLate", { sentAt: at("2026-10-01T09:00:00Z"), dueDate: day("2026-11-01"), status: "PAID" }),
    inv("dueToday", { sentAt: at("2026-10-01T09:00:00Z"), dueDate: day("2026-12-23") }),
    inv("creditLate", { kind: "CREDIT_NOTE", sentAt: at("2026-10-01T09:00:00Z"), dueDate: day("2026-11-01") }),
  ]
  f.settledCents = new Map([["late", C(2000)]])
  f.payments = [
    { invoiceId: "c", paidAt: day("2026-12-02"), amountCents: C(12000) },
    { invoiceId: "late", paidAt: day("2026-12-31"), amountCents: C(2000) },
    { invoiceId: "x", paidAt: day("2027-01-01"), amountCents: C(99999) },
    { invoiceId: "c", paidAt: day("2026-12-03"), amountCents: C(-500) },
  ]
  f.invoiceMails = [{ documentId: "a", createdAt: at("2026-12-10T09:00:00Z") }, { documentId: "a", createdAt: at("2026-12-11T09:00:00Z") }, { documentId: "e", createdAt: at("2026-11-15T09:00:00Z") }]
  const v = computeMission(f, DEC, NOW)

  it("émises dans le mois (heure de Paris), hors avoirs et brouillons ; montant TTC", () => {
    const it = item(v, "invoices", "issued")
    assert.equal(it.state, "DONE")
    assert.equal(it.count, 3)
    assert.equal(it.amountCents, C(27000))
    assert.equal(item(v, "invoices", "credits").count, 1)
    assert.equal(item(v, "invoices", "mailed").count, 1, "une facture envoyée deux fois compte une fois")
  })
  it("brouillons en attente", () => {
    const it = item(v, "invoices", "drafts")
    assert.deepEqual([it.state, it.count], ["PENDING", 2])
  })
  it("encaissements du mois (contre-passation déduite), relances du mois, échues non payées", () => {
    const paid = item(v, "collections", "paid")
    assert.deepEqual([paid.count, paid.amountCents], [2, C(13500)])
    assert.equal(item(v, "collections", "reminders").count, 1)
    const late = item(v, "collections", "overdue")
    assert.deepEqual([late.state, late.count, late.amountCents], ["LATE", 1, C(10000)])
  })
  it("Super PDP non configuré : aucune ligne ; non connecté : en attente", () => {
    assert.equal(v.sections[0].items.some((i) => i.key === "pdp"), false)
    const g = computeMission({ ...empty(), pdp: "NOT_CONNECTED" }, DEC, NOW)
    assert.deepEqual([item(g, "invoices", "pdp").state, item(g, "invoices", "pdp").count], ["PENDING", 1])
    assert.equal(item(computeMission({ ...empty(), pdp: "CONNECTED" }, DEC, NOW), "invoices", "pdp").state, "OK")
  })
})

describe("fournisseurs, banque, pré-paie, salariés", () => {
  const f = empty()
  f.supplierInvoices = [
    { status: "PENDING", createdAt: at("2026-12-05T10:00:00Z"), validatedAt: null, dueDate: null, paidAt: null },
    { status: "VALIDATED", createdAt: at("2026-11-20T10:00:00Z"), validatedAt: at("2026-12-01T10:00:00Z"), dueDate: day("2026-12-10"), paidAt: null },
    { status: "VALIDATED", createdAt: at("2026-12-02T10:00:00Z"), validatedAt: at("2026-12-02T11:00:00Z"), dueDate: day("2026-12-10"), paidAt: day("2026-12-09") },
    { status: "VALIDATED", createdAt: at("2026-12-02T10:00:00Z"), validatedAt: at("2026-12-02T11:00:00Z"), dueDate: day("2026-12-30"), paidAt: null },
  ]
  f.bank = { hasImports: true, transactions: [
    { status: "MATCHED", matchedAt: at("2026-12-04T10:00:00Z"), createdAt: at("2026-11-01T10:00:00Z") }, { status: "MATCHED", matchedAt: at("2026-11-04T10:00:00Z"), createdAt: at("2026-11-01T10:00:00Z") },
    { status: "PENDING", matchedAt: null, createdAt: at("2026-11-01T10:00:00Z") }, { status: "IGNORED", matchedAt: null, createdAt: at("2026-11-01T10:00:00Z") },
  ] }
  f.payroll = { enabled: true, status: "OPEN" }
  f.deadlines = [{ dueDate: day("2026-12-01") }, { dueDate: day("2026-12-23") }, { dueDate: day("2027-01-21") }, { dueDate: day("2027-01-22") }]
  const v = computeMission(f, DEC, NOW)

  it("factures fournisseurs : reçues, validées, à vérifier, à payer en retard", () => {
    assert.equal(item(v, "suppliers", "received").count, 3)
    assert.equal(item(v, "suppliers", "validated").count, 3)
    assert.deepEqual([item(v, "suppliers", "toCheck").state, item(v, "suppliers", "toCheck").count], ["PENDING", 1])
    assert.deepEqual([item(v, "suppliers", "toPayLate").state, item(v, "suppliers", "toPayLate").count], ["LATE", 1])
  })
  it("banque : rapprochées dans le mois, sans pièce ; rubrique absente sans relevé importé", () => {
    assert.equal(item(v, "bank", "matched").count, 1)
    assert.equal(item(v, "bank", "unmatched").count, 1)
    assert.equal(computeMission(empty(), DEC, NOW).sections.some((s) => s.key === "bank"), false)
  })
  it("pré-paie : en retard après le 25 si non clôturée, en attente avant, faite si clôturée, absente sans module", () => {
    assert.equal(item(v, "payroll", "payroll").state, "PENDING")
    assert.equal(item(computeMission(f, DEC, at("2026-12-26T10:00:00Z")), "payroll", "payroll").state, "LATE")
    assert.equal(item(computeMission(f, { year: 2026, month: 11 }, NOW), "payroll", "payroll").state, "LATE")
    assert.equal(item(computeMission({ ...f, payroll: { enabled: true, status: "CLOSED" } }, DEC, NOW), "payroll", "payroll").state, "DONE")
    assert.equal(computeMission({ ...f, payroll: { enabled: false, status: null } }, DEC, NOW).sections.at(-1)?.items.some((i) => i.key === "payroll"), false)
  })
  it("échéances des salariés : dépassées en retard, dans les 30 jours en attente", () => {
    assert.deepEqual([item(v, "payroll", "expired").state, item(v, "payroll", "expired").count], ["LATE", 1])
    assert.deepEqual([item(v, "payroll", "expiring").state, item(v, "payroll", "expiring").count], ["PENDING", 2])
  })
  it("totaux = somme des lignes par état", () => {
    assert.deepEqual(v.totals, { done: 3 + 3 + 1, pending: 1 + 1 + 1 + 2, late: 1 + 1 })
  })
})

describe("mois vide", () => {
  it("aucune ligne comptée, lignes neutres ou à jour, libellé du mois en cours", () => {
    const v = computeMission(empty(), DEC, NOW)
    assert.deepEqual(v.totals, { done: 0, pending: 0, late: 0 })
    assert.equal(v.label, "Décembre 2026 (en cours)")
    for (const s of v.sections) for (const i of s.items) assert.ok(i.state === "NONE" || i.state === "OK", `${s.key}/${i.key}`)
    assert.equal(computeMission(empty(), { year: 2026, month: 11 }, NOW).label, "Novembre 2026")
  })
})

describe("menu « Mission du mois »", () => {
  it("ajoutée après Messagerie, Tâches ou le tableau de bord, dans « Pilotage », idempotente, absente si non visible", async () => {
    const { getNavItems, withMessagingNavItem, withTasksNavItem, withPilotMissionNavItem, PILOT_MISSION_NAV_ITEM } = await import("@/lib/navigation/nav-config")
    const { groupNavItems, navCategoryOf } = await import("@/lib/navigation/nav-categories")
    const base = getNavItems("ADMIN")
    assert.deepEqual(withPilotMissionNavItem(base, false).map((i) => i.href), base.map((i) => i.href))
    const full = withPilotMissionNavItem(withMessagingNavItem(withTasksNavItem(base, true), true), true)
    assert.equal(full[full.findIndex((i) => i.href === "/messagerie") + 1], PILOT_MISSION_NAV_ITEM)
    assert.equal(withPilotMissionNavItem(full, true).length, full.length)
    const noMsg = withPilotMissionNavItem(withTasksNavItem(base, true), true)
    assert.equal(noMsg[noMsg.findIndex((i) => i.href === "/taches") + 1], PILOT_MISSION_NAV_ITEM)
    assert.equal(navCategoryOf("/mission-du-mois"), "pilotage")
    const pilotage = groupNavItems(full).categories.find((c) => c.id === "pilotage")?.items.map((i) => i.href) ?? []
    assert.deepEqual(pilotage.slice(0, 4), ["/dashboard", "/taches", "/messagerie", "/mission-du-mois"])
  })
})

describe("historique repris (avant le début du service)", () => {
  const f = empty()
  f.supplierInvoices = [
    { status: "PENDING", createdAt: at("2026-12-05T10:00:00Z"), validatedAt: null, dueDate: null, paidAt: null },
    { status: "PENDING", createdAt: at("2026-12-31T23:30:00Z"), validatedAt: null, dueDate: null, paidAt: null }, // 1er janvier 0 h 30 à Paris
    { status: "PENDING", createdAt: at("2027-01-10T10:00:00Z"), validatedAt: null, dueDate: null, paidAt: null },
    { status: "VALIDATED", createdAt: at("2026-12-05T10:00:00Z"), validatedAt: at("2027-01-05T10:00:00Z"), dueDate: null, paidAt: null },
  ]
  f.bank = { hasImports: true, transactions: [
    { status: "PENDING", matchedAt: null, createdAt: at("2026-12-07T10:00:00Z") },
    { status: "PENDING", matchedAt: null, createdAt: at("2026-12-08T10:00:00Z") },
    { status: "PENDING", matchedAt: null, createdAt: at("2027-01-12T10:00:00Z") },
    { status: "MATCHED", matchedAt: at("2027-01-12T10:00:00Z"), createdAt: at("2026-12-07T10:00:00Z") },
  ] }
  const JAN = { year: 2027, month: 1 }
  const LATER = at("2027-02-01T07:00:00Z")

  it("sans date de début : tout compte, aucun historique à part", () => {
    const v = computeMission(f, JAN, LATER)
    assert.equal(item(v, "suppliers", "toCheck").count, 3)
    assert.equal(item(v, "bank", "unmatched").count, 3)
    assert.equal(v.backlog, undefined)
  })
  it("avec date de début : l'historique sort des rubriques et des totaux, le travail fait reste compté", () => {
    const v = computeMission(f, JAN, LATER, { backlogBefore: day("2027-01-01") })
    assert.equal(item(v, "suppliers", "toCheck").count, 2)
    assert.equal(item(v, "suppliers", "received").count, 2)
    assert.equal(item(v, "suppliers", "validated").count, 1)
    assert.equal(item(v, "bank", "unmatched").count, 1)
    assert.equal(item(v, "bank", "matched").count, 1)
    assert.deepEqual(v.backlog, { since: day("2027-01-01"), supplierInvoices: 1, bankTransactions: 2 })
    assert.equal(v.totals.pending, 3)
  })
  it("historique entièrement traité : plus de ligne à part", () => {
    const clean = { ...f, supplierInvoices: f.supplierInvoices.slice(2), bank: { hasImports: true, transactions: f.bank.transactions.slice(2) } }
    assert.equal(computeMission(clean, JAN, LATER, { backlogBefore: day("2027-01-01") }).backlog, undefined)
  })
})
