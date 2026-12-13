/**
 * Carnet des logements — rattrapage : range dans le carnet tous les séjours déjà enregistrés.
 *
 * Préconditions :
 * - migration 20261226090000_housing_places appliquée ;
 * - `DATABASE_URL` obligatoire (jamais affiché).
 *
 * Rejouable sans risque : seuls les séjours pas encore rangés sont traités, rien n'est écrasé.
 * Même mécanisme que celui de l'application (src/lib/housing/housing-place-sync.ts).
 *
 * Usage :
 *   DATABASE_URL="..." npx tsx scripts/housing-places-backfill.ts
 */
import { PrismaClient } from "@prisma/client"
import { syncHousingPlaces } from "../src/lib/housing/housing-place-sync"

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL manquant.")
    return 1
  }
  const prisma = new PrismaClient()
  try {
    const companies = await prisma.company.findMany({ select: { id: true } })
    let linked = 0, created = 0, skipped = 0
    for (const { id } of companies) {
      // Les séjours sans adresse exploitable restent non rangés : on s'arrête dès qu'un lot ne range plus rien.
      for (;;) {
        const r = await syncHousingPlaces(prisma, id)
        linked += r.linked; created += r.createdPlaces; skipped += r.skipped
        if (!r.remaining || r.linked === 0) break
      }
    }
    console.log(`[carnet-logements] ${companies.length} entreprise(s) · ${linked} séjour(s) rangé(s) · ${created} lieu(x) créé(s) · ${skipped} sans adresse exploitable`)
    return 0
  } catch (e) {
    console.error("[carnet-logements] échec :", e instanceof Error ? e.message : "erreur inconnue")
    return 1
  } finally {
    await prisma.$disconnect()
  }
}

main().then((code) => process.exit(code))
