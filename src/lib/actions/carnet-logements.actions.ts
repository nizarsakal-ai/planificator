"use server"

import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { resolveBeds, updateHousingPlaceSchema } from "@/lib/validations/housing-place"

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
