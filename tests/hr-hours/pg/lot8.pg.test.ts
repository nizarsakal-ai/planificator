/**
 * Heures RH, lot 8 : service sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE. Proposition d'un remplacement au salarié
 * (proposer, refuser, accepter, retirer), demi-journées (créneau non bloqué, décompte du solde), report des jours non
 * pris, journal d'activité (liste fermée, filtres, pages), bornes garanties en base, isolation entre sociétés.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot8 npm run test:hr-lot8:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/hr-hours.service"
import * as comfort from "@/lib/hr-hours/comfort.service"
import * as leave from "@/lib/hr-hours/leave.service"
import { listHrJournal } from "@/lib/hr-hours/journal.service"
import { HR_HOURS_ERRORS, parseDay } from "@/lib/hr-hours/hr-hours.core"
import { COMFORT_ERRORS } from "@/lib/hr-hours/comfort.core"
import { ALL_JOURNAL_TYPES, parseJournalFilter } from "@/lib/hr-hours/journal.core"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const MAX = { companyId: "coA", userId: "uM", employeeId: "eM" }
const ODA = { companyId: "coA", userId: "uO", employeeId: "eO" }
const ANA = { companyId: "coA", userId: "uA", employeeId: "eA" }
const BOB = { companyId: "coB", userId: "uB", employeeId: "eB" }
const now = new Date("2026-12-10T08:00:00Z")
const day = (s: string) => parseDay(s) as Date
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const slot = (d: string, start: string, end: string) => ({ day: d, start, end, breakMinutes: "0", position: "Atelier", note: "" })
const notes = (userId: string) => db.notification.findMany({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { title: true, link: true, companyId: true } })
const offersOf = (shiftId: string) => db.shiftOffer.findMany({ where: { shiftId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { employeeId: true, status: true } })
const shiftOf = (id: string) => db.workShift.findUniqueOrThrow({ where: { id }, select: { employeeId: true, toReplace: true } })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
/** Créneau de Max marqué « à remplacer ». */
async function toReplace(d: string, start: string, end: string) {
  const id = ok(await svc.createShift(db, A, "eM", slot(d, start, end))).id
  ok(await comfort.setShiftToReplace(db, A, id, true))
  return id
}

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,name,password,role,"companyId","updatedAt") VALUES ('uA','a@x.test','Ana Martin','x','ADMIN','coA',now()),('uM','m@x.test',NULL,'x','EMPLOYEE','coA',now()),('uO','o@x.test','Oda Autre','x','EMPLOYEE','coA',now()),('uB','b@x.test','Bob Durand','x','ADMIN','coB',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eM','uM','coA','Max','Membre','EMPLOYEE',true,now()),
      ('eO','uO','coA','Oda','Autre','EMPLOYEE',true,now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('c1','coA','eO','CDI','2024-06-01',2100,'uA',now())`,
    // Oda : jeudi 17 décembre, matin seulement (libre l'après-midi) ; vendredi 18, toute la journée.
    // Période de congés passée (juin 2025 → mai 2026) : 23 jours ouvrables pris en août 2025, et une demi-journée le 1er septembre.
    `INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","startsAfternoon","endsAtNoon","updatedAt") VALUES
      ('h1','eO','coA','OTHER','APPROVED','2026-12-17','2026-12-17',false,true,now()),
      ('h2','eO','coA','OTHER','APPROVED','2026-12-18','2026-12-18',false,false,now()),
      ('v1','eO','coA','VACATION','APPROVED','2025-08-04','2025-08-30',false,false,now()),
      ('v2','eO','coA','VACATION','APPROVED','2025-09-01','2025-09-01',false,true,now()),
      ('v3','eO','coA','VACATION','APPROVED','2026-09-07','2026-09-08',true,false,now())`,
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"toReplace","createdById","updatedAt") VALUES
      ('xb','coB','eB','2026-12-15T07:00:00Z','2026-12-15T16:00:00Z',60,'PUBLISHED',true,'uB',now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(() => db.$disconnect())

describe("proposer un remplacement", () => {
  let s1 = "", first = ""
  it("le salarié est prévenu ; rien ne change sur le créneau ; pas deux propositions en attente pour la même personne", async () => {
    s1 = await toReplace("2026-12-15", "08:00", "17:00")
    first = ok(await comfort.proposeShift(db, A, s1, "eO", now)).id
    assert.deepEqual(await shiftOf(s1), { employeeId: "eM", toReplace: true })
    assert.deepEqual(await notes("uO"), [{ title: "Un remplacement vous est proposé", link: "/planning/moi", companyId: "coA" }])
    refused(await comfort.proposeShift(db, A, s1, "eO", now), COMFORT_ERRORS.alreadyOffered)
    assert.deepEqual((await comfort.listMyShiftOffers(db, "coA", "eO", now)).map((o) => [o.id, o.day, o.startMinute, o.endMinute, o.workMinutes]), [[first, "2026-12-15", 480, 1020, 540]])
    assert.deepEqual(await comfort.listMyShiftOffers(db, "coA", "eM", now), [])
    assert.deepEqual(await comfort.listMyShiftOffers(db, "coB", "eO", now), [])
  })
  it("refus : titulaire lui-même, créneau non marqué, déjà commencé, salarié inconnu, autre société", async () => {
    refused(await comfort.proposeShift(db, A, s1, "eM", now), COMFORT_ERRORS.sameEmployee)
    const plain = ok(await svc.createShift(db, A, "eM", slot("2026-12-21", "08:00", "12:00"))).id
    refused(await comfort.proposeShift(db, A, plain, "eO", now), COMFORT_ERRORS.notToReplace)
    refused(await comfort.proposeShift(db, A, s1, "eA", new Date("2026-12-15T07:00:00Z")), COMFORT_ERRORS.started)
    refused(await comfort.proposeShift(db, A, s1, "eB", now), COMFORT_ERRORS.employee)
    refused(await comfort.proposeShift(db, B, s1, "eB", now), COMFORT_ERRORS.shift)
    refused(await comfort.proposeShift(db, A, "xb", "eO", now), COMFORT_ERRORS.shift)
  })
  it("seul le destinataire répond ; un refus laisse le créneau à remplacer et prévient le responsable", async () => {
    refused(await comfort.respondToShiftOffer(db, MAX, first, true, now), COMFORT_ERRORS.offer)
    refused(await comfort.respondToShiftOffer(db, BOB, first, true, now), COMFORT_ERRORS.offer)
    assert.deepEqual(ok(await comfort.respondToShiftOffer(db, ODA, first, false, now)), { accepted: false })
    assert.deepEqual(await shiftOf(s1), { employeeId: "eM", toReplace: true })
    assert.deepEqual(await offersOf(s1), [{ employeeId: "eO", status: "DECLINED" }])
    assert.deepEqual((await notes("uA")).at(-1), { title: "Remplacement refusé", link: "/planning-horaire/remplacements", companyId: "coA" })
    refused(await comfort.respondToShiftOffer(db, ODA, first, true, now), COMFORT_ERRORS.offer)
    const row = (await comfort.listReplacementsView(db, "coA", now)).rows.find((r) => r.id === s1)
    assert.deepEqual(row?.offers.map((o) => [o.employeeId, o.status]), [["eO", "DECLINED"]])
  })
  it("accepter : le créneau revient au salarié, les autres propositions tombent, le responsable est prévenu", async () => {
    const again = ok(await comfort.proposeShift(db, A, s1, "eO", now)).id
    ok(await comfort.proposeShift(db, A, s1, "eA", now))
    const row = (await comfort.listReplacementsView(db, "coA", now)).rows.find((r) => r.id === s1)
    assert.deepEqual(row?.offers.map((o) => [o.employeeId, o.status]).sort(), [["eA", "PENDING"], ["eO", "PENDING"]])
    assert.deepEqual(ok(await comfort.respondToShiftOffer(db, ODA, again, true, now)), { accepted: true })
    assert.deepEqual(await shiftOf(s1), { employeeId: "eO", toReplace: false })
    assert.deepEqual((await offersOf(s1)).map((o) => `${o.employeeId}:${o.status}`).sort(), ["eA:CANCELLED", "eO:ACCEPTED", "eO:DECLINED"])
    assert.deepEqual((await notes("uA")).at(-1), { title: "Remplacement accepté", link: "/planning-horaire", companyId: "coA" })
    assert.deepEqual(await comfort.listMyShiftOffers(db, "coA", "eA", now), [])
    refused(await comfort.respondToShiftOffer(db, ODA, again, true, now), COMFORT_ERRORS.offer)
  })
  it("accepter est recontrôlé : pris entre-temps sur ces heures, ou créneau déjà commencé → refusé, la proposition reste", async () => {
    const s2 = await toReplace("2026-12-16", "08:00", "12:00")
    const offer = ok(await comfort.proposeShift(db, A, s2, "eO", now)).id
    ok(await svc.createShift(db, A, "eO", slot("2026-12-16", "09:00", "11:00")))
    refused(await comfort.respondToShiftOffer(db, ODA, offer, true, now), COMFORT_ERRORS.busy)
    assert.deepEqual(await offersOf(s2), [{ employeeId: "eO", status: "PENDING" }])
    assert.deepEqual(await shiftOf(s2), { employeeId: "eM", toReplace: true })
    const s3 = await toReplace("2026-12-14", "08:00", "12:00")
    const late = ok(await comfort.proposeShift(db, A, s3, "eO", now)).id
    refused(await comfort.respondToShiftOffer(db, ODA, late, true, new Date("2026-12-14T09:00:00Z")), COMFORT_ERRORS.started)
    assert.deepEqual(await comfort.listMyShiftOffers(db, "coA", "eO", new Date("2026-12-14T09:00:00Z")).then((l) => l.map((o) => o.id)), [offer])
  })
  it("les propositions en attente tombent quand le créneau est confié, démarqué, modifié ; supprimé, elles partent avec lui", async () => {
    const confie = await toReplace("2026-12-22", "08:00", "12:00")
    ok(await comfort.proposeShift(db, A, confie, "eO", now))
    ok(await comfort.reassignShift(db, A, confie, "eA"))
    assert.deepEqual(await offersOf(confie), [{ employeeId: "eO", status: "CANCELLED" }])
    const demarque = await toReplace("2026-12-23", "08:00", "12:00")
    ok(await comfort.proposeShift(db, A, demarque, "eO", now))
    ok(await comfort.setShiftToReplace(db, A, demarque, false))
    assert.deepEqual(await offersOf(demarque), [{ employeeId: "eO", status: "CANCELLED" }])
    const modifie = await toReplace("2026-12-24", "08:00", "12:00")
    ok(await comfort.proposeShift(db, A, modifie, "eO", now))
    ok(await svc.updateShift(db, A, modifie, slot("2026-12-24", "13:00", "17:00")))
    assert.deepEqual(await offersOf(modifie), [{ employeeId: "eO", status: "CANCELLED" }])
    const retire = ok(await comfort.proposeShift(db, A, modifie, "eO", now)).id
    refused(await comfort.cancelShiftOffer(db, B, retire), COMFORT_ERRORS.offer)
    ok(await comfort.cancelShiftOffer(db, A, retire))
    refused(await comfort.cancelShiftOffer(db, A, retire), COMFORT_ERRORS.offer)
    ok(await comfort.proposeShift(db, A, modifie, "eO", now))
    ok(await svc.deleteShift(db, A, modifie))
    assert.deepEqual(await offersOf(modifie), [])
  })
})

describe("demi-journées", () => {
  it("le jour d'une demi-journée, le salarié peut recevoir un créneau ou une proposition ; une journée entière bloque toujours", async () => {
    ok(await svc.createShift(db, A, "eO", slot("2026-12-17", "14:00", "18:00")))
    refused(await svc.createShift(db, A, "eO", slot("2026-12-18", "14:00", "18:00")), HR_HOURS_ERRORS.absent)
    const half = await toReplace("2026-12-17", "18:30", "20:00")
    ok(await comfort.proposeShift(db, A, half, "eO", now))
    const full = await toReplace("2026-12-18", "08:00", "12:00")
    refused(await comfort.proposeShift(db, A, full, "eO", now), COMFORT_ERRORS.absent)
    refused(await comfort.reassignShift(db, A, full, "eO"), COMFORT_ERRORS.absent)
    const view = await svc.getWeekView(db, "coA", day("2026-12-14"))
    assert.deepEqual([view.halfAbsentDays.has("eO|2026-12-17"), view.absentDays.has("eO|2026-12-17"), view.absentDays.has("eO|2026-12-18"), view.halfAbsentDays.has("eO|2026-12-18")], [true, false, true, false])
  })
  it("la base refuse une seule journée coupée aux deux bouts", async () => {
    await rejects(db.$executeRawUnsafe(`INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","startsAfternoon","endsAtNoon","updatedAt") VALUES ('bad','eO','coA','OTHER','PENDING','2026-12-28','2026-12-28',true,true,now())`), /absences_half_day_single/)
    await db.$executeRawUnsafe(`INSERT INTO absences(id,"employeeId","companyId",type,status,"startDate","endDate","startsAfternoon","endsAtNoon","updatedAt") VALUES ('good','eO','coA','OTHER','PENDING','2026-12-28','2026-12-29',true,true,now())`)
  })
})

describe("report des jours non pris", () => {
  const today = day("2026-12-08")
  const vacation = { kind: "VACATION", enabled: true, countingMethod: "WORKING_DAYS_6", accrualPerMonth: "2,5", annualAllowance: "", annualCap: "30", periodStartMonth: "6", allowAnticipated: false }
  const oda = async () => (await leave.getEmployeeBalances(db, "coA", "eO", today)).find((b) => b.kind === "VACATION")
  it("sans règle enregistrée : aucun report ; la demi-journée de septembre 2026 compte 0,5 j", async () => {
    const b = await oda()
    // lundi 7 après-midi + mardi 8 septembre 2026 = 1,5 j
    assert.deepEqual([b?.carriedX100, b?.carryOverX100, b?.takenX100, b?.availableX100], [3000, 0, 150, 2850])
  })
  it("plafond de 5 j : reliquat de 6,5 j (30 − 23 − 0,5) limité à 5 ; plafond de 10 j : 6,5 j reportés ; journal et autre société intacts", async () => {
    ok(await leave.savePolicy(db, A, { ...vacation, carryOverCap: "5" }))
    let b = await oda()
    assert.deepEqual([b?.carryOverX100, b?.availableX100], [500, 3350])
    ok(await leave.savePolicy(db, A, { ...vacation, carryOverCap: "10" }))
    b = await oda()
    assert.deepEqual([b?.carryOverX100, b?.availableX100], [650, 3500])
    assert.equal((await leave.getPolicies(db, "coA"))[0].carryOverCapX100, 1000)
    assert.equal((await leave.getPolicies(db, "coB"))[0].carryOverCapX100, null)
    ok(await leave.savePolicy(db, A, { ...vacation, carryOverCap: "" }))
    assert.equal((await oda())?.carryOverX100, 0)
  })
  it("la base borne le plafond de report", async () => {
    await rejects(db.$executeRawUnsafe(`UPDATE leave_policies SET "carryOverCapX100" = -1 WHERE "companyId" = 'coA'`), /leave_policies_carry_over_bound/)
  })
})

describe("journal d'activité", () => {
  it("seulement la société du contexte et les entités des heures RH ; le plus récent d'abord ; auteur nommé", async () => {
    await db.$executeRawUnsafe(`INSERT INTO history_logs(id,"companyId","actorId",action,"entityType","entityId",detail) VALUES ('fx','coA','uA','CREATED','Invoice','i1','Facture créée'),('fb','coB','uB','CREATED','WorkShift','xb','Créneau ajouté (autre société)')`)
    const v = await listHrJournal(db, "coA", parseJournalFilter({}))
    assert.ok(v.total > 20)
    assert.equal(v.rows.length, Math.min(v.total, 50))
    assert.ok(v.rows.every((r) => r.entityType !== null && ALL_JOURNAL_TYPES.includes(r.entityType)))
    assert.ok(v.rows.every((r) => r.detail !== "Facture créée" && !r.detail.includes("autre société")))
    assert.deepEqual([...v.rows].sort((x, y) => y.at.getTime() - x.at.getTime()).map((r) => r.at.getTime()), v.rows.map((r) => r.at.getTime()))
    assert.ok(v.rows.some((r) => r.actor === "Ana Martin"))
    // sans nom saisi : l'adresse du compte
    assert.ok(v.rows.some((r) => r.actor === "o@x.test" || r.actor === "Oda Autre"))
    const other = await listHrJournal(db, "coB", parseJournalFilter({}))
    assert.deepEqual(other.rows.map((r) => r.detail), ["Créneau ajouté (autre société)"])
  })
  it("filtre par sujet et par dates ; pages de 50", async () => {
    const leaves = await listHrJournal(db, "coA", parseJournalFilter({ type: "conges" }))
    assert.equal(leaves.total, 3)
    assert.ok(leaves.rows.every((r) => r.entityType === "LeavePolicy"))
    const offers = await listHrJournal(db, "coA", parseJournalFilter({ type: "planning" }))
    assert.ok(offers.rows.some((r) => r.entityType === "ShiftOffer" && r.detail === "Remplacement accepté par le salarié"))
    assert.ok(offers.rows.filter((r) => r.entityType === "ShiftOffer").every((r) => !/Oda|Max|Ana/.test(r.detail)), "aucun nom de salarié dans les lignes des propositions")
    assert.equal((await listHrJournal(db, "coA", parseJournalFilter({ du: "2020-01-01", au: "2020-12-31" }))).total, 0)
    const all = await listHrJournal(db, "coA", parseJournalFilter({}))
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    assert.equal((await listHrJournal(db, "coA", parseJournalFilter({ du: yesterday, au: tomorrow }))).total, all.total)
    await db.$executeRawUnsafe(`INSERT INTO history_logs(id,"companyId","actorId",action,"entityType","entityId",detail,"createdAt") SELECT 'old' || g, 'coA', 'uA', 'UPDATED', 'EmployeeDeadline', 'd', 'Ancienne ligne ' || g, timestamp '2021-03-01' + g * interval '1 minute' FROM generate_series(1, 120) g`)
    const p1 = await listHrJournal(db, "coA", parseJournalFilter({ du: "2021-03-01", au: "2021-03-01" }))
    assert.deepEqual([p1.total, p1.pages, p1.page, p1.rows.length, p1.rows[0].detail], [120, 3, 1, 50, "Ancienne ligne 120"])
    const p3 = await listHrJournal(db, "coA", parseJournalFilter({ du: "2021-03-01", au: "2021-03-01", page: "3" }))
    assert.deepEqual([p3.page, p3.rows.length, p3.rows.at(-1)?.detail], [3, 20, "Ancienne ligne 1"])
    const beyond = await listHrJournal(db, "coA", parseJournalFilter({ du: "2021-03-01", au: "2021-03-01", page: "9" }))
    assert.equal(beyond.page, 3)
  })
})
