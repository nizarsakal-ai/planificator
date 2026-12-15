/**
 * Lot 20 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : l'inscription avec Google crée l'entreprise et son
 * administrateur seulement avec une intention valide et une adresse libre ; CGU tracées ; aucun mot de passe connu.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh auth_signup npm run test:auth-google-signup:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "@prisma/client"
import { googleSignInOrSignup, type SessionRefusal } from "@/lib/auth/session-user"
import { LEGAL_TERMS_VERSION } from "@/lib/legal/legal-documents"

const db = new PrismaClient()
const logged: SessionRefusal[] = []
const log = (r: SessionRefusal) => { logged.push(r) }
const intent = (companyName: string) => ({ companyName, termsVersion: LEGAL_TERMS_VERSION, exp: Math.floor(Date.now() / 1000) + 600 })

before(async () => {
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,active,"updatedAt") VALUES ('coA','A','btp-dupont',true,now())`)
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,role,"companyId",active,"updatedAt") VALUES ('uA','ana@exemple.fr','x','ADMIN','coA',true,now())`)
})
after(async () => { await db.$disconnect() })

describe("inscription avec Google", () => {
  it("adresse libre + intention : entreprise, administrateur, réglages et CGU tracées ; session ouverte", async () => {
    const u = await googleSignInOrSignup(db, { email: "Jean.Neuf@Exemple.FR", email_verified: true, name: "Jean  Neuf" }, intent("BTP Dupont"), log)
    assert.equal(u?.role, "ADMIN")
    const user = await db.user.findUniqueOrThrow({ where: { email: "jean.neuf@exemple.fr" }, include: { company: { include: { settings: true } } } })
    assert.deepEqual([user.name, user.company?.name, user.company?.slug, u?.companyId], ["Jean Neuf", "BTP Dupont", "btp-dupont-1", user.companyId])
    assert.ok(user.company?.settings)
    assert.equal(await bcrypt.compare("", user.password), false)
    const h = await db.historyLog.findFirstOrThrow({ where: { entityType: "TermsAcceptance", entityId: user.id } })
    assert.match(h.detail ?? "", /inscription avec Google/)
    assert.deepEqual([(h.newValue as { version: string; via: string }).version, (h.newValue as { via: string }).via], [LEGAL_TERMS_VERSION, "google"])
  })
  it("adresse déjà prise : connexion au compte existant, rien créé", async () => {
    const companies = await db.company.count()
    const u = await googleSignInOrSignup(db, { email: "ana@exemple.fr", email_verified: true }, intent("Doublon"), log)
    assert.equal(u?.id, "uA")
    assert.equal(await db.company.count(), companies)
  })
  it("sans intention, ou adresse non vérifiée : rien créé", async () => {
    const [users, companies] = [await db.user.count(), await db.company.count()]
    logged.length = 0
    assert.equal(await googleSignInOrSignup(db, { email: "autre@exemple.fr", email_verified: true }, null, log), null)
    assert.equal(await googleSignInOrSignup(db, { email: "autre@exemple.fr", email_verified: false }, intent("X SARL"), log), null)
    assert.deepEqual(logged, ["USER_NOT_FOUND", "GOOGLE_EMAIL_UNVERIFIED"])
    assert.deepEqual([await db.user.count(), await db.company.count()], [users, companies])
  })
})
