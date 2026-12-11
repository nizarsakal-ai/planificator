import { z } from "zod"

/**
 * Règle unique pour les strings optionnelles du formulaire Absence :
 * - string non vide → conserver (trim)
 * - null / "" / undefined → undefined
 * - jamais `null` dans le payload validé
 */
export function emptyToUndefined(value: unknown): unknown {
  if (value === null || value === undefined) return undefined
  if (typeof value === "string" && value.trim() === "") return undefined
  return value
}

/**
 * Champ FormData → string | undefined (jamais null).
 * Accepte uniquement string ; File / Blob / autre → undefined
 * (les champs obligatoires sont ensuite rejetés par Zod).
 */
export function formDataString(
  formData: FormData,
  key: string
): string | undefined {
  const value = formData.get(key)
  if (value === null || value === undefined) return undefined
  if (typeof value !== "string") return undefined
  return value.trim() === "" ? undefined : value
}

const optionalReasonSchema = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional()
)

export const createAbsenceSchema = z
  .object({
    employeeId: z.string().min(1, "L'employé est requis"),
    type: z.enum(["VACATION", "SICK", "UNPAID", "TRAINING", "OTHER", "RTT", "COMP_REST"], {
      errorMap: () => ({ message: "Type d'absence invalide" }),
    }),
    startDate: z.string().min(1, "La date de début est requise"),
    endDate: z.string().min(1, "La date de fin est requise"),
    reason: optionalReasonSchema,
    // Heures RH, lot 8 : demi-journées (le premier jour ne compte que l'après-midi ; le dernier que le matin).
    startsAfternoon: z.boolean().optional(),
    endsAtNoon: z.boolean().optional(),
  })
  .refine((d) => new Date(d.endDate) >= new Date(d.startDate), {
    message: "La date de fin doit être après la date de début",
    path: ["endDate"],
  })
  .refine((d) => !(d.startsAfternoon && d.endsAtNoon && d.startDate === d.endDate), {
    message: "Sur une seule journée, choisissez le matin ou l'après-midi, pas les deux.",
    path: ["endsAtNoon"],
  })

export type CreateAbsenceInput = z.infer<typeof createAbsenceSchema>

/** Valeurs brutes avant validation Zod (strings déjà normalisées ou absentes). */
export type CreateAbsenceRawInput = {
  employeeId?: string
  type?: string
  startDate?: string
  endDate?: string
  reason?: string
  startsAfternoon?: boolean
  endsAtNoon?: boolean
}

/**
 * Point d’entrée unique de validation Absences create / demander.
 * Aucune action ne doit appeler `createAbsenceSchema.safeParse` en parallèle.
 */
export function parseCreateAbsenceInput(input: CreateAbsenceRawInput) {
  return createAbsenceSchema.safeParse({
    employeeId: emptyToUndefined(input.employeeId),
    type: emptyToUndefined(input.type),
    startDate: emptyToUndefined(input.startDate),
    endDate: emptyToUndefined(input.endDate),
    reason: emptyToUndefined(input.reason),
    ...(input.startsAfternoon === true ? { startsAfternoon: true } : {}),
    ...(input.endsAtNoon === true ? { endsAtNoon: true } : {}),
  })
}

/** Adaptateur FormData → contrat partagé. */
export function parseCreateAbsenceFormData(formData: FormData) {
  return parseCreateAbsenceInput({
    employeeId: formDataString(formData, "employeeId"),
    type: formDataString(formData, "type"),
    startDate: formDataString(formData, "startDate"),
    endDate: formDataString(formData, "endDate"),
    reason: formDataString(formData, "reason"),
    startsAfternoon: formData.get("startsAfternoon") === "oui",
    endsAtNoon: formData.get("endsAtNoon") === "oui",
  })
}

/**
 * Sérialise un CreateAbsenceInput vers FormData sans jamais écrire null.
 * Les champs optionnels absents / vides sont omis (→ undefined côté serveur).
 */
export function appendCreateAbsenceFormData(
  formData: FormData,
  data: CreateAbsenceInput
): void {
  formData.set("employeeId", data.employeeId)
  formData.set("type", data.type)
  formData.set("startDate", data.startDate)
  formData.set("endDate", data.endDate)
  if (data.reason !== undefined && data.reason.trim() !== "") {
    formData.set("reason", data.reason.trim())
  }
  if (data.startsAfternoon) formData.set("startsAfternoon", "oui")
  if (data.endsAtNoon) formData.set("endsAtNoon", "oui")
}

/** Heures RH, lot 8 : demi-journées à enregistrer (toujours deux booléens). */
export function halfDaysOf(input: CreateAbsenceInput): { startsAfternoon: boolean; endsAtNoon: boolean } {
  return { startsAfternoon: input.startsAfternoon === true, endsAtNoon: input.endsAtNoon === true }
}

/** Données prêtes pour `prisma.absence.create` (reason DB nullable). */
export type AbsencePersistenceData = {
  employeeId: string
  type: CreateAbsenceInput["type"]
  startDate: Date
  endDate: Date
  reason: string | null
}

/**
 * Mapper local Absences : contrat validé → persistance Prisma.
 * reason string → string ; reason undefined → null.
 */
export function toAbsencePersistenceData(
  input: CreateAbsenceInput
): AbsencePersistenceData {
  return {
    employeeId: input.employeeId,
    type: input.type,
    startDate: new Date(input.startDate),
    endDate: new Date(input.endDate),
    reason: input.reason === undefined ? null : input.reason,
  }
}
