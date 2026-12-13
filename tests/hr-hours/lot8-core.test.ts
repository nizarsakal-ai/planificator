/**
 * Heures RH, lot 8 : logique pure — demi-journées, report des jours non pris, filtres du journal, adresses de retour,
 * validation de la saisie d'une absence. Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import { LEAVE_ERRORS, computeBalance, countLeaveX100, coversWholeDay, defaultPolicy, halfDayNote, halfDaysAreValid, periodOf, planPolicy } from "@/lib/hr-hours/leave.core"
import { ALL_JOURNAL_TYPES, JOURNAL_PAGE_SIZE, actionLabel, entityLabel, journalHref, journalTypes, pageCount, parseJournalFilter } from "@/lib/hr-hours/journal.core"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { appendCreateAbsenceFormData, halfDaysOf, parseCreateAbsenceFormData, parseCreateAbsenceInput } from "@/lib/validations/absence"

const day = (s: string) => parseDay(s) as Date
const range = (a: string, b: string, half: { startsAfternoon?: boolean; endsAtNoon?: boolean } = {}) => ({ start: day(a), end: day(b), ...half })
const span = (a: string, b: string, status: "APPROVED" | "PENDING", half: { startsAfternoon?: boolean; endsAtNoon?: boolean } = {}) => ({ startDate: day(a), endDate: day(b), status, ...half })
const cdi = (from: string) => ({ startDate: day(from), endDate: null })

describe("demi-journées : décompte", () => {
  it("une demi-journée retire 0,5 j ; un seul jour vaut 0,5 j", () => {
    // lundi 7 septembre 2026
    assert.equal(countLeaveX100(range("2026-09-07", "2026-09-07"), "WORKING_DAYS_5"), 100)
    assert.equal(countLeaveX100(range("2026-09-07", "2026-09-07", { startsAfternoon: true }), "WORKING_DAYS_5"), 50)
    assert.equal(countLeaveX100(range("2026-09-07", "2026-09-07", { endsAtNoon: true }), "WORKING_DAYS_6"), 50)
    assert.equal(countLeaveX100(range("2026-09-07", "2026-09-09", { startsAfternoon: true, endsAtNoon: true }), "WORKING_DAYS_5"), 200)
  })
  it("demi-journée posée sur un jour non décompté (dimanche, férié) : rien n'est retiré, jamais de négatif", () => {
    // dimanche 13 → lundi 14 septembre 2026
    assert.equal(countLeaveX100(range("2026-09-13", "2026-09-14", { startsAfternoon: true }), "WORKING_DAYS_6"), 100)
    // mercredi 11 novembre 2026, férié
    assert.equal(countLeaveX100(range("2026-11-11", "2026-11-11", { endsAtNoon: true }), "WORKING_DAYS_6"), 0)
  })
  it("fenêtre : la demi-journée ne compte que si son jour est dans la période", () => {
    // vendredi 28 mai → mercredi 2 juin 2027 ; la période (juin → mai) finit le lundi 31 mai
    const a = range("2027-05-28", "2027-06-02", { startsAfternoon: true })
    assert.equal(countLeaveX100(a, "WORKING_DAYS_5", periodOf(day("2027-05-30"), 6)), 150)
    assert.equal(countLeaveX100(a, "WORKING_DAYS_5", periodOf(day("2027-06-01"), 6)), 200)
  })
  it("un seul jour : matin OU après-midi ; libellés", () => {
    assert.equal(halfDaysAreValid(range("2026-09-07", "2026-09-07", { startsAfternoon: true, endsAtNoon: true })), false)
    assert.equal(halfDaysAreValid(range("2026-09-07", "2026-09-08", { startsAfternoon: true, endsAtNoon: true })), true)
    assert.equal(halfDayNote(span("2026-09-07", "2026-09-07", "APPROVED", { endsAtNoon: true })), "matin seulement")
    assert.equal(halfDayNote(span("2026-09-07", "2026-09-07", "APPROVED", { startsAfternoon: true })), "après-midi seulement")
    assert.equal(halfDayNote(span("2026-09-07", "2026-09-09", "APPROVED")), "")
  })
  it("journée entière ou non : le jour d'une demi-journée n'est pas une journée d'absence complète", () => {
    const a = span("2026-09-07", "2026-09-09", "APPROVED", { startsAfternoon: true, endsAtNoon: true })
    assert.deepEqual(["2026-09-06", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10"].map((d) => coversWholeDay(a, day(d))), [false, false, true, false, false])
    assert.equal(coversWholeDay(span("2026-09-07", "2026-09-07", "APPROVED"), day("2026-09-07")), true)
  })
})

describe("report des jours non pris", () => {
  const today = day("2026-12-08")
  const base = defaultPolicy("VACATION")
  // Contrat depuis juin 2024 : 30 j acquis sur juin 2024 → mai 2025, utilisables de juin 2025 à mai 2026.
  // Pris sur cette période : du lundi 4 au samedi 30 août 2025 = 24 jours ouvrables − vendredi 15 août férié = 23 j.
  const absences = [span("2025-08-04", "2025-08-30", "APPROVED")]
  const balance = (cap: number | null, more: ReturnType<typeof span>[] = [], adjustments: { daysX100: number; effectiveDate: Date }[] = []) =>
    computeBalance({ policy: { ...base, carryOverCapX100: cap }, contracts: [cdi("2024-06-01")], absences: [...absences, ...more], adjustments, today })
  it("sans plafond de report : rien n'est reporté (comportement d'avant)", () => {
    const b = balance(null)
    assert.deepEqual([b.carriedX100, b.carryOverX100, b.takenX100, b.availableX100], [3000, 0, 0, 3000])
    assert.equal(balance(0).carryOverX100, 0)
  })
  it("reliquat de 7 j : reporté en entier sous un plafond de 10 j, limité à 5 j sous un plafond de 5 j", () => {
    assert.deepEqual([balance(1000).carryOverX100, balance(1000).availableX100], [700, 3700])
    assert.deepEqual([balance(500).carryOverX100, balance(500).availableX100], [500, 3500])
  })
  it("le reliquat tient compte des demi-journées, des ajustements de la période passée, et n'est jamais négatif", () => {
    // lundi 1er septembre 2025, matin seulement : 0,5 j de plus pris
    assert.equal(balance(1000, [span("2025-09-01", "2025-09-01", "APPROVED", { endsAtNoon: true })]).carryOverX100, 650)
    assert.equal(balance(1000, [], [{ daysX100: 100, effectiveDate: day("2025-10-01") }]).carryOverX100, 800)
    assert.equal(balance(1000, [], [{ daysX100: -900, effectiveDate: day("2025-10-01") }]).carryOverX100, 0)
    // une demande encore en attente sur la période passée ne réduit pas le report
    assert.equal(balance(1000, [span("2025-11-03", "2025-11-07", "PENDING")]).carryOverX100, 700)
  })
  it("période en cours : une demi-journée prise compte 0,5 j ; en attente à part", () => {
    const b = balance(500, [span("2026-09-07", "2026-09-07", "APPROVED", { startsAfternoon: true }), span("2026-12-21", "2026-12-22", "PENDING", { endsAtNoon: true })])
    assert.deepEqual([b.takenX100, b.pendingX100, b.availableX100, b.afterPendingX100], [50, 150, 3450, 3300])
  })
  it("saisie de la règle : plafond de report facultatif", () => {
    const input = { kind: "VACATION", enabled: true, countingMethod: "WORKING_DAYS_6", accrualPerMonth: "2,5", annualAllowance: "", annualCap: "30", periodStartMonth: "6", allowAnticipated: false }
    const value = (carryOverCap?: string) => { const p = planPolicy({ ...input, ...(carryOverCap === undefined ? {} : { carryOverCap }) }); return p.ok ? p.value.carryOverCapX100 : p.error }
    assert.deepEqual([value(), value(""), value("5"), value("2,5"), value("0")], [null, null, 500, 250, 0])
    assert.deepEqual([value("-1"), value("abc"), value("400")], [LEAVE_ERRORS.carry, LEAVE_ERRORS.carry, LEAVE_ERRORS.carry])
  })
})

describe("saisie d'une absence avec demi-journées", () => {
  const input = { employeeId: "e1", type: "VACATION", startDate: "2026-09-07", endDate: "2026-09-07" }
  it("sans case cochée : aucune clé ajoutée (saisie inchangée) ; cases cochées : lues du formulaire", () => {
    const plain = parseCreateAbsenceInput(input)
    assert.ok(plain.success)
    assert.deepEqual([("startsAfternoon" in plain.data), ("endsAtNoon" in plain.data)], [false, false])
    assert.deepEqual(halfDaysOf(plain.data), { startsAfternoon: false, endsAtNoon: false })
    const fd = new FormData()
    for (const [k, v] of Object.entries(input)) fd.set(k, v)
    fd.set("startsAfternoon", "oui")
    const half = parseCreateAbsenceFormData(fd)
    assert.ok(half.success)
    assert.deepEqual(halfDaysOf(half.data), { startsAfternoon: true, endsAtNoon: false })
    const back = new FormData()
    appendCreateAbsenceFormData(back, half.data)
    assert.deepEqual([back.get("startsAfternoon"), back.get("endsAtNoon")], ["oui", null])
  })
  it("un seul jour coupé aux deux bouts : refusé ; sur deux jours : accepté", () => {
    const both = parseCreateAbsenceInput({ ...input, startsAfternoon: true, endsAtNoon: true })
    assert.equal(both.success, false)
    assert.match(both.success ? "" : both.error.errors[0].message, /matin ou l'après-midi/)
    assert.equal(parseCreateAbsenceInput({ ...input, endDate: "2026-09-08", startsAfternoon: true, endsAtNoon: true }).success, true)
  })
})

describe("journal d'activité : filtres", () => {
  it("valeurs inconnues ignorées, dates remises dans l'ordre, page bornée", () => {
    assert.deepEqual(parseJournalFilter({}), { group: null, from: null, to: null, page: 1 })
    const f = parseJournalFilter({ type: "conges", du: "2026-12-08", au: "2026-12-01", page: "3" })
    assert.deepEqual([f.group, f.from?.toISOString().slice(0, 10), f.to?.toISOString().slice(0, 10), f.page], ["conges", "2026-12-01", "2026-12-08", 3])
    assert.deepEqual(parseJournalFilter({ type: "Invoice", du: "hier", au: ["2026-12-01"], page: "0" }), { group: null, from: null, to: null, page: 1 })
    assert.equal(parseJournalFilter({ page: "9999" }).page, 200)
    assert.equal(parseJournalFilter({ page: "-2" }).page, 1)
  })
  it("liste fermée d'entités ; adresses ; pages ; libellés", () => {
    assert.deepEqual(journalTypes({ group: "conges" }), ["LeavePolicy", "LeaveAdjustment"])
    assert.equal(journalTypes({ group: null }), ALL_JOURNAL_TYPES)
    for (const foreign of ["Invoice", "Quote", "Client", "Worksite", "User"]) assert.equal(ALL_JOURNAL_TYPES.includes(foreign), false, foreign)
    for (const t of ALL_JOURNAL_TYPES) assert.notEqual(entityLabel(t), "Autre", t)
    assert.equal(journalHref(parseJournalFilter({})), "/planning-horaire/journal")
    assert.equal(journalHref(parseJournalFilter({ type: "planning", du: "2026-12-01", page: "2" })), "/planning-horaire/journal?type=planning&du=2026-12-01&page=2")
    assert.equal(journalHref(parseJournalFilter({ type: "planning" }), 3), "/planning-horaire/journal?type=planning&page=3")
    assert.deepEqual([pageCount(0), pageCount(JOURNAL_PAGE_SIZE), pageCount(JOURNAL_PAGE_SIZE + 1), pageCount(10_000_000)], [1, 1, 2, 200])
    assert.deepEqual([actionLabel("CREATED"), actionLabel("UPDATED"), actionLabel("DELETED"), actionLabel("X"), entityLabel(null)], ["Création", "Modification", "Suppression", "Action", "Autre"])
  })
})

describe("adresses de retour", () => {
  it("« Mon planning » est rouvert après la réponse du salarié ; jamais une cible ; le journal n'envoie aucune action", () => {
    assert.equal(adresseApresSucces(retour(true, "Créneau accepté"), "/planning/moi"), "/planning/moi?ok=Cr%C3%A9neau+accept%C3%A9")
    assert.equal(adresseApresSucces(retour(true, "ok", "/planning/moi"), "/planning-horaire"), null)
    assert.equal(adresseApresSucces(retour(false, "non"), "/planning/moi"), null)
    assert.equal(adresseApresSucces(retour(true, "ok"), "/planning/moi/autre"), null)
  })
})
