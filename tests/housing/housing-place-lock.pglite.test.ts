// Exécution locale du SQL de rattachement sur le schéma migré. La concurrence requiert aussi PostgreSQL natif.
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { test } from "node:test"
import { Prisma } from "@prisma/client"
import { lockHousingPlace } from "../../src/lib/housing/housing-place-sync"

test("rattachement dans une transaction : fiche de la bonne société uniquement", async () => {
  const dir = process.env.V3_PGLITE_DIR
  if (!dir) throw new Error("V3_PGLITE_DIR requis, moteur de test hors dépôt")
  const load = createRequire(join(dir, "package.json"))
  const pg = await load("@electric-sql/pglite").PGlite.create()
  try {
    for (const name of readdirSync("prisma/migrations").filter(n => n !== "migration_lock.toml").sort()) {
      await pg.exec(readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8"))
    }
    await pg.exec(`
      BEGIN;
      INSERT INTO companies (id, name, slug, "updatedAt") VALUES ('a', 'A', 'a', now()), ('b', 'B', 'b', now());
      INSERT INTO housing_places (id, "companyId", address, city, "zipCode", "matchKey", "updatedAt")
      VALUES ('p', 'a', '1 rue du Test', 'Ville A', '12345', '1 rue du test|12345', now());
    `)
    const tx = {
      async $queryRaw(parts: TemplateStringsArray, ...args: unknown[]) {
        const sql = Prisma.sql(parts, ...args)
        return (await pg.query(sql.text, sql.values)).rows
      },
    } as unknown as Prisma.TransactionClient
    assert.equal((await lockHousingPlace(tx, "a", "p"))?.city, "Ville A")
    assert.equal(await lockHousingPlace(tx, "b", "p"), undefined)
    assert.equal(await lockHousingPlace(tx, "a", "absent"), undefined)
    await pg.exec("ROLLBACK")
    assert.equal(await lockHousingPlace(tx, "a", "p"), undefined)
  } finally {
    await pg.close()
  }
})
