/**
 * Heures RH, lot 63 — heures de nuit du rapport : pause répartie au prorata et changement d'heure compris.
 * Tests purs et de câblage.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { nightMinutes, nightWorkMinutes } from "@/lib/hr-hours/hr-hours.core"
import { computeHoursDetail } from "@/lib/payroll-prep/payroll-detail.core"

const TZ = "Europe/Paris"
const read = (p: string) => readFileSync(p, "utf8")
const s = (from: string, to: string, breakMinutes = 0) => ({ startAt: new Date(`${from}Z`), endAt: new Date(`${to}Z`), breakMinutes })

describe("heures de nuit", () => {
  it("nuit ordinaire 21 h – 6 h : 9 h de nuit ; avec 1 h de pause, 8 h de nuit travaillées", () => {
    const night = s("2026-12-14T20:00:00", "2026-12-15T05:00:00", 60)
    assert.equal(nightMinutes(night, TZ), 540)
    assert.equal(nightWorkMinutes(night, TZ), 480)
  })
  it("pause répartie au prorata sur un créneau en partie de nuit", () => {
    // 17 h – 1 h (8 h), 1 h de pause : 4 h de nuit sur 8 h → 3 h 30 de nuit travaillées.
    assert.equal(nightWorkMinutes(s("2026-12-14T16:00:00", "2026-12-15T00:00:00", 60), TZ), 210)
    assert.equal(nightWorkMinutes(s("2026-12-14T07:00:00", "2026-12-14T16:00:00", 60), TZ), 0)
  })
  it("passage à l'heure d'été (nuit du 28 au 29 mars 2026) : 8 h réelles de 21 h à 6 h", () => {
    // 21 h (UTC+1) = 20 h UTC ; 6 h (UTC+2) = 4 h UTC.
    assert.equal(nightMinutes(s("2026-03-28T20:00:00", "2026-03-29T04:00:00"), TZ), 480)
  })
  it("passage à l'heure d'hiver (nuit du 24 au 25 octobre 2026) : 10 h réelles de 21 h à 6 h", () => {
    // 21 h (UTC+2) = 19 h UTC ; 6 h (UTC+1) = 5 h UTC.
    assert.equal(nightMinutes(s("2026-10-24T19:00:00", "2026-10-25T05:00:00"), TZ), 600)
  })
  it("plage réglée par la convention et plage qui commence à minuit", () => {
    assert.equal(nightMinutes(s("2026-12-14T20:00:00", "2026-12-15T05:00:00"), TZ, { startMinute: 22 * 60, endMinute: 5 * 60 }), 420)
    assert.equal(nightMinutes(s("2026-12-14T20:00:00", "2026-12-15T05:00:00"), TZ, { startMinute: 0, endMinute: 6 * 60 }), 360)
    assert.equal(nightMinutes(s("2026-12-14T08:00:00", "2026-12-14T16:00:00"), TZ, { startMinute: 0, endMinute: 6 * 60 }), 0)
  })
  it("créneau vide ou à l'envers : 0", () => {
    assert.equal(nightMinutes(s("2026-12-14T20:00:00", "2026-12-14T20:00:00"), TZ), 0)
    assert.equal(nightWorkMinutes(s("2026-12-15T05:00:00", "2026-12-14T20:00:00"), TZ), 0)
  })
  it("pré-paie : la nuit du passage à l'heure d'été compte ses heures réelles", () => {
    const seg = { employeeId: "e1", day: "2026-03-28", startAt: new Date("2026-03-28T20:00:00Z"), endAt: new Date("2026-03-29T04:00:00Z") }
    const contracts = [{ employeeId: "e1", startDate: new Date("2026-01-01T00:00:00Z"), endDate: null, weeklyMinutes: 2100 }]
    assert.equal(computeHoursDetail(2026, 3, [seg], contracts, TZ).get("e1")?.nightMinutes, 480)
  })
})

describe("câblage", () => {
  it("rapport d'heures : pause déduite ; textes d'aide de l'écran et du classeur", () => {
    assert.match(read("src/lib/hr-hours/hr-hours.core.ts"), /night \+= nightWorkMinutes\(s, timeZone, window\)/)
    for (const p of ["src/components/hr-hours/HoursReportView.tsx", "src/lib/hr-hours/hours-report-xlsx.ts"]) {
      assert.match(read(p), /Heures de nuit : heures dans la plage de nuit, pause répartie au prorata, changement d'heure compris\./)
    }
  })
})
