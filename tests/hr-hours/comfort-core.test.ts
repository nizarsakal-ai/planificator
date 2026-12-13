/**
 * Heures RH, lot 5 : règles pures du confort (disponibilités, classement des remplaçants, échéances, import). Données
 * synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"
import {
  COMFORT_ERRORS, coversShift, deadlineState, dueThreshold, mapImportHeader, parseImportDate, planAvailability, planDeadline, rankReplacements, remainingDays, remainingLabel,
  reminderTexts, slotsOverlap, validateImportRows, weekdayOf, type ReplacementCandidate, type Slot,
} from "@/lib/hr-hours/comfort.core"

const day = (s: string) => parseDay(s) as Date
const slot = (weekday: number, startMinute: number, endMinute: number): Slot => ({ weekday, startMinute, endMinute })

describe("disponibilités", () => {
  it("saisie : jour 1 à 7, fin après le début, « 00:00 » en fin veut dire minuit", () => {
    assert.deepEqual(planAvailability({ weekday: "1", start: "08:00", end: "12:30" }), { ok: true, value: slot(1, 480, 750) })
    assert.deepEqual(planAvailability({ weekday: "7", start: "18:00", end: "00:00" }), { ok: true, value: slot(7, 1080, 1440) })
    assert.deepEqual(planAvailability({ weekday: "3", start: "00:00", end: "00:00" }), { ok: true, value: slot(3, 0, 1440) }, "journée entière")
    for (const weekday of ["0", "8", "", "lundi", "1.5"]) assert.deepEqual(planAvailability({ weekday, start: "08:00", end: "12:00" }), { ok: false, error: COMFORT_ERRORS.weekday })
    for (const [start, end] of [["12:00", "08:00"], ["08:00", "08:00"], ["8h", "12:00"], ["08:00", "25:00"]]) assert.deepEqual(planAvailability({ weekday: "2", start, end }), { ok: false, error: COMFORT_ERRORS.range })
  })
  it("recoupement : même jour seulement ; des plages jointives ne se recoupent pas", () => {
    assert.equal(slotsOverlap(slot(1, 480, 720), slot(1, 700, 800)), true)
    assert.equal(slotsOverlap(slot(1, 480, 720), slot(1, 720, 800)), false)
    assert.equal(slotsOverlap(slot(1, 480, 720), slot(2, 480, 720)), false)
  })
  it("jour de semaine d'un jour civil : lundi = 1, dimanche = 7", () => {
    assert.equal(weekdayOf(day("2026-12-07")), 1)
    assert.equal(weekdayOf(day("2026-12-13")), 7)
  })
  it("un créneau est couvert s'il tient entièrement dans les plages (jointives admises)", () => {
    const slots = [slot(1, 480, 720), slot(1, 720, 1080), slot(3, 540, 600)]
    assert.equal(coversShift(slots, 1, 480, 600), true, "8 h – 18 h sur deux plages jointives")
    assert.equal(coversShift(slots, 1, 450, 60), false, "commence avant la plage")
    assert.equal(coversShift(slots, 1, 1020, 120), false, "déborde après la plage")
    assert.equal(coversShift(slots, 2, 480, 60), false, "aucune plage ce jour-là")
    assert.equal(coversShift([slot(1, 480, 700), slot(1, 720, 1080)], 1, 480, 600), false, "trou de 20 minutes")
  })
  it("créneau de nuit : les deux jours doivent être couverts ; dimanche déborde sur lundi", () => {
    const nights = [slot(5, 1260, 1440), slot(6, 0, 360)]
    assert.equal(coversShift(nights, 5, 1260, 540), true, "vendredi 21 h → samedi 6 h")
    assert.equal(coversShift([slot(5, 1260, 1440)], 5, 1260, 540), false, "le samedi matin n'est pas déclaré")
    assert.equal(coversShift([slot(7, 1320, 1440), slot(1, 0, 300)], 7, 1320, 420), true, "dimanche 22 h → lundi 5 h")
  })
})

describe("remplaçants suggérés", () => {
  const shift = { employeeId: "titulaire", weekday: 2, startMinute: 480, lengthMinutes: 480, workMinutes: 420 }
  const c = (id: string, over: Partial<ReplacementCandidate> = {}): ReplacementCandidate => ({ id, name: id, absent: false, busy: false, slots: [], weeklyMinutes: 2100, plannedMinutes: 0, ...over })
  it("écarte le titulaire, les absents et ceux qui travaillent déjà sur ces heures", () => {
    const out = rankReplacements(shift, [c("titulaire"), c("absent", { absent: true }), c("pris", { busy: true }), c("libre")])
    assert.deepEqual(out.map((s) => s.id), ["libre"])
  })
  it("classe : disponibilité déclarée, puis sans déclaration, puis hors disponibilités", () => {
    const out = rankReplacements(shift, [c("hors", { slots: [slot(2, 840, 1200)] }), c("rien"), c("dispo", { slots: [slot(2, 420, 1020)] })])
    assert.deepEqual(out.map((s) => [s.id, s.availability]), [["dispo", "COVERS"], ["rien", "NONE_DECLARED"], ["hors", "NOT_COVERING"]])
  })
  it("à disponibilité égale : dans le contrat avant le dépassement, le plus d'heures restantes d'abord, sans contrat ensuite, puis le nom", () => {
    const out = rankReplacements(shift, [c("depasse", { plannedMinutes: 2000 }), c("sans-contrat", { weeklyMinutes: null }), c("zoe", { plannedMinutes: 600 }), c("alice", { plannedMinutes: 600 }), c("large", { plannedMinutes: 0 })])
    assert.deepEqual(out.map((s) => s.id), ["large", "alice", "zoe", "sans-contrat", "depasse"])
    assert.deepEqual(out.find((s) => s.id === "large"), { id: "large", name: "large", availability: "NONE_DECLARED", remainingMinutes: 1680, overContract: false })
    assert.deepEqual([out[4].remainingMinutes, out[4].overContract], [-320, true])
    assert.deepEqual([out[3].remainingMinutes, out[3].overContract], [null, false])
  })
  it("la disponibilité passe avant le contrat : un salarié disponible qui dépasserait reste devant un salarié sans déclaration", () => {
    const out = rankReplacements(shift, [c("rien"), c("dispo-depasse", { slots: [slot(2, 0, 1440)], plannedMinutes: 2100 })])
    assert.deepEqual(out.map((s) => s.id), ["dispo-depasse", "rien"])
  })
})

describe("échéances", () => {
  it("saisie bornée, jamais tronquée", () => {
    assert.deepEqual(planDeadline({ label: " Visite médicale ", dueDate: "2027-03-01", note: "" }), { ok: true, value: { label: "Visite médicale", dueDate: day("2027-03-01"), note: null } })
    assert.deepEqual(planDeadline({ label: "", dueDate: "2027-03-01", note: "" }), { ok: false, error: COMFORT_ERRORS.label })
    assert.deepEqual(planDeadline({ label: "x".repeat(121), dueDate: "2027-03-01", note: "" }), { ok: false, error: COMFORT_ERRORS.label })
    assert.deepEqual(planDeadline({ label: "x", dueDate: "2027-02-30", note: "" }), { ok: false, error: COMFORT_ERRORS.dueDate })
    assert.deepEqual(planDeadline({ label: "x", dueDate: "2027-03-01", note: "n".repeat(301) }), { ok: false, error: COMFORT_ERRORS.note })
  })
  it("seuil de rappel : rien au-delà de 30 jours ; 30, puis 7, puis jour J et après", () => {
    assert.deepEqual([31, 30, 8, 7, 1, 0, -5].map(dueThreshold), [null, 30, 30, 7, 7, 0, 0])
    assert.equal(remainingDays(day("2026-12-08"), day("2027-01-07")), 30)
    assert.equal(remainingDays(day("2026-12-08"), day("2026-12-01")), -7)
  })
  it("libellés d'état et textes du rappel", () => {
    assert.deepEqual([40, 30, 0, -1].map(deadlineState), ["OK", "SOON", "SOON", "EXPIRED"])
    assert.deepEqual([12, 1, 0, -1, -3].map(remainingLabel), ["Dans 12 jours", "Dans 1 jour", "Aujourd'hui", "Dépassée depuis 1 jour", "Dépassée depuis 3 jours"])
    assert.deepEqual(reminderTexts(7, 5, "Ana Martin", "Visite médicale", "2026-12-13"), { title: "Échéance dans 5 jours — Ana Martin", message: "Visite médicale : 13/12/2026" })
    assert.equal(reminderTexts(0, -2, "Ana Martin", "CACES", "2026-12-06").title, "Échéance atteinte — Ana Martin")
  })
})

describe("import des salariés", () => {
  const HEADER = ["Nom", "Prénom", "Adresse e-mail", "Fonction", "Tél", "Date d'embauche"]
  it("en-têtes reconnus sans tenir compte des accents, de la casse ni de l'ordre ; colonne obligatoire manquante nommée", () => {
    assert.deepEqual(mapImportHeader(["  PRÉNOM ", "nom", "E-MAIL *", "x", "Poste"]), { ok: true, value: { firstName: 0, lastName: 1, email: 2, jobTitle: 4, phone: -1, hiredAt: -1, contractType: -1, weeklyHours: -1, contractEnd: -1, hourlyRate: -1, team: -1, teamLead: -1 } })
    const r = mapImportHeader(["Prénom", "Poste"])
    assert.ok(!r.ok && /Colonnes manquantes : Nom, E-mail\./.test(r.error))
  })
  it("dates : JJ/MM/AAAA ou AAAA-MM-JJ ; vide admis ; date impossible refusée", () => {
    assert.deepEqual(["15/01/2026", "2026-01-15", "1/2/2026", "", "31/02/2026", "demain"].map(parseImportDate), ["2026-01-15", "2026-01-15", "2026-02-01", "", null, null])
  })
  it("lignes : numéro de ligne du fichier, e-mail en minuscules, lignes vides ignorées, erreurs nommées", () => {
    const r = validateImportRows(HEADER, [
      ["Martin", "Ana", "Ana.Martin@Exemple.FR", "Cheffe", "06 00", "15/01/2026"],
      ["", "", "", "", "", ""],
      ["", "Léo", "pas-un-mail", "", "", "32/01/2026"],
      ["Petit", "Zoé", "ana.martin@exemple.fr", "", "", ""],
    ])
    assert.ok(r.ok)
    assert.deepEqual(r.value.map((x) => [x.line, x.errors]), [
      [2, []],
      [4, ["Nom manquant", "E-mail invalide", "Date d'embauche invalide (JJ/MM/AAAA attendu)"]],
      [5, ["Même e-mail que la ligne 2"]],
    ])
    assert.deepEqual([r.value[0].email, r.value[0].hiredAt, r.value[0].jobTitle], ["ana.martin@exemple.fr", "2026-01-15", "Cheffe"])
  })
  it("fichier vide, trop long, ou sans les colonnes voulues : refusé en bloc", () => {
    assert.deepEqual(validateImportRows(HEADER, [["", "", ""]]), { ok: false, error: COMFORT_ERRORS.empty })
    assert.deepEqual(validateImportRows(HEADER, Array.from({ length: 201 }, (_, i) => ["N", "P", `p${i}@x.fr`])), { ok: false, error: COMFORT_ERRORS.tooManyRows })
    assert.equal(validateImportRows(["A", "B"], [["x", "y"]]).ok, false)
  })
  it("champs trop longs refusés, jamais tronqués ; numéros de ligne fournis conservés", () => {
    const r = validateImportRows(HEADER, [["N".repeat(51), "P", "a@b.fr", "J".repeat(101), "1".repeat(31), ""]], () => 42)
    assert.ok(r.ok)
    assert.deepEqual([r.value[0].line, r.value[0].errors], [42, ["Nom trop long (50 caractères au plus)", "Poste trop long (100 caractères au plus)", "Téléphone trop long (30 caractères au plus)"]])
  })
})
