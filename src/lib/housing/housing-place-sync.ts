// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — rangement des séjours dans les lieux.
// Un seul mécanisme pour tous les chemins de création (formulaire, e-mails Booking, agent, n8n) :
// chaque séjour pas encore rangé est rattaché au lieu de même adresse, créé s'il n'existe pas.
// Appelé après la création d'un logement, à l'ouverture des pages Logements, et par le script de rattrapage.
// ═══════════════════════════════════════════════════════════════════════════

import { Prisma, type PrismaClient } from "@prisma/client"
import { buildHousingMatchKey, classifyPlaceMatch, cleanPropertyName, resolveArea, splitFrenchAddress, stayFitsPlace } from "./housing-place-key"

/** Nombre maximal de séjours rangés par appel (borne le travail fait à l'ouverture d'une page). */
export const HOUSING_SYNC_BATCH = 200

type Db = Pick<PrismaClient, "accommodation" | "housingPlace" | "pendingAccommodation" | "$transaction">

type LockedPlace = Prisma.HousingPlaceGetPayload<{ select: {
  id: true; address: true; city: true; zipCode: true; name: true; hostName: true; hostPhone: true
} }>

/** Relire la fiche dans la transaction de rattachement, sous verrou, avec cloisonnement par société. */
export async function lockHousingPlace(tx: Prisma.TransactionClient, companyId: string, placeId: string) {
  const [place] = await tx.$queryRaw<LockedPlace[]>`
    SELECT id, address, city, "zipCode", name, "hostName", "hostPhone" FROM "housing_places"
    WHERE id = ${placeId} AND "companyId" = ${companyId} FOR UPDATE
  `
  return place
}

export type HousingCursor = { createdAt: Date; id: string }

export interface HousingSyncResult {
  next?: HousingCursor
  linked: number
  createdPlaces: number
  skipped: number
  remaining: boolean
}

const clean = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null)

/** Efface les noms enregistrés avant le filtre (bouts de phrase des e-mails Booking, simple répétition de l'adresse). */
async function clearBadPlaceNames(db: Db, companyId: string) {
  const named = await db.housingPlace.findMany({
    where: { companyId, name: { not: null } },
    select: { id: true, name: true, address: true },
  })
  const bad = named.filter((p) => cleanPropertyName(p.name, p.address) === null).map((p) => p.id)
  if (bad.length) await db.housingPlace.updateMany({ where: { companyId, id: { in: bad } }, data: { name: null } })
}

export async function syncHousingPlaces(
  db: Db,
  companyId: string,
  { limit = HOUSING_SYNC_BATCH, after }: { limit?: number; after?: HousingCursor } = {},
): Promise<HousingSyncResult> {
  const stays = await db.accommodation.findMany({
    where: { companyId, housingPlaceId: null, ...(after && { OR: [
      { createdAt: { gt: after.createdAt } },
      { createdAt: after.createdAt, id: { gt: after.id } },
    ] }) },
    select: { id: true, createdAt: true, address: true, city: true, zipCode: true, contactName: true, contactPhone: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  })
  const remaining = stays.length > limit
  const batch = stays.slice(0, limit)
  const result: HousingSyncResult = { linked: 0, createdPlaces: 0, skipped: 0, remaining }
  if (!after) await clearBadPlaceNames(db, companyId)
  if (batch.length === 0) return result
  const last = batch[batch.length - 1]
  if (remaining) result.next = { createdAt: last.createdAt, id: last.id }

  // Nom de l'établissement connu par la réservation Booking confirmée (une seule requête pour le lot).
  const pendings = await db.pendingAccommodation.findMany({
    where: { companyId, accommodationId: { in: batch.map((s) => s.id) } },
    select: { accommodationId: true, propertyName: true },
  })
  const propertyNameByStay = new Map(pendings.map((p) => [p.accommodationId, clean(p.propertyName)]))

  for (const stay of batch) {
    const matchKey = buildHousingMatchKey(stay)
    if (!matchKey) { result.skipped++; continue }
    // Séjour aux données contradictoires (code postal illisible ou ambigu, adresse complète qui contredit la ville
    // ou le code postal) : ni rangement ni création de fiche, pour ne pas fabriquer un lieu incohérent (#442).
    if (!resolveArea(stay).consistent) { result.skipped++; continue }

    const name = cleanPropertyName(propertyNameByStay.get(stay.id), stay.address)
    const parts = splitFrenchAddress(stay)
    const { place, created } = await findOrCreatePlace(db, companyId, matchKey, {
      address: parts.street, city: parts.city, zipCode: parts.zipCode,
    })
    if (created) result.createdPlaces++

    // La clé peut être identique pour deux communes. L'adresse de la fiche peut aussi
    // avoir changé depuis sa lecture. Aucune coordonnée copiée avant la prise du lien.
    const linked = await db.$transaction(async (tx) => {
      const current = await lockHousingPlace(tx, companyId, place.id)
      if (!current || !stayFitsPlace(current, stay)) return false
      if (!created && classifyPlaceMatch(current, stay) !== "match") return false
      const { count } = await tx.accommodation.updateMany({
        where: { id: stay.id, companyId, housingPlaceId: null, address: stay.address, city: stay.city,
          zipCode: stay.zipCode, contactName: stay.contactName, contactPhone: stay.contactPhone },
        data: { housingPlaceId: current.id },
      })
      if (count !== 1) return false
      const fill: Prisma.HousingPlaceUpdateInput = {}
      if (!current.name && name) fill.name = name
      if (!current.hostName && clean(stay.contactName)) fill.hostName = clean(stay.contactName)
      if (!current.hostPhone && clean(stay.contactPhone)) fill.hostPhone = clean(stay.contactPhone)
      if (Object.keys(fill).length > 0) {
        await tx.housingPlace.update({ where: { id: current.id, companyId }, data: fill })
      }
      return true
    })
    if (linked) result.linked++
    else result.skipped++
  }
  return result
}

type PlaceSeed = { address: string; city: string | null; zipCode: string | null }

async function findOrCreatePlace(db: Db, companyId: string, matchKey: string, seed: PlaceSeed) {
  const select = { id: true } as const
  const existing = await db.housingPlace.findUnique({ where: { companyId_matchKey: { companyId, matchKey } }, select })
  if (existing) return { place: existing, created: false }
  try {
    const place = await db.housingPlace.create({ data: { companyId, matchKey, ...seed }, select })
    return { place, created: true }
  } catch (e) {
    // Deux rangements simultanés du même lieu : l'autre l'a créé, on le reprend.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const place = await db.housingPlace.findUniqueOrThrow({ where: { companyId_matchKey: { companyId, matchKey } }, select })
      return { place, created: false }
    }
    throw e
  }
}

/** Variante sûre pour les pages et actions : une erreur de rangement ne doit jamais empêcher d'afficher ou de créer un logement. */
export async function syncHousingPlacesSafely(db: Db, companyId: string): Promise<void> {
  try {
    await syncHousingPlaces(db, companyId)
  } catch (e) {
    console.error("[carnet-logements] rangement impossible", e instanceof Error ? e.message : "erreur inconnue")
  }
}
