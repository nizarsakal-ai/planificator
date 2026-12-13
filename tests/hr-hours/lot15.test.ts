/**
 * Heures RH, lot 15 — heures travaillées un jour férié dans la pré-paie et son export.
 * Tests purs (calcul, export) et de câblage (page, migration).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { ELEMENT_LABEL, PAYROLL_ELEMENTS, buildPayrollExport, computeHoursDetail, elementValues, isPayrollElement } from "@/lib/payroll-prep/payroll-detail.core"
import type { PrepayLine } from "@/lib/payroll-prep/prepay.core"

const read = (p: string) => readFileSync(p, "utf8")
const seg = (employeeId: string, day: string, from: string, to: string) => ({ employeeId, day, startAt: new Date(`${from}Z`), endAt: new Date(`${to}Z`) })
const contract = (weeklyMinutes: number) => [{ employeeId: "e1", startDate: new Date("2026-01-01T00:00:00Z"), endDate: null, weeklyMinutes }]
const TZ = "Europe/Paris"

describe("heures d'un jour férié : calcul", () => {
  it("un jour férié travaillé : ses heures sont comptées à part, sans rien retirer aux autres colonnes", () => {
    // Vendredi 1er mai 2026 (férié) 8 h, lundi 4 mai (ordinaire) 7 h.
    const d = computeHoursDetail(2026, 5, [seg("e1", "2026-05-01", "2026-05-01T06:00:00", "2026-05-01T14:00:00"), seg("e1", "2026-05-04", "2026-05-04T06:00:00", "2026-05-04T13:00:00")], contract(2100), TZ).get("e1")
    assert.deepEqual(d, { normalMinutes: 900, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 480, mayDayMinutes: 480 }) // lot 43 : le 1er mai aussi à part
  })
  it("aucun jour férié travaillé : zéro ; plusieurs allers-retours le même jour férié s'additionnent", () => {
    assert.equal(computeHoursDetail(2026, 5, [seg("e1", "2026-05-04", "2026-05-04T06:00:00", "2026-05-04T13:00:00")], contract(2100), TZ).get("e1")?.holidayMinutes, 0)
    const d = computeHoursDetail(2026, 5, [seg("e1", "2026-05-08", "2026-05-08T06:00:00", "2026-05-08T10:00:00"), seg("e1", "2026-05-08", "2026-05-08T11:00:00", "2026-05-08T14:30:00")], contract(2100), TZ).get("e1")
    assert.equal(d?.holidayMinutes, 450)
  })
  it("fêtes mobiles (lundi de Pâques, Ascension, lundi de Pentecôte) ; un dimanche ordinaire n'est pas férié", () => {
    const one = (day: string) => computeHoursDetail(Number(day.slice(0, 4)), Number(day.slice(5, 7)), [seg("e1", day, `${day}T08:00:00`, `${day}T10:00:00`)], contract(2100), TZ).get("e1")?.holidayMinutes
    for (const day of ["2026-04-06", "2026-05-14", "2026-05-25", "2026-12-25", "2027-01-01"]) assert.equal(one(day), 120, day)
    for (const day of ["2026-05-03", "2026-12-24", "2026-04-05"]) assert.equal(one(day), 0, day)
  })
  it("le jour de travail est celui de l'arrivée : une nuit commencée la veille d'un férié n'est pas fériée, celle du férié l'est en entier", () => {
    const eve = computeHoursDetail(2026, 7, [seg("e1", "2026-07-13", "2026-07-13T20:00:00", "2026-07-14T04:00:00")], contract(2100), TZ).get("e1")
    assert.equal(eve?.holidayMinutes, 0)
    const night = computeHoursDetail(2026, 7, [seg("e1", "2026-07-14", "2026-07-14T20:00:00", "2026-07-15T04:00:00")], contract(2100), TZ).get("e1")
    assert.equal(night?.holidayMinutes, 480)
  })
  it("un jour férié du mois précédent (semaine à cheval) n'est pas compté dans ce mois ; aller-retour incohérent ignoré", () => {
    // Semaine du lundi 28 décembre 2026 au dimanche 3 janvier 2027 : le 1er janvier est en janvier, Noël n'y est pas.
    const jan = computeHoursDetail(2027, 1, [seg("e1", "2026-12-25", "2026-12-25T08:00:00", "2026-12-25T12:00:00"), seg("e1", "2027-01-01", "2027-01-01T08:00:00", "2027-01-01T11:00:00")], contract(2100), TZ).get("e1")
    assert.equal(jan?.holidayMinutes, 180)
    assert.equal(computeHoursDetail(2026, 5, [seg("e1", "2026-05-01", "2026-05-01T06:00:00", "2026-05-02T06:00:00")], contract(2100), TZ).get("e1"), undefined, "24 h d'affilée : ignoré")
  })
})

describe("heures d'un jour férié : export de paie", () => {
  const line = (hours: PrepayLine["hours"]): PrepayLine => ({ employeeId: "e1", name: "Durand Ana", workedMinutes: 480, absenceDays: { VACATION: 0, SICK: 0, UNPAID: 0, TRAINING: 0, OTHER: 0 }, hours } as PrepayLine)
  it("élément connu, placé après les heures de nuit, avec son libellé", () => {
    assert.ok(isPayrollElement("HOLIDAY_HOURS"))
    assert.equal(PAYROLL_ELEMENTS.indexOf("HOLIDAY_HOURS"), PAYROLL_ELEMENTS.indexOf("NIGHT_HOURS") + 1)
    assert.equal(ELEMENT_LABEL.HOLIDAY_HOURS, "Heures travaillées un jour férié")
  })
  it("exporté seulement s'il y a des heures ; période clôturée avant le lot 15 (champ absent) : rien", () => {
    assert.deepEqual(elementValues(line({ normalMinutes: 480, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, complementaryMinutes: 0, holidayMinutes: 450 })), [{ element: "NORMAL_HOURS", value: "8,00" }, { element: "HOLIDAY_HOURS", value: "7,50" }])
    assert.deepEqual(elementValues(line({ normalMinutes: 480, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0 })), [{ element: "NORMAL_HOURS", value: "8,00" }])
  })
  it("sans code pour cet élément : non exporté et signalé, jamais inventé", () => {
    const out = buildPayrollExport({ year: 2026, month: 5, lines: [line({ normalMinutes: 480, overtime25Minutes: 0, overtime50Minutes: 0, nightMinutes: 0, holidayMinutes: 480 })], codes: { NORMAL_HOURS: "HN" }, numbers: new Map([["e1", "7"]]) })
    assert.deepEqual([out.rows, out.missingCodes], [1, ["HOLIDAY_HOURS"]])
    assert.equal(out.csv.split("\r\n").filter((l) => l.includes("8,00")).length, 1, "une seule ligne : les heures normales")
  })
})

describe("câblage", () => {
  it("page de pré-paie : colonne « Dont férié », huit colonnes, règle dite sous le tableau", () => {
    const page = read("src/app/(dashboard)/pre-paie/[periodId]/page.tsx")
    assert.match(page, /Dont nuit<\/th><th scope="col"[^>]*><abbr title="Dont heures travaillées un jour férié"[^>]*>Dont férié<\/abbr><\/th>/)
    assert.match(page, /hoursDecimal\(l\.hours\?\.holidayMinutes \?\? 0\)/)
    assert.match(page, /!detailed && <tr><td colSpan=\{8\}/)
    assert.match(page, /« Dont férié » : heures pointées, déjà comptées dans les autres colonnes, sans majoration calculée\. \{timeRulesSentence\(rules, PUBLIC_HOLIDAY_NAMES\)\}/) // lot 24 : jours dits selon la convention
  })
  it("migration : elle suit celle du lot 11 ; une seule table, une seule contrainte élargie, aucune donnée touchée", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261217090000_hr_payroll_holiday_hours"
    assert.ok(dirs.includes(own) && dirs.indexOf(own) > dirs.indexOf("20261216090000_hr_deadline_documents_complementary_hours"))
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.startsWith("--")).join("\n")
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["payroll_export_codes"])
    assert.doesNotMatch(sql, /CREATE TABLE|DROP TABLE|ADD COLUMN|DROP COLUMN|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "/)
    assert.deepEqual([...sql.matchAll(/(DROP|ADD) CONSTRAINT "([a-z_A-Z]+)"/g)].map((m) => `${m[1]} ${m[2]}`), ["DROP payroll_export_codes_element_known", "ADD payroll_export_codes_element_known"])
    const list: string[] | undefined = /"element" IN \(([^)]+)\)/.exec(sql)?.[1].split(",").map((s) => s.trim().replace(/'/g, ""))
    const before = /"element" IN \(([^)]+)\)/.exec(read("prisma/migrations/20261216090000_hr_deadline_documents_complementary_hours/migration.sql"))?.[1].split(",").map((s) => s.trim().replace(/'/g, "")) ?? []
    assert.ok(before.length === 13 && before.every((e) => (list ?? []).includes(e)), "toutes les anciennes valeurs restent acceptées")
    assert.deepEqual(list, PAYROLL_ELEMENTS.filter((e) => e !== "COMPLEMENTARY_25"), "la liste en base est celle du code (COMPLEMENTARY_25 arrive au lot 22, par sa propre migration)")
  })
  it("aucun nouveau drapeau : la colonne suit le détail des heures existant (HR_PAYROLL_ENABLED)", () => {
    assert.doesNotMatch(read("src/lib/payroll-prep/payroll-detail.core.ts"), /process\.env/)
    assert.match(read("src/lib/payroll-prep/payroll-detail.core.ts"), /import \{ isRetainedHoliday \} from "@\/lib\/hr-hours\/leave\.core"/) // lot 24
  })
})
