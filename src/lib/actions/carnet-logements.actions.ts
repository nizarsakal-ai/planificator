"use server"

import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { buildHousingMatchKey } from "@/lib/housing/housing-place-key"
import { resolveBeds, updateHousingPlaceSchema } from "@/lib/validations/housing-place"
import { parseRating } from "@/lib/housing/housing-to-rate"

async function requireCarnetAdmin() {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) throw new Error("Accès refusé")
  if (!session.user.companyId) throw new Error("Entreprise introuvable")
  return session.user
}

const FIELDS = [
  "name", "kind", "address", "city", "zipCode", "beds", "bedrooms", "singleBeds", "doubleBeds", "truckParking", "kitchen", "wifi",
  "nightlyPrice", "bookingUrl", "hostName", "hostPhone", "hostEmail", "supplierId", "rating", "ratingComment", "notes",
] as const

/** Met à jour la fiche d'un lieu du carnet. L'adresse peut être corrigée ; la clé de rapprochement reste celle d'origine. */
export async function updateHousingPlace(id: string, formData: FormData) {
  const user = await requireCarnetAdmin()
  const companyId = user.companyId!

  const raw = Object.fromEntries(FIELDS.map((f) => [f, String(formData.get(f) ?? "")]))
  const parsed = updateHousingPlaceSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }
  const { nightlyPrice, supplierId, ...data } = parsed.data

  const place = await prisma.housingPlace.findFirst({ where: { id, companyId }, select: { id: true } })
  if (!place) return { error: "Logement introuvable dans le carnet." }

  if (supplierId) {
    const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, companyId }, select: { id: true } })
    if (!supplier) return { error: "Fournisseur introuvable." }
  }

  await prisma.housingPlace.updateMany({
    where: { id, companyId },
    data: { ...data, beds: resolveBeds(data.beds, data.singleBeds, data.doubleBeds), nightlyPriceCents: nightlyPrice, supplierId },
  })

  revalidatePath("/logements/carnet")
  revalidatePath(`/logements/carnet/${id}`)
  return { success: true }
}

/** Note (1 à 5) donnée à un lieu du carnet depuis la page Logements. Ne touche à rien d'autre. */
export async function rateHousingPlace(id: string, rating: number) {
  const user = await requireCarnetAdmin()
  const value = parseRating(rating)
  if (value === null) return { error: "Note invalide." }
  const res = await prisma.housingPlace.updateMany({ where: { id, companyId: user.companyId! }, data: { rating: value } })
  if (res.count === 0) return { error: "Logement introuvable dans le carnet." }
  revalidatePath("/logements")
  revalidatePath("/logements/carnet")
  revalidatePath(`/logements/carnet/${id}`)
  return { success: true }
}

/**
 * Ajoute à la main un lieu au carnet. La clé de rapprochement est calculée comme pour les séjours :
 * les prochains séjours réservés à cette adresse seront rangés sur cette fiche. Rien d'autre n'est modifié.
 */
export async function createHousingPlace(
  formData: FormData,
): Promise<{ id: string } | { error: string; existingId?: string }> {
  const user = await requireCarnetAdmin()
  const companyId = user.companyId!

  const raw = Object.fromEntries(FIELDS.map((f) => [f, String(formData.get(f) ?? "")]))
  const parsed = updateHousingPlaceSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }
  const { nightlyPrice, supplierId, ...data } = parsed.data

  const matchKey = buildHousingMatchKey({ address: data.address, city: data.city, zipCode: data.zipCode })
  if (!matchKey) return { error: "L'adresse est requise." }

  const existing = await prisma.housingPlace.findFirst({ where: { companyId, matchKey }, select: { id: true } })
  if (existing) return { error: "Ce logement est déjà dans le carnet : sa fiche s'ouvre.", existingId: existing.id }

  if (supplierId) {
    const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, companyId }, select: { id: true } })
    if (!supplier) return { error: "Fournisseur introuvable." }
  }

  try {
    const place = await prisma.housingPlace.create({
      data: {
        ...data,
        companyId,
        matchKey,
        beds: resolveBeds(data.beds, data.singleBeds, data.doubleBeds),
        nightlyPriceCents: nightlyPrice,
        supplierId,
      },
      select: { id: true },
    })
    revalidatePath("/logements/carnet")
    return { id: place.id }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.housingPlace.findFirst({ where: { companyId, matchKey }, select: { id: true } })
      return { error: "Ce logement est déjà dans le carnet : sa fiche s'ouvre.", existingId: again?.id }
    }
    throw e
  }
}
