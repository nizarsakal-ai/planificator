// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — rangement des séjours dans les lieux.
// Un seul mécanisme pour tous les chemins de création (formulaire, e-mails Booking, agent, n8n) :
// chaque séjour pas encore rangé est rattaché au lieu de même adresse, créé s'il n'existe pas.
// Appelé après la création d'un logement, à l'ouverture des pages Logements, et par le script de rattrapage.
// ═══════════════════════════════════════════════════════════════════════════

import { Prisma, type PrismaClient } from "@prisma/client"
import { buildHousingMatchKey, cleanPropertyName, splitFrenchAddress } from "./housing-place-key"

/** Nombre maximal de séjours rangés par appel (borne le travail fait à l'ouverture d'une page). */
export const HOUSING_SYNC_BATCH = 200

type Db = Pick<PrismaClient, "accommodation" | "housingPlace" | "pendingAccommodation">

export interface HousingSyncResult {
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
  { limit = HOUSING_SYNC_BATCH }: { limit?: number } = {},
): Promise<HousingSyncResult> {
  const stays = await db.accommodation.findMany({
    where: { companyId, housingPlaceId: null },
    select: { id: true, address: true, city: true, zipCode: true, contactName: true, contactPhone: true },
    orderBy: { createdAt: "asc" },
    take: limit + 1,
  })
  const remaining = stays.length > limit
  const batch = stays.slice(0, limit)
  const result: HousingSyncResult = { linked: 0, createdPlaces: 0, skipped: 0, remaining }
  await clearBadPlaceNames(db, companyId)
  if (batch.length === 0) return result

  // Nom de l'établissement connu par la réservation Booking confirmée (une seule requête pour le lot).
  const pendings = await db.pendingAccommodation.findMany({
    where: { companyId, accommodationId: { in: batch.map((s) => s.id) } },
    select: { accommodationId: true, propertyName: true },
  })
  const propertyNameByStay = new Map(pendings.map((p) => [p.accommodationId, clean(p.propertyName)]))

  for (const stay of batch) {
    const matchKey = buildHousingMatchKey(stay)
    if (!matchKey) { result.skipped++; continue }

    const name = cleanPropertyName(propertyNameByStay.get(stay.id), stay.address)
    const parts = splitFrenchAddress(stay)
    const { place, created } = await findOrCreatePlace(db, companyId, matchKey, {
      name,
      address: parts.street,
      city: parts.city,
      zipCode: parts.zipCode,
      hostName: clean(stay.contactName),
      hostPhone: clean(stay.contactPhone),
    })
    if (created) result.createdPlaces++

    // Compléter un lieu existant sans jamais écraser ce qui a été saisi à la main.
    const fill: Prisma.HousingPlaceUpdateInput = {}
    if (!place.name && name) fill.name = name
    if (!place.hostName && clean(stay.contactName)) fill.hostName = clean(stay.contactName)
    if (!place.hostPhone && clean(stay.contactPhone)) fill.hostPhone = clean(stay.contactPhone)
    if (!created && Object.keys(fill).length > 0) {
      await db.housingPlace.update({ where: { id: place.id }, data: fill })
    }

    const linked = await db.accommodation.updateMany({
      where: { id: stay.id, companyId, housingPlaceId: null },
      data: { housingPlaceId: place.id },
    })
    result.linked += linked.count
  }
  return result
}

type PlaceSeed = {
  name: string | null
  address: string
  city: string | null
  zipCode: string | null
  hostName: string | null
  hostPhone: string | null
}

async function findOrCreatePlace(db: Db, companyId: string, matchKey: string, seed: PlaceSeed) {
  const select = { id: true, name: true, hostName: true, hostPhone: true } as const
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
