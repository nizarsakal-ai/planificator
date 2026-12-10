/**
 * Lot 21 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : un administrateur crée une entreprise supplémentaire ;
 * il y est administrateur, garde son entreprise d'origine et peut passer de l'une à l'autre.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh auth_companies npm run test:auth-my-companies:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { createAdditionalCompany } from "@/lib/auth/company-signup"
import { resolveCompanyAccess } from "@/lib/company-access"

const db = new PrismaClient()
const account = () => db.user.findUniqueOrThrow({ where: { id: "uA" }, include: { company: { select: { active: true } }, employeeProfiles: { include: { company: { select: { active: true } } } } } })

before(async () => {
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,active,"updatedAt") VALUES ('coA','Maison mère','filiale-sud',true,now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId",active,"updatedAt") VALUES ('uA','ana@exemple.fr','x','ADMIN','coA',true,now())`)
})
after(async () => { await db.$disconnect() })

describe("entreprise supplémentaire", () => {
  it("nouvelle entreprise, réglages, fiche ADMIN, CGU tracées ; compte d'origine inchangé", async () => {
    const { company, employee } = await createAdditionalCompany(db, { userId: "uA", companyName: "Filiale Sud", firstName: "Ana", lastName: "Martin" })
    assert.equal(company.slug, "filiale-sud-1")
    assert.deepEqual([employee.role, employee.companyId, employee.userId], ["ADMIN", company.id, "uA"])
    assert.ok(await db.companySettings.findUnique({ where: { companyId: company.id } }))
    const h = await db.historyLog.findFirstOrThrow({ where: { companyId: company.id, entityType: "TermsAcceptance" } })
    assert.equal((h.newValue as { via: string }).via, "account")
    const u = await db.user.findUniqueOrThrow({ where: { id: "uA" } })
    assert.deepEqual([u.companyId, u.role], ["coA", "ADMIN"])
  })
  it("le compte peut ouvrir l'une ou l'autre entreprise, en administrateur", async () => {
    const created = await db.company.findFirstOrThrow({ where: { name: "Filiale Sud" } })
    assert.deepEqual(resolveCompanyAccess(await account(), created.id), { companyId: created.id, role: "ADMIN" })
    assert.deepEqual(resolveCompanyAccess(await account(), "coA"), { companyId: "coA", role: "ADMIN" })
    assert.deepEqual(resolveCompanyAccess(await account(), "inconnue"), { companyId: "coA", role: "ADMIN" })
  })
})
