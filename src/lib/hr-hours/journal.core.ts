// Heures RH, lot 8 : journal d'activité du module — logique pure (aucune base, aucune session). Le journal lit les
// écritures déjà tracées par les lots 1 à 8 (HistoryLog) ; il n'écrit rien et ne montre que les entités des heures RH.
import { formatDay, parseDay } from "@/lib/hr-hours/hr-hours.core"

export const JOURNAL_GROUPS = {
  planning: { label: "Planning et contrats", types: ["WorkShift", "ShiftOffer", "EmployeeContract", "EmployeeContractSignature"] },
  conges: { label: "Congés", types: ["LeavePolicy", "LeaveAdjustment"] },
  presences: { label: "Présences et pointage", types: ["AttendanceDay", "TimeclockEvent", "KioskDevice", "EmployeeKioskPin", "EmployeeDeviceBadge"] },
  paie: { label: "Paie et acomptes", types: ["PayrollPeriod", "SalaryAdvance"] },
  salaries: { label: "Salariés, disponibilités, échéances", types: ["Employee", "EmployeeAvailability", "EmployeeDeadline", "HrDepartment"] },
  messagerie: { label: "Messagerie", types: ["StaffConversation"] },
} as const
export type JournalGroup = keyof typeof JOURNAL_GROUPS
export const JOURNAL_GROUP_KEYS = Object.keys(JOURNAL_GROUPS) as JournalGroup[]
export const ALL_JOURNAL_TYPES: readonly string[] = JOURNAL_GROUP_KEYS.flatMap((k) => [...JOURNAL_GROUPS[k].types])

export const ENTITY_LABEL: Record<string, string> = {
  WorkShift: "Créneau", ShiftOffer: "Proposition de remplacement", EmployeeContract: "Contrat", EmployeeContractSignature: "Signature (contrat, avenant ou attestation)",
  LeavePolicy: "Règle de congés", LeaveAdjustment: "Ajustement de solde",
  AttendanceDay: "Journée de présence", TimeclockEvent: "Pointage", KioskDevice: "Tablette", EmployeeKioskPin: "Code de pointage", EmployeeDeviceBadge: "Badge",
  PayrollPeriod: "Période de paie", SalaryAdvance: "Acompte",
  Employee: "Salarié", EmployeeAvailability: "Disponibilité", EmployeeDeadline: "Échéance", HrDepartment: "Service",
  StaffConversation: "Conversation",
}
export const ACTION_LABEL: Record<string, string> = { CREATED: "Création", UPDATED: "Modification", DELETED: "Suppression" }
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? "Action"
export const entityLabel = (t: string | null) => (t && ENTITY_LABEL[t]) || "Autre"

export const JOURNAL_PAGE_SIZE = 50
export const JOURNAL_MAX_PAGE = 200
export interface JournalFilter { group: JournalGroup | null; from: Date | null; to: Date | null; page: number }

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim().slice(0, 20) : "")
/** Filtres lus de l'adresse. Toute valeur inconnue est ignorée (jamais d'erreur) ; des dates inversées sont remises dans l'ordre. */
export function parseJournalFilter(params: Record<string, string | string[] | undefined>): JournalFilter {
  const g = one(params.type)
  const group = (JOURNAL_GROUP_KEYS as string[]).includes(g) ? (g as JournalGroup) : null
  let from = parseDay(one(params.du)), to = parseDay(one(params.au))
  if (from && to && from.getTime() > to.getTime()) [from, to] = [to, from]
  const p = /^\d{1,4}$/.test(one(params.page)) ? Number(one(params.page)) : 1
  return { group, from, to, page: Math.min(Math.max(1, p), JOURNAL_MAX_PAGE) }
}
export const journalTypes = (f: Pick<JournalFilter, "group">): readonly string[] => (f.group ? JOURNAL_GROUPS[f.group].types : ALL_JOURNAL_TYPES)
/** Adresse de la page du journal pour ces filtres (page 1 et filtres vides omis). */
export function journalHref(f: JournalFilter, page = f.page): string {
  const q = new URLSearchParams()
  if (f.group) q.set("type", f.group)
  if (f.from) q.set("du", formatDay(f.from))
  if (f.to) q.set("au", formatDay(f.to))
  if (page > 1) q.set("page", String(page))
  const s = q.toString()
  return `/planning-horaire/journal${s ? `?${s}` : ""}`
}
export const pageCount = (total: number) => Math.min(JOURNAL_MAX_PAGE, Math.max(1, Math.ceil(total / JOURNAL_PAGE_SIZE)))
