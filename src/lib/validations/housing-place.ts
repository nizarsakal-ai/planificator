import { z } from "zod"

export const HOUSING_PLACE_KINDS = ["UNKNOWN", "HOTEL", "APARTMENT", "HOUSE", "GITE", "OTHER"] as const

export const HOUSING_PLACE_KIND_LABELS: Record<(typeof HOUSING_PLACE_KINDS)[number], string> = {
  UNKNOWN: "Non précisé",
  HOTEL: "Hôtel",
  APARTMENT: "Appartement",
  HOUSE: "Maison",
  GITE: "Gîte",
  OTHER: "Autre",
}

const text = (max: number) =>
  z.string().trim().max(max, `${max} caractères maximum`).transform((v) => (v === "" ? null : v)).nullable()

const optionalInt = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null
      const n = Number(v)
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} : nombre entier entre ${min} et ${max}` })
        return z.NEVER
      }
      return n
    })

/** « oui » / « non » / « » (non précisé) → true / false / null. */
const triState = z.enum(["", "yes", "no"]).transform((v) => (v === "" ? null : v === "yes"))

/** Prix saisi en euros (« 65 », « 65,50 ») → centimes. */
const euros = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return null
    const n = Number(v.replace(",", ".").replace(/\s|€/g, ""))
    if (!Number.isFinite(n) || n < 0 || n > 100_000) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Prix par nuit : montant en euros invalide" })
      return z.NEVER
    }
    return Math.round(n * 100)
  })

export const updateHousingPlaceSchema = z.object({
  name: text(160),
  kind: z.enum(HOUSING_PLACE_KINDS),
  address: z.string().trim().min(1, "L'adresse est requise").max(300),
  city: text(120),
  zipCode: text(10),
  beds: optionalInt(0, 500, "Couchages"),
  bedrooms: optionalInt(0, 200, "Chambres"),
  singleBeds: optionalInt(0, 200, "Lits séparés"),
  doubleBeds: optionalInt(0, 200, "Lits doubles"),
  truckParking: triState,
  kitchen: triState,
  wifi: triState,
  nightlyPrice: euros,
  bookingUrl: text(500).refine((v) => v === null || /^https:\/\//i.test(v), "Le lien doit commencer par https://"),
  hostName: text(160),
  hostPhone: text(40),
  hostEmail: text(200).refine((v) => v === null || z.string().email().safeParse(v).success, "E-mail du loueur invalide"),
  supplierId: text(60),
  rating: optionalInt(1, 5, "Note"),
  ratingComment: text(1000),
  notes: text(2000),
})

/** Couchages : la valeur saisie, sinon lits séparés + 2 × lits doubles quand l'un des deux est connu. */
export function resolveBeds(beds: number | null, singleBeds: number | null, doubleBeds: number | null): number | null {
  if (beds !== null) return beds
  if (singleBeds === null && doubleBeds === null) return null
  return (singleBeds ?? 0) + 2 * (doubleBeds ?? 0)
}

export type UpdateHousingPlaceInput = z.infer<typeof updateHousingPlaceSchema>
