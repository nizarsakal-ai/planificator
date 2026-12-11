/**
 * Heures RH, lot 36 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : totaux de travail sur 12 semaines (heure de
 * Paris, changement d'heure d'octobre compris) bornés à la société et aux salariés demandés, puis alerte de moyenne.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot36 npm run test:hr-lot36:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { getWeekView } from "@/lib/hr-hours/hr-hours.service"
import { legalAlerts } from "@/lib/hr-hours/legal-limits.core"
import { workMinutesOverTwelveWeeks } from "@/lib/hr-hours/legal-limits.service"

const db = new PrismaClient()
const monday = new Date("2026-12-14T00:00:00Z")

before(async () => {
  // Léo : 12 semaines, du lundi au vendredi 9 h 12 par jour (552 min) = 46 h par semaine.
  const weeks = Array.from({ length: 12 }, (_, i) => new Date(Date.parse("2026-09-28T00:00:00Z") + i * 7 * 86_400_000))
  const rows: string[] = []
  weeks.forEach((w, i) => {
    for (let d = 0; d < 5; d++) {
      const day = new Date(w.getTime() + d * 86_400_000).toISOString().slice(0, 10)
      rows.push(`('l${i}_${d}','coA','eL','${day}T07:00:00Z','${day}T16:12:00Z',0,'PUBLISHED','uL',now())`)
    }
  })
  rows.push(
    // Inès : un créneau de 8 h dans la semaine affichée, pause 30 min → 450 min ; un autre juste avant la fenêtre
    // (dimanche 27 septembre 23 h, heure de Paris), non compté ; un autre lundi 28 septembre 0 h 30 (compté, 60 min).
    `('iWeek','coA','eI','2026-12-14T08:00:00Z','2026-12-14T16:00:00Z',30,'DRAFT','uI',now())`,
    `('iOut','coA','eI','2026-09-27T21:00:00Z','2026-09-27T21:59:00Z',0,'PUBLISHED','uI',now())`,
    `('iIn','coA','eI','2026-09-27T22:30:00Z','2026-09-27T23:30:00Z',0,'PUBLISHED','uI',now())`,
    // Après la semaine affichée : non compté.
    `('iNext','coA','eI','2026-12-21T08:00:00Z','2026-12-21T16:00:00Z',0,'DRAFT','uI',now())`,
    // Bob, autre société, et Max, non demandé.
    `('bWeek','coB','eB','2026-12-14T08:00:00Z','2026-12-14T20:00:00Z',0,'DRAFT','uB',now())`,
    `('mWeek','coA','eM','2026-12-14T08:00:00Z','2026-12-14T20:00:00Z',0,'DRAFT','uM',now())`,
  )
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now()),('uM','m@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),
      ('eB','uB','coB','Bob','Durand','EMPLOYEE',true,now(),now()),('eM','uM','coA','Max','Morel','EMPLOYEE',true,now(),now())`,
    `INSERT INTO work_shifts(id,"companyId","employeeId","startAt","endAt","breakMinutes",status,"createdById","updatedAt") VALUES ${rows.join(",")}`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("moyenne sur 12 semaines dans le planning", () => {
  it("totaux bornés (fenêtre, société, salariés demandés) puis alerte", async () => {
    const v = await getWeekView(db, "coA", monday)
    const totals = await workMinutesOverTwelveWeeks(db, "coA", ["eL", "eI", "eB"], monday, v.timeZone)
    assert.deepEqual([...totals.entries()].sort(), [["eI", 450 + 60], ["eL", 12 * 5 * 552]])
    assert.equal((await workMinutesOverTwelveWeeks(db, "coA", [], monday, v.timeZone)).size, 0)
    // Léo a aussi un créneau dans la semaine affichée (lundi 14) : il est regardé.
    const r = legalAlerts(v.shifts, [], undefined, totals)
    assert.deepEqual([...r.longAverage], [["eL", 46 * 60]])
  })
})
