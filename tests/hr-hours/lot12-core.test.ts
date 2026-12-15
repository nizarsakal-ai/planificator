/** Heures RH, lot 12 : logique pure — jours fériés dans le rapport d'heures, contrat facultatif des lignes d'import. */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildHoursReport, parseDay, type ContractLike, type ShiftLike } from "@/lib/hr-hours/hr-hours.core"
import { PUBLIC_HOLIDAY_NAMES, isPublicHoliday, publicHolidayName, publicHolidays } from "@/lib/hr-hours/leave.core"
import { IMPORT_COLUMNS, mapImportHeader, parseContractType, validateImportRows } from "@/lib/hr-hours/comfort.core"

const day = (s: string) => parseDay(s) as Date
const TZ = "Europe/Paris"

describe("jours fériés", () => {
  it("chaque jour férié de l'année a son nom ; un jour ordinaire n'en a pas", () => {
    assert.equal(PUBLIC_HOLIDAY_NAMES.length, 11)
    assert.deepEqual(["2026-01-01", "2026-04-06", "2026-05-01", "2026-05-08", "2026-05-14", "2026-05-25", "2026-07-14", "2026-08-15", "2026-11-01", "2026-11-11", "2026-12-25"].map((d) => publicHolidayName(day(d))),
      ["Jour de l'An", "Lundi de Pâques", "Fête du Travail", "Victoire 1945", "Ascension", "Lundi de Pentecôte", "Fête nationale", "Assomption", "Toussaint", "Armistice 1918", "Noël"])
    assert.equal(publicHolidayName(day("2026-12-24")), null)
    assert.equal(publicHolidayName(day("2026-04-05")), null, "le dimanche de Pâques n'est pas dans la liste légale")
  })
  it("le nom et la liste des jours fériés ne se contredisent jamais", () => {
    for (const year of [2024, 2025, 2026, 2027, 2030]) {
      for (const d of publicHolidays(year)) assert.ok(publicHolidayName(day(d)), d)
      for (let d = day(`${year}-01-01`); d.getUTCFullYear() === year; d = new Date(d.getTime() + 86_400_000)) assert.equal(publicHolidayName(d) !== null, isPublicHoliday(d))
    }
  })
})

describe("rapport d'heures : heures d'un jour férié", () => {
  const contract: ContractLike = { id: "c", employeeId: "e1", type: "CDI", startDate: day("2026-01-01"), endDate: null, weeklyMinutes: 2100, hourlyRateCents: null, monthlyBaseCents: null }
  // Novembre 2026, heure d'hiver (UTC+1). Mercredi 11 = Armistice ; dimanche 1er = Toussaint.
  const shift = (id: string, start: string, end: string): ShiftLike => ({ id, employeeId: "e1", startAt: new Date(start), endAt: new Date(end), breakMinutes: 0 })
  const shifts = [
    shift("a", "2026-11-10T07:00:00Z", "2026-11-10T15:00:00Z"), // mardi, 8 h
    shift("b", "2026-11-11T07:00:00Z", "2026-11-11T13:00:00Z"), // férié, 6 h
    shift("c", "2026-11-10T22:00:00Z", "2026-11-11T02:00:00Z"), // commence le mardi à 23 h : ses 3 h après minuit sont fériées (lot 60)
    shift("d", "2026-11-11T22:30:00Z", "2026-11-12T01:30:00Z"), // commence le férié à 23 h 30 : 30 min fériées (lot 60)
  ]
  const base = { employees: [{ id: "e1", firstName: "Ana", lastName: "Martin", jobTitle: null }], contracts: [contract], shifts, timeclocks: [], from: day("2026-11-01"), to: day("2026-11-30"), timeZone: TZ }
  const isHoliday = (d: string) => isPublicHoliday(day(d))
  it("les heures qui tombent un jour férié sont comptées, au jour local de la société (lot 60 : à l'heure près)", () => {
    const r = buildHoursReport({ ...base, isHoliday })[0]
    assert.equal(r.holidayMinutes, 9 * 60 + 30)
    assert.equal(r.plannedMinutes, 21 * 60, "déjà comptées dans le total prévu, jamais en plus")
  })
  it("sans calendrier fourni : zéro, et le reste du rapport est identique", () => {
    const without = buildHoursReport(base)[0], withIt = buildHoursReport({ ...base, isHoliday })[0]
    assert.equal(without.holidayMinutes, 0)
    assert.deepEqual({ ...withIt, holidayMinutes: 0 }, without)
  })
  it("un créneau hors de la période n'est pas compté, même un jour férié", () => {
    const december = buildHoursReport({ ...base, isHoliday, from: day("2026-12-01"), to: day("2026-12-31") })[0]
    assert.equal(december.holidayMinutes, 0)
  })
})

describe("import : contrat facultatif", () => {
  const HEADER = IMPORT_COLUMNS.map((c) => c.label)
  const row = (...contract: string[]) => ["Ana", "Martin", "ana@exemple.fr", "", "", "15/01/2026", ...contract]
  const only = (r: ReturnType<typeof validateImportRows>) => { assert.ok(r.ok); return (r as { ok: true; value: { contractType: string; weeklyHours: string; contractEnd: string; hourlyRate: string; errors: string[] }[] }).value[0] }
  it("colonnes du contrat reconnues, toutes facultatives", () => {
    assert.deepEqual(HEADER.slice(6, 10), ["Type de contrat", "Heures par semaine", "Fin de contrat", "Taux horaire"])
    assert.ok(IMPORT_COLUMNS.slice(6).every((c) => !c.required))
    const m = mapImportHeader(["Prénom", "Nom", "E-mail", "CONTRAT", "Heures hebdo", "Date de fin", "Taux"])
    assert.ok(m.ok && m.value.contractType === 3 && m.value.weeklyHours === 4 && m.value.contractEnd === 5 && m.value.hourlyRate === 6)
  })
  it("type de contrat : libellé courant ou code, sans tenir compte de la casse ni des accents", () => {
    assert.deepEqual(["CDI", "cdd", " Intérim ", "Apprentissage", "alternance", "Autre", "APPRENTICESHIP", "", "stage"].map(parseContractType), ["CDI", "CDD", "INTERIM", "APPRENTICESHIP", "APPRENTICESHIP", "OTHER", "APPRENTICESHIP", null, null])
  })
  it("sans aucune cellule de contrat : pas de contrat, pas d'erreur (comme avant ce lot)", () => {
    const r = only(validateImportRows(HEADER, [row("", "", "", "")]))
    assert.deepEqual([r.contractType, r.weeklyHours, r.contractEnd, r.hourlyRate, r.errors], ["", "", "", "", []])
    assert.deepEqual(only(validateImportRows(HEADER.slice(0, 6), [row()])).errors, [], "ancien modèle à six colonnes toujours accepté")
  })
  it("contrat complet : code, heures, fin et taux retenus ; fin au format du fichier ou déjà normalisée", () => {
    assert.deepEqual(only(validateImportRows(HEADER, [row("cdi", "35", "", "12,50")])), { ...only(validateImportRows(HEADER, [row("cdi", "35", "", "12,50")])), contractType: "CDI", weeklyHours: "35", contractEnd: "", hourlyRate: "12,50", errors: [] })
    const cdd = only(validateImportRows(HEADER, [row("CDD", "17,5", "30/06/2026", "")]))
    assert.deepEqual([cdd.contractType, cdd.weeklyHours, cdd.contractEnd, cdd.hourlyRate, cdd.errors], ["CDD", "17,5", "2026-06-30", "", []])
    // Aller-retour de la confirmation : les valeurs retenues, renvoyées telles quelles, donnent le même résultat.
    const again = only(validateImportRows(HEADER, [["Ana", "Martin", "ana@exemple.fr", "", "", "2026-01-15", cdd.contractType, cdd.weeklyHours, cdd.contractEnd, cdd.hourlyRate]]))
    assert.deepEqual([again.contractType, again.contractEnd, again.errors], ["CDD", "2026-06-30", []])
  })
  it("contrat incomplet ou invalide : la ligne est refusée avec la raison, rien n'est deviné", () => {
    const err = (...c: string[]) => only(validateImportRows(HEADER, [row(...c)])).errors
    assert.deepEqual(err("", "35", "", ""), ["Type de contrat manquant ou inconnu (CDI, CDD, Apprentissage, Intérim ou Autre)"])
    assert.deepEqual(err("stage", "35", "", ""), ["Type de contrat manquant ou inconnu (CDI, CDD, Apprentissage, Intérim ou Autre)"])
    assert.deepEqual(err("CDI", "35", "31/02/2027", ""), ["Fin de contrat invalide (JJ/MM/AAAA attendu)"])
    assert.match(err("CDI", "", "", "")[0], /^Contrat : /, "heures par semaine manquantes")
    assert.match(err("CDD", "35", "", "")[0], /^Contrat : /, "CDD sans date de fin")
    assert.match(err("CDI", "35", "01/01/2026", "")[0], /^Contrat : /, "fin avant le début")
    assert.match(err("CDI", "35", "", "abc")[0], /^Contrat : /)
    const refusedRow = only(validateImportRows(HEADER, [row("CDD", "35", "", "")]))
    assert.equal(refusedRow.contractType, "", "une ligne en erreur ne porte aucun contrat")
    const noHire = validateImportRows(HEADER, [["Ana", "Martin", "ana@exemple.fr", "", "", "", "CDI", "35", "", ""]])
    assert.deepEqual(only(noHire).errors, ["Date d'embauche obligatoire pour créer le contrat"])
  })
})
