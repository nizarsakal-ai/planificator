/** Règles d'annulation partagées entre l'écran et le serveur (aucun accès aux données). */
export const CANCEL_REASON_MAX = 500
/** Un chantier terminé ou archivé a eu lieu : il ne s'annule pas. */
const CANCELLABLE = ["PLANNED", "IN_PROGRESS", "EXTENDED", "DELAYED"] as const

export function canCancelWorksite(status: string): boolean {
  return (CANCELLABLE as readonly string[]).includes(status)
}

export const CANCELLED_WORKSITE_MESSAGE = "Ce chantier est annulé. Remettez-le en route avant de le modifier."
