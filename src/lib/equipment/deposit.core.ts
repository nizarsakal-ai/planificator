/**
 * Cautions du matériel : règles pures. Une caution est portée par une réservation (montant `depositCents`).
 * À recevoir → détenue → soldée (rendue en entier, ou en partie retenue avec un motif).
 * Elle est « à rendre » dès que le matériel est rentré ou que la réservation est annulée.
 * Rien n'est facturé, remboursé ni comptabilisé ici : c'est un suivi, la décision reste au gestionnaire.
 */
import type { BookingStatus, Plan } from "./equipment.core"

export const DEPOSIT_METHODS = { CHECK: "Chèque", CARD: "Empreinte de carte", TRANSFER: "Virement", CASH: "Espèces" } as const
export type DepositMethod = keyof typeof DEPOSIT_METHODS
export const DEPOSIT_REASON_MAX = 500

export interface DepositFields {
  status: BookingStatus
  depositCents: number | null
  depositReceivedOn: Date | null
  depositSettledOn: Date | null
  depositRetainedCents: number | null
}
export type DepositState = "TO_RETURN" | "TO_RECEIVE" | "HELD" | "RETURNED" | "RETAINED"
export const DEPOSIT_STATE_LABEL: Record<DepositState, string> = {
  TO_RETURN: "À rendre", TO_RECEIVE: "À recevoir", HELD: "Détenue", RETURNED: "Rendue", RETAINED: "Retenue",
}

/** null : pas de caution à suivre (aucun montant, ou jamais reçue alors que la réservation est finie). */
export function depositState(b: DepositFields): DepositState | null {
  if (!b.depositCents || b.depositCents <= 0) return null
  const over = b.status === "RETURNED" || b.status === "CANCELLED"
  if (b.depositSettledOn) return (b.depositRetainedCents ?? 0) > 0 ? "RETAINED" : "RETURNED"
  if (b.depositReceivedOn) return over ? "TO_RETURN" : "HELD"
  return over ? null : "TO_RECEIVE"
}

const ok = <T>(value: T): Plan<T> => ({ ok: true, value })
const ko = <T = never>(error: string): Plan<T> => ({ ok: false, error })

export function planDepositAmount(b: DepositFields, cents: number | null): Plan<number | null> {
  if (b.depositReceivedOn) return ko("La caution est déjà reçue : son montant ne change plus.")
  if (b.status === "RETURNED" || b.status === "CANCELLED") return ko("La réservation est terminée.")
  if (cents !== null && (!Number.isSafeInteger(cents) || cents <= 0)) return ko("Montant de caution invalide.")
  return ok(cents)
}

export function planDepositReceive(b: DepositFields, method: string, on: Date, today: Date): Plan<{ method: DepositMethod; on: Date }> {
  if (depositState(b) !== "TO_RECEIVE") return ko("Cette caution n'est pas à recevoir.")
  if (!Object.prototype.hasOwnProperty.call(DEPOSIT_METHODS, method)) return ko("Choisissez comment la caution est reçue.")
  if (on > today) return ko("La date ne peut pas être dans le futur.")
  return ok({ method: method as DepositMethod, on })
}

export function planDepositSettle(b: DepositFields, input: { retainedCents: number; reason: string; on: Date }, today: Date): Plan<{ retainedCents: number; reason: string | null; on: Date }> {
  if (b.depositSettledOn) return ko("Cette caution est déjà soldée.")
  if (!b.depositReceivedOn || !b.depositCents) return ko("Cette caution n'a pas été reçue.")
  if (b.status === "CHECKED_OUT") return ko("Le matériel est encore sorti : enregistrez d'abord son retour.")
  if (input.on > today) return ko("La date ne peut pas être dans le futur.")
  if (input.on < b.depositReceivedOn) return ko("La date précède la réception de la caution.")
  if (!Number.isSafeInteger(input.retainedCents) || input.retainedCents < 0 || input.retainedCents > b.depositCents) return ko("Le montant retenu doit être compris entre 0 et la caution.")
  const reason = input.reason.trim()
  if (input.retainedCents > 0 && !reason) return ko("Indiquez pourquoi une partie de la caution est retenue.")
  if (reason.length > DEPOSIT_REASON_MAX) return ko("Motif trop long.")
  return ok({ retainedCents: input.retainedCents, reason: input.retainedCents > 0 ? reason : null, on: input.on })
}
