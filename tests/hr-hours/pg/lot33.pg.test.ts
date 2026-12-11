/**
 * Heures RH, lot 33 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : plages de disponibilité lues pour le planning,
 * par salarié, bornées à la société de la session et aux salariés demandés.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot33 npm run test:hr-lot33:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { availabilityByEmployee } from "@/lib/hr-hours/comfort.service"
import { outsideAvailability } from "@/lib/hr-hours/comfort.core"

const db = new PrismaClient()

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),
      ('eB','uB','coB','Bob','Durand','EMPLOYEE',true,now(),now())`,
    `INSERT INTO employee_availabilities(id,"companyId","employeeId",weekday,"startMinute","endMinute","updatedById") VALUES
      ('a1','coA','eL',1,480,1020,'uL'),('a2','coA','eL',2,480,720,'uL'),('a3','coB','eB',1,0,1440,'uB')`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("plages pour le planning", () => {
  it("par salarié, société de la session, salariés demandés seulement", async () => {
    const m = await availabilityByEmployee(db, "coA", ["eL", "eI", "eB"])
    assert.deepEqual([...m.keys()], ["eL"])
    assert.equal(m.get("eL")?.length, 2)
    assert.equal((await availabilityByEmployee(db, "coA", [])).size, 0)
    // Lundi 14/12/2026 : 9 h – 12 h couvert ; 18 h – 20 h hors disponibilités ; Inès (rien déclaré) jamais signalée.
    assert.equal(outsideAvailability(m.get("eL") ?? [], "2026-12-14", 540, 180), false)
    assert.equal(outsideAvailability(m.get("eL") ?? [], "2026-12-14", 1080, 120), true)
    assert.equal(outsideAvailability(m.get("eI") ?? [], "2026-12-14", 1080, 120), false)
  })
})
