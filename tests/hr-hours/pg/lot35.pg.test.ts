/**
 * Heures RH, lot 35 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : repos de 35 h et 7 jours travaillés calculés
 * sur la vraie semaine (bornes à l'heure de Paris), avec un créneau de nuit du dimanche d'avant qui déborde sur le lundi.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot35 npm run test:hr-lot35:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { getWeekView } from "@/lib/hr-hours/hr-hours.service"
import { legalAlerts, longestRestMinutes } from "@/lib/hr-hours/legal-limits.core"
import { shiftsJustBefore } from "@/lib/hr-hours/legal-limits.service"

const db = new PrismaClient()
const monday = new Date("2026-12-14T00:00:00Z")

before(async () => {
  const days = ["14", "15", "16", "17", "18", "19", "20"]
  // Heure de Paris = UTC + 1. Léo : 7 jours, 9 h – 12 h. Inès : lundi à samedi 8 h – 20 h (repos 28 h).
  // Max : dimanche d'avant 22 h → lundi 10 h, puis mardi à samedi 9 h – 17 h (repos du samedi 17 h au lundi 0 h : 31 h ;
  // sans le débordement, lundi 0 h → mardi 9 h ferait 33 h, sous 35 h aussi) ; dimanche 20 lui reste libre.
  const rows = [
    ...days.map((d) => `('l${d}','coA','eL','2026-12-${d}T08:00:00Z','2026-12-${d}T11:00:00Z',0,'DRAFT','uL',now())`),
    ...days.slice(0, 6).map((d) => `('i${d}','coA','eI','2026-12-${d}T07:00:00Z','2026-12-${d}T19:00:00Z',60,'DRAFT','uI',now())`),
    `('mPrev','coA','eM','2026-12-13T21:00:00Z','2026-12-14T09:00:00Z',0,'PUBLISHED','uM',now())`,
    ...days.slice(1, 6).map((d) => `('m${d}','coA','eM','2026-12-${d}T08:00:00Z','2026-12-${d}T16:00:00Z',0,'DRAFT','uM',now())`),
  ]
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uM','m@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),
      ('eM','uM','coA','Max','Morel','EMPLOYEE',true,now(),now())`,
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES ${rows.join(",")}`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("repos hebdomadaire dans le planning", () => {
  it("bornes de la semaine à l'heure de la société ; 7 jours et repos de 35 h signalés", async () => {
    const v = await getWeekView(db, "coA", monday)
    assert.equal(v.from.toISOString(), "2026-12-13T23:00:00.000Z")
    assert.equal(v.to.toISOString(), "2026-12-20T23:00:00.000Z")
    const prior = await shiftsJustBefore(db, "coA", v.employees.map((e) => e.id), v.from, v.timeZone)
    assert.deepEqual(prior.map((s) => s.id), ["mPrev"])
    const bounds = { fromMs: v.from.getTime(), toMs: v.to.getTime() }
    const r = legalAlerts(v.shifts, prior, bounds)
    assert.deepEqual([...r.sevenDays], ["eL"])
    assert.deepEqual([...r.noWeeklyRest].sort(), ["eI", "eL", "eM"])
    // Max : plus long repos du samedi 17 h au lundi suivant 0 h (31 h) ; le lundi, 10 h → mardi 9 h ne fait que 23 h.
    const max = [...prior, ...v.shifts].filter((s) => s.employeeId === "eM")
    assert.equal(longestRestMinutes(max, bounds), 31 * 60)
  })
})
