/**
 * Heures RH, lot 34 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : créneaux de juste avant la semaine lus pour
 * mesurer le repos du lundi, bornés à la société et aux salariés demandés ; alertes calculées sur la vraie semaine.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot34 npm run test:hr-lot34:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { getWeekView } from "@/lib/hr-hours/hr-hours.service"
import { legalAlerts } from "@/lib/hr-hours/legal-limits.core"
import { shiftsJustBefore } from "@/lib/hr-hours/legal-limits.service"

const db = new PrismaClient()
const monday = new Date("2026-12-14T00:00:00Z")

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),
      ('eB','uB','coB','Bob','Durand','EMPLOYEE',true,now(),now())`,
    // Heure de Paris = UTC + 1 en décembre. Léo : dimanche 14 h – 22 h 30, puis lundi 7 h (8 h 30 de repos) ;
    // lundi 7 h – 12 h et 13 h – 19 h (11 h de travail). Inès : dimanche matin seulement, trop tôt pour compter ;
    // lundi 9 h – 17 h. Bob, autre société : dimanche soir, jamais lu pour la société A.
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES
      ('lSun','coA','eL','2026-12-13T13:00:00Z','2026-12-13T21:30:00Z',30,'PUBLISHED','uL',now()),
      ('lSat','coA','eL','2026-12-12T07:00:00Z','2026-12-12T15:00:00Z',0,'PUBLISHED','uL',now()),
      ('lMon1','coA','eL','2026-12-14T06:00:00Z','2026-12-14T11:00:00Z',0,'DRAFT','uL',now()),
      ('lMon2','coA','eL','2026-12-14T12:00:00Z','2026-12-14T18:00:00Z',0,'DRAFT','uL',now()),
      ('iSun','coA','eI','2026-12-13T07:00:00Z','2026-12-13T11:00:00Z',0,'PUBLISHED','uI',now()),
      ('iMon','coA','eI','2026-12-14T08:00:00Z','2026-12-14T16:00:00Z',0,'DRAFT','uI',now()),
      ('bSun','coB','eB','2026-12-13T14:00:00Z','2026-12-13T22:00:00Z',0,'PUBLISHED','uB',now())`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("limites légales dans le planning", () => {
  it("seuls les créneaux finissant moins de 11 h avant la semaine, société et salariés demandés", async () => {
    const v = await getWeekView(db, "coA", monday)
    const prior = await shiftsJustBefore(db, "coA", ["eL", "eI", "eB"], v.from, v.timeZone)
    assert.deepEqual(prior.map((s) => s.id), ["lSun"])
    assert.equal(prior[0].day, "2026-12-13")
    assert.equal(prior[0].workMinutes, 480)
    assert.deepEqual(await shiftsJustBefore(db, "coA", [], v.from, v.timeZone), [])
    const r = legalAlerts(v.shifts, prior)
    assert.deepEqual([...r.shortRest], ["lMon1"])
    assert.deepEqual([...r.longDay].sort(), ["lMon1", "lMon2"])
    assert.equal(r.longWeek.size, 0)
  })
})
