/**
 * Archivage automatique d'un chantier terminé (cron `/api/cron/chantiers`).
 *
 * Un chantier archivé refuse l'ajout de photos d'engins : il doit donc rester « terminé » assez longtemps pour que
 * les photos soient déposées et envoyées au client. Marge minimale : 15 jours après la fin, quel que soit le réglage
 * `CompanySettings.archiveDelayHours` (48 h par défaut en base, jamais exposé dans l'interface). Un réglage plus long
 * est respecté. Fonctions pures.
 */
export const WORKSITE_ARCHIVE_MIN_DELAY_HOURS = 15 * 24

/** Délai effectif en heures : le réglage de la société, sans jamais descendre sous la marge minimale. */
export function effectiveArchiveDelayHours(companyDelayHours: number | null | undefined): number {
  const configured = typeof companyDelayHours === "number" && Number.isFinite(companyDelayHours) ? companyDelayHours : 0
  return Math.max(WORKSITE_ARCHIVE_MIN_DELAY_HOURS, configured)
}

/** Instant à partir duquel le chantier terminé à `completedAt` peut être archivé automatiquement. */
export function archiveDueAt(completedAt: Date, companyDelayHours: number | null | undefined): Date {
  return new Date(completedAt.getTime() + effectiveArchiveDelayHours(companyDelayHours) * 3_600_000)
}

export function isArchiveDue(now: Date, completedAt: Date, companyDelayHours: number | null | undefined): boolean {
  return now.getTime() >= archiveDueAt(completedAt, companyDelayHours).getTime()
}
