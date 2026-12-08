/**
 * Heures RH, lot 3 : logique pure du pointage à plusieurs allers-retours et des présences. Données synthétiques, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  ATTENDANCE_ERRORS, assessDay, daySummary, isDoublePunch, lockAfter, nextDirection, pairPunches, planManualPunch, planPin, validPosition,
  validationBlocker, workedMinutes, type PunchLike,
} from "@/lib/hr-hours/attendance.core"

const TZ = "Europe/Paris" // décembre : UTC+1
const t = (iso: string) => new Date(iso)
const p = (direction: "IN" | "OUT", iso: string): PunchLike => ({ direction, at: t(iso) })
const shift = (start: string, end: string, breakMinutes = 0) => ({ startAt: t(start), endAt: t(end), breakMinutes })

describe("sens du badgeage", () => {
  it("arrivée sans rien avant, après un départ, ou après une arrivée de plus de 16 heures ; départ sinon", () => {
    const now = t("2026-12-07T12:00:00Z")
    assert.equal(nextDirection(null, now), "IN")
    assert.equal(nextDirection(p("OUT", "2026-12-07T11:00:00Z"), now), "IN")
    assert.equal(nextDirection(p("IN", "2026-12-07T07:00:00Z"), now), "OUT")
    assert.equal(nextDirection(p("IN", "2026-12-06T20:00:00Z"), now), "OUT", "16 heures pile : encore un départ")
    assert.equal(nextDirection(p("IN", "2026-12-06T19:59:00Z"), now), "IN")
  })
  it("double appui : moins d'une minute après le dernier badgeage", () => {
    const now = t("2026-12-07T12:00:00Z")
    assert.equal(isDoublePunch(null, now), false)
    assert.equal(isDoublePunch({ at: t("2026-12-07T11:59:01Z") }, now), true)
    assert.equal(isDoublePunch({ at: t("2026-12-07T11:59:00Z") }, now), false)
  })
})

describe("allers-retours", () => {
  it("chaque arrivée prend le départ qui la suit, même donnés en désordre ; pauses exclues du temps fait", () => {
    const { pairs, orphans } = pairPunches([p("OUT", "2026-12-07T16:00:00Z"), p("IN", "2026-12-07T07:00:00Z"), p("IN", "2026-12-07T12:00:00Z"), p("OUT", "2026-12-07T11:00:00Z")])
    assert.equal(pairs.length, 2)
    assert.equal(orphans.length, 0)
    assert.equal(workedMinutes(pairs), 480)
  })
  it("arrivée suivie d'une arrivée : la première reste ouverte ; départ sans arrivée : rendu à part", () => {
    const { pairs, orphans } = pairPunches([p("OUT", "2026-12-07T06:00:00Z"), p("IN", "2026-12-07T07:00:00Z"), p("IN", "2026-12-07T08:00:00Z"), p("OUT", "2026-12-07T09:00:00Z"), p("OUT", "2026-12-07T10:00:00Z")])
    assert.deepEqual(pairs.map((x) => !!x.out), [false, true])
    assert.equal(orphans.length, 2)
    assert.equal(workedMinutes(pairs), 60)
  })
  it("résumé du jour : première arrivée, dernier départ seulement si le dernier aller-retour est fermé", () => {
    assert.deepEqual(daySummary([]), { firstIn: null, lastOut: null })
    const closed = daySummary([p("IN", "2026-12-07T07:00:00Z"), p("OUT", "2026-12-07T11:00:00Z"), p("IN", "2026-12-07T12:00:00Z"), p("OUT", "2026-12-07T16:00:00Z")])
    assert.equal(closed.firstIn?.at.toISOString(), "2026-12-07T07:00:00.000Z")
    assert.equal(closed.lastOut?.at.toISOString(), "2026-12-07T16:00:00.000Z")
    assert.equal(daySummary([p("IN", "2026-12-07T07:00:00Z"), p("OUT", "2026-12-07T11:00:00Z"), p("IN", "2026-12-07T12:00:00Z")]).lastOut, null)
    assert.deepEqual(daySummary([p("OUT", "2026-12-07T11:00:00Z")]), { firstIn: null, lastOut: null })
  })
  it("position : nombres finis dans les bornes, sinon refus", () => {
    assert.deepEqual(validPosition(48.85, 2.35), { lat: 48.85, lng: 2.35 })
    for (const [lat, lng] of [[91, 0], [0, 181], [Number.NaN, 0], ["48", 2], [null, null], [0, Infinity]]) assert.equal(validPosition(lat, lng), null)
  })
})

describe("saisie manuelle", () => {
  const now = t("2026-12-08T10:00:00Z")
  const base = { day: "2026-12-07", time: "08:00", direction: "IN", reason: "Oubli de badge", nextDay: false }
  it("heure locale de la société convertie en instant UTC ; lendemain pour un départ après minuit", () => {
    const r = planManualPunch(base, TZ, now)
    assert.ok(r.ok)
    assert.equal(r.value.at.toISOString(), "2026-12-07T07:00:00.000Z")
    assert.equal(r.value.day.toISOString(), "2026-12-07T00:00:00.000Z")
    const night = planManualPunch({ ...base, time: "01:30", direction: "OUT", nextDay: true }, TZ, now)
    assert.ok(night.ok)
    assert.equal(night.value.at.toISOString(), "2026-12-08T00:30:00.000Z")
    assert.equal(night.value.day.toISOString(), "2026-12-07T00:00:00.000Z", "le jour de travail reste celui de l'arrivée")
  })
  it("refus : jour, heure, sens, motif, futur", () => {
    const refuse = (patch: Partial<typeof base>, error: string) => assert.deepEqual(planManualPunch({ ...base, ...patch }, TZ, now), { ok: false, error })
    refuse({ day: "2026-02-30" }, ATTENDANCE_ERRORS.day)
    refuse({ time: "25:00" }, ATTENDANCE_ERRORS.time)
    refuse({ direction: "BREAK" }, ATTENDANCE_ERRORS.direction)
    refuse({ reason: "" }, ATTENDANCE_ERRORS.reason)
    refuse({ reason: "x".repeat(301) }, ATTENDANCE_ERRORS.reason)
    refuse({ day: "2026-12-08", time: "11:01" }, ATTENDANCE_ERRORS.future)
    refuse({ day: "2026-12-08", time: "08:00", nextDay: true }, ATTENDANCE_ERRORS.future)
  })
})

describe("code personnel", () => {
  it("4 à 6 chiffres ; refus des codes trop simples", () => {
    for (const pin of ["4827", "90317", "271828"]) assert.deepEqual(planPin(pin), { ok: true, value: pin })
    for (const pin of ["123", "1234567", "12a4", "", " 4827"]) assert.deepEqual(planPin(pin), { ok: false, error: ATTENDANCE_ERRORS.pin }, pin)
    for (const pin of ["0000", "111111", "1234", "4321", "98765", "7890"]) assert.deepEqual(planPin(pin), { ok: false, error: ATTENDANCE_ERRORS.pinWeak }, pin)
  })
  it("blocage de 15 minutes au cinquième essai faux", () => {
    const now = t("2026-12-07T12:00:00Z")
    assert.equal(lockAfter(4, now), null)
    assert.equal(lockAfter(5, now)?.toISOString(), "2026-12-07T12:15:00.000Z")
  })
})

describe("présence du jour", () => {
  // Créneau publié 08:00–17:00 heure de Paris, une heure de pause : 8 heures prévues.
  const planned = [shift("2026-12-07T07:00:00Z", "2026-12-07T16:00:00Z", 60)]
  const evening = t("2026-12-07T20:00:00Z")
  it("à l'heure, journée complète : présent, rien à signaler", () => {
    const a = assessDay({ shifts: planned, punches: [p("IN", "2026-12-07T07:04:00Z"), p("OUT", "2026-12-07T11:00:00Z"), p("IN", "2026-12-07T12:00:00Z"), p("OUT", "2026-12-07T16:00:00Z")], excused: false, now: evening })
    assert.deepEqual([a.suggestion, a.plannedMinutes, a.workedMinutes, a.lateMinutes, a.earlyLeaveMinutes, a.open, a.flags], ["PRESENT", 480, 476, 4, 0, false, []])
    assert.equal(validationBlocker(a, null), null)
  })
  it("retard au-delà de 5 minutes de tolérance", () => {
    assert.equal(assessDay({ shifts: planned, punches: [p("IN", "2026-12-07T07:05:59Z"), p("OUT", "2026-12-07T16:00:00Z")], excused: false, now: evening }).suggestion, "PRESENT")
    const late = assessDay({ shifts: planned, punches: [p("IN", "2026-12-07T07:20:00Z"), p("OUT", "2026-12-07T16:00:00Z")], excused: false, now: evening })
    assert.deepEqual([late.suggestion, late.lateMinutes], ["LATE", 20])
  })
  it("aucun badgeage : rien avant le début, absent après la tolérance, justifié si une absence est validée", () => {
    const none = { shifts: planned, punches: [], excused: false }
    assert.equal(assessDay({ ...none, now: t("2026-12-07T07:05:00Z") }).suggestion, null)
    assert.equal(assessDay({ ...none, now: t("2026-12-07T07:06:00Z") }).suggestion, "ABSENT")
    assert.equal(assessDay({ ...none, excused: true, now: evening }).suggestion, "EXCUSED")
    assert.equal(assessDay({ shifts: [], punches: [], excused: true, now: evening }).suggestion, "EXCUSED")
    const nothing = assessDay({ shifts: [], punches: [], excused: false, now: evening })
    assert.equal(nothing.suggestion, null)
    assert.equal(validationBlocker(nothing, null), ATTENDANCE_ERRORS.nothingToValidate)
    assert.equal(validationBlocker(nothing, "ABSENT"), null, "le responsable peut imposer un statut")
  })
  it("arrivée sans départ : en cours pendant 16 heures, puis départ manquant ; validation bloquée dans les deux cas", () => {
    const punches = [p("IN", "2026-12-07T07:00:00Z")]
    const running = assessDay({ shifts: planned, punches, excused: false, now: t("2026-12-07T10:00:00Z") })
    assert.deepEqual([running.open, running.flags, running.suggestion], [true, [], "PRESENT"])
    assert.equal(validationBlocker(running, null), ATTENDANCE_ERRORS.missingOut)
    const forgotten = assessDay({ shifts: planned, punches, excused: false, now: t("2026-12-08T10:00:00Z") })
    assert.deepEqual([forgotten.open, forgotten.flags, forgotten.workedMinutes], [false, ["MISSING_OUT"], 0])
    assert.equal(validationBlocker(forgotten, "PRESENT"), ATTENDANCE_ERRORS.missingOut)
  })
  it("hors planning, départ avant la fin, départ sans arrivée", () => {
    const unplanned = assessDay({ shifts: [], punches: [p("IN", "2026-12-07T07:00:00Z"), p("OUT", "2026-12-07T09:00:00Z")], excused: false, now: evening })
    assert.deepEqual([unplanned.suggestion, unplanned.flags, unplanned.lateMinutes], ["PRESENT", ["UNPLANNED"], 0])
    const early = assessDay({ shifts: planned, punches: [p("IN", "2026-12-07T07:00:00Z"), p("OUT", "2026-12-07T15:00:00Z")], excused: false, now: evening })
    assert.deepEqual([early.earlyLeaveMinutes, early.flags], [60, ["EARLY_LEAVE"]])
    const orphan = assessDay({ shifts: planned, punches: [p("OUT", "2026-12-07T06:00:00Z"), p("IN", "2026-12-07T07:00:00Z"), p("OUT", "2026-12-07T16:00:00Z")], excused: false, now: evening })
    assert.deepEqual(orphan.flags, ["ORPHAN_OUT"])
  })
  it("deux créneaux le même jour : retard mesuré sur le premier, fin sur le dernier", () => {
    const two = [shift("2026-12-07T13:00:00Z", "2026-12-07T17:00:00Z"), shift("2026-12-07T07:00:00Z", "2026-12-07T11:00:00Z")]
    const a = assessDay({ shifts: two, punches: [p("IN", "2026-12-07T07:30:00Z"), p("OUT", "2026-12-07T17:00:00Z")], excused: false, now: evening })
    assert.deepEqual([a.plannedMinutes, a.suggestion, a.lateMinutes, a.earlyLeaveMinutes], [480, "LATE", 30, 0])
  })
})
