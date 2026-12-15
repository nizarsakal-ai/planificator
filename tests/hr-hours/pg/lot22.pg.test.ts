/**
 * Lot 22 sur une base PostgreSQL JETABLE : la liste fermée des éléments d'export accepte la part des complémentaires
 * à 25 % et refuse toujours un élément inconnu ; les anciens codes restent valides.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_lot22 npm run test:hr-lot22:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { PAYROLL_ELEMENTS } from "@/lib/payroll-prep/payroll-detail.core"

const db = new PrismaClient()
before(async () => {
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,active,"updatedAt") VALUES ('coA','A','a',true,now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId",active,"updatedAt") VALUES ('uA','a@exemple.fr','x','ADMIN','coA',true,now())`)
})
after(async () => { await db.$disconnect() })

describe("éléments d'export de paie", () => {
  it("chaque élément du code est accepté en base, dont COMPLEMENTARY_25", async () => {
    for (const [i, element] of PAYROLL_ELEMENTS.entries()) await db.payrollExportCode.create({ data: { companyId: "coA", element, exportCode: `C${i}`, updatedById: "uA" } })
    assert.equal(await db.payrollExportCode.count({ where: { companyId: "coA" } }), PAYROLL_ELEMENTS.length)
  })
  it("un élément inconnu est refusé par la contrainte", async () => {
    await assert.rejects(db.payrollExportCode.create({ data: { companyId: "coA", element: "COMPLEMENTARY_50", exportCode: "X", updatedById: "uA" } }), /payroll_export_codes_element_known/)
  })
})
