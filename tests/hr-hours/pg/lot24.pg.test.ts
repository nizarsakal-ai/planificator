/**
 * Lot 24 sur une base PostgreSQL JETABLE : plage de nuit et jours fériés retenus enregistrés et relus par société,
 * bornes refusées par la base.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot24 npm run test:hr-lot24:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { LEGAL_HOURS_RULES } from "@/lib/hr-hours/hours-rules.core"
import { getHoursRules } from "@/lib/hr-hours/hours-rules.service"
import { saveHoursRules } from "@/lib/payroll-prep/payroll-detail.service"

const db = new PrismaClient()
before(async () => {
  for (const c of ["A", "B"]) {
    await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,active,"updatedAt") VALUES ('co${c}','${c}','${c.toLowerCase()}',true,now())`)
    await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId",active,"updatedAt") VALUES ('u${c}','${c.toLowerCase()}@exemple.fr','x','ADMIN','co${c}',true,now())`)
  }
})
after(async () => { await db.$disconnect() })

describe("plage de nuit et jours fériés de la convention", () => {
  it("enregistrés, relus pour leur seule société, puis remis à la règle légale", async () => {
    const conv = { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD" as const, complementaryRatePct: 25, nightStartMinute: 0, nightEndMinute: 360, holidayMask: 0b100_0000_0101 }
    assert.equal((await saveHoursRules(db, { companyId: "coA", userId: "uA" }, conv)).ok, true)
    assert.deepEqual(await getHoursRules(db, "coA"), conv)
    assert.deepEqual(await getHoursRules(db, "coB"), LEGAL_HOURS_RULES)
    await saveHoursRules(db, { companyId: "coA", userId: "uA" }, LEGAL_HOURS_RULES)
    assert.deepEqual(await getHoursRules(db, "coA"), LEGAL_HOURS_RULES)
    assert.equal(await db.hrHoursRules.count({ where: { companyId: "coA" } }), 1)
  })
  it("la base refuse une plage incomplète ou hors choix, et des jours fériés hors des 11 bits", async () => {
    for (const data of [{ nightStartMinute: 1260 }, { nightEndMinute: 360 }, { nightStartMinute: 1140, nightEndMinute: 360 }, { nightStartMinute: 1260, nightEndMinute: 480 }, { holidayMask: 2048 }, { holidayMask: -1 }]) {
      await assert.rejects(db.hrHoursRules.create({ data: { companyId: "coB", updatedById: "uB", ...data } }), /hr_hours_rules_(night_window|holiday_mask)/, JSON.stringify(data))
    }
    await db.hrHoursRules.create({ data: { companyId: "coB", updatedById: "uB", nightStartMinute: 1320, nightEndMinute: 420, holidayMask: 0 } })
    assert.deepEqual(await getHoursRules(db, "coB"), { ...LEGAL_HOURS_RULES, nightStartMinute: 1320, nightEndMinute: 420, holidayMask: 0 })
  })
})
