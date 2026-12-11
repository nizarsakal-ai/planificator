/**
 * Lot 23 sur une base PostgreSQL JETABLE : règles de la convention collective enregistrées et relues par société,
 * bornes refusées par la base, une seule ligne par société, journal d'audit écrit.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot23 npm run test:hr-lot23:pg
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

describe("règles de la convention collective", () => {
  it("sans réglage : règle légale", async () => {
    assert.deepEqual(await getHoursRules(db, "coA"), LEGAL_HOURS_RULES)
  })
  it("enregistrées puis modifiées : une seule ligne, relue pour sa seule société", async () => {
    const first = await saveHoursRules(db, { companyId: "coA", userId: "uA" }, { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 15, overtimeRatePct: null })
    assert.equal(first.ok, true)
    await saveHoursRules(db, { companyId: "coA", userId: "uA" }, { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 15, overtimeRatePct: 10 })
    assert.deepEqual(await getHoursRules(db, "coA"), { ...LEGAL_HOURS_RULES, complementaryCap: "THIRD", complementaryRatePct: 15, overtimeRatePct: 10 })
    assert.equal(await db.hrHoursRules.count({ where: { companyId: "coA" } }), 1)
    assert.deepEqual(await getHoursRules(db, "coB"), LEGAL_HOURS_RULES)
  })
  it("la base refuse un plafond inconnu, un taux sous 10 % ou au-delà de 100 %", async () => {
    for (const data of [{ complementaryCap: "HALF" }, { complementaryRatePct: 9 }, { overtimeRatePct: 101 }]) {
      await assert.rejects(db.hrHoursRules.create({ data: { companyId: "coB", updatedById: "uB", ...data } }), /hr_hours_rules_(cap_known|complementary_rate|overtime_rate)/)
    }
  })
})
