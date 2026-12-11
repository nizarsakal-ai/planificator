/**
 * Lot 19 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : la connexion Google retrouve un compte existant et lui
 * applique les mêmes contrôles que le mot de passe ; elle ne crée jamais de compte.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh auth_google npm run test:auth-google:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { googleSessionUser, type SessionRefusal } from "@/lib/auth/session-user"

const db = new PrismaClient()
const logged: SessionRefusal[] = []
const log = (r: SessionRefusal) => { logged.push(r) }
const g = (email: string, verified: unknown = true) => ({ email, email_verified: verified })

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,active,"updatedAt") VALUES ('coA','A','a',true,now()),('coOff','Fermée','off',false,now())`,
    `INSERT INTO users(id,email,password,role,"companyId",active,"updatedAt") VALUES
      ('uA','ana.martin@exemple.fr','x','ADMIN','coA',true,now()),
      ('uOff','parti@exemple.fr','x','EMPLOYEE','coA',false,now()),
      ('uClosed','ferme@exemple.fr','x','ADMIN','coOff',true,now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eC','uClosed','coOff','Cléo','Ferme','ADMIN',true,now())`,
  ]) await db.$executeRawUnsafe(q)
})
after(async () => { await db.$disconnect() })

describe("connexion Google", () => {
  it("adresse vérifiée d'un compte actif (casse ignorée) : utilisateur de session, dernière connexion notée", async () => {
    const u = await googleSessionUser(db, g("Ana.Martin@Exemple.FR"), log)
    assert.deepEqual([u?.id, u?.email, u?.name, u?.role, u?.companyId], ["uA", "ana.martin@exemple.fr", "Ana Martin", "ADMIN", "coA"])
    assert.ok((await db.user.findUniqueOrThrow({ where: { id: "uA" } })).lastLoginAt)
  })
  it("adresse non vérifiée par Google : refusée sans même chercher le compte", async () => {
    logged.length = 0
    assert.equal(await googleSessionUser(db, g("ana.martin@exemple.fr", false), log), null)
    assert.deepEqual(logged, ["GOOGLE_EMAIL_UNVERIFIED"])
  })
  it("aucun compte, compte inactif, société fermée : refusée ; aucun compte n'est créé", async () => {
    const before = await db.user.count()
    logged.length = 0
    assert.equal(await googleSessionUser(db, g("inconnu@exemple.fr"), log), null)
    assert.equal(await googleSessionUser(db, g("parti@exemple.fr"), log), null)
    assert.equal(await googleSessionUser(db, g("ferme@exemple.fr"), log), null)
    assert.deepEqual(logged, ["USER_NOT_FOUND", "USER_INACTIVE", "NO_ACTIVE_COMPANY_ACCESS"])
    assert.equal(await db.user.count(), before)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: "uOff" } })).lastLoginAt, null)
  })
})
