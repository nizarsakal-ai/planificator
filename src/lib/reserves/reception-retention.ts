/**
 * RGPD : durée de conservation des procès-verbaux de réception et des réserves (registre A8 : 10 ans à compter de la
 * date de réception des travaux, Code civil 1792-4-1 et 1792-6, garantie décennale). Au-delà, ils sont supprimés.
 *
 * Unité traitée : le chantier. Un chantier est concerné seulement si :
 * - il a au moins un procès-verbal, et la date de réception de son DERNIER procès-verbal date de plus de 10 ans ;
 * - aucune de ses réserves n'a été créée, levée ou annulée depuis moins de 10 ans.
 * Un chantier sans procès-verbal n'a pas de date de réception : ses réserves ne sont jamais supprimées.
 *
 * Supprimé pour un chantier concerné, dans une seule transaction : les liens procès-verbal / réserve, les photos des
 * réserves (stockées en base), les réserves, puis les procès-verbaux (noms des signataires, présents, remarques, image
 * de la signature, état figé). Le chantier lui-même, ses photos de chantier, ses documents, devis et factures restent.
 *
 * Défense en profondeur : en base, les procès-verbaux et réserves restent impossibles à supprimer, sauf dans une
 * transaction qui annonce la purge (`planificator.retention_purge = on`) ET si la base vérifie elle-même, avec sa propre
 * horloge, que le chantier remplit les conditions ci-dessus (migration 20261231090000_reception_retention_purge).
 *
 * Toutes sociétés, par lots de 50 chantiers (au plus 10 lots par passage). Idempotent.
 * Désactivé par défaut : sans RECEPTION_PV_PURGE_ENABLED="true", rien n'est supprimé (suppression irréversible).
 * Aucune valeur n'est journalisée : seulement des compteurs.
 */
import type { PrismaClient } from "@prisma/client"

type Env = Record<string, string | undefined>
type Tx = Pick<PrismaClient, "$executeRaw" | "$queryRaw">
export type ReceptionRetentionDb = Pick<PrismaClient, "$queryRaw"> & {
  $transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
}

export const RECEPTION_PV_PURGE_FLAG_NAME = "RECEPTION_PV_PURGE_ENABLED"
export const RECEPTION_PV_RETENTION_YEARS = 10
export const RECEPTION_PV_PURGE_BATCH = 50
export const RECEPTION_PV_PURGE_MAX_BATCHES = 10

export function isReceptionPvPurgeEnabled(env: Env = process.env): boolean {
  return env[RECEPTION_PV_PURGE_FLAG_NAME] === "true"
}

export interface ReceptionPvPurgeSummary {
  worksitesProcessed: number
  reportsDeleted: number
  reserveLinksDeleted: number
  reservesDeleted: number
  reserveFilesDeleted: number
  complete: boolean
}

const n = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0))

/** Supprime procès-verbaux et réserves des chantiers réceptionnés depuis plus de 10 ans (toutes sociétés). Idempotent. */
export async function purgeExpiredReceptionReports(db: ReceptionRetentionDb): Promise<ReceptionPvPurgeSummary> {
  const years = RECEPTION_PV_RETENTION_YEARS
  const s: ReceptionPvPurgeSummary = { worksitesProcessed: 0, reportsDeleted: 0, reserveLinksDeleted: 0, reservesDeleted: 0, reserveFilesDeleted: 0, complete: true }
  let after = { companyId: "", worksiteId: "" }
  for (let i = 0; ; i++) {
    if (i >= RECEPTION_PV_PURGE_MAX_BATCHES) { s.complete = false; break }
    const worksites = await db.$queryRaw<Array<{ companyId: string; worksiteId: string }>>`
      SELECT p."companyId", p."worksiteId" FROM "reception_reports" p
      WHERE (p."companyId", p."worksiteId") > (${after.companyId}, ${after.worksiteId})
      GROUP BY p."companyId", p."worksiteId"
      HAVING max(p."receptionDate") < ((now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int))::date
        AND NOT EXISTS (
          SELECT 1 FROM "worksite_reserves" w
          WHERE w."companyId" = p."companyId" AND w."worksiteId" = p."worksiteId"
            AND GREATEST(w."createdAt", w."liftedAt", w."cancelledAt") >= (now() AT TIME ZONE 'UTC') - make_interval(years => ${years}::int)
        )
      ORDER BY p."companyId", p."worksiteId"
      LIMIT ${RECEPTION_PV_PURGE_BATCH}::int`
    for (const w of worksites) {
      const r = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('planificator.retention_purge', 'on', true)`
        const links = await tx.$executeRaw`
          DELETE FROM "reception_report_reserves" l USING "reception_reports" p
          WHERE l."reportId" = p."id" AND l."companyId" = p."companyId" AND p."companyId" = ${w.companyId} AND p."worksiteId" = ${w.worksiteId}`
        const files = await tx.$executeRaw`
          DELETE FROM "worksite_reserve_files" f USING "worksite_reserves" r
          WHERE f."reserveId" = r."id" AND f."companyId" = r."companyId" AND r."companyId" = ${w.companyId} AND r."worksiteId" = ${w.worksiteId}`
        const reserves = await tx.$executeRaw`
          DELETE FROM "worksite_reserves" WHERE "companyId" = ${w.companyId} AND "worksiteId" = ${w.worksiteId}`
        const reports = await tx.$executeRaw`
          DELETE FROM "reception_reports" WHERE "companyId" = ${w.companyId} AND "worksiteId" = ${w.worksiteId}`
        return { links: n(links), files: n(files), reserves: n(reserves), reports: n(reports) }
      })
      s.worksitesProcessed++
      s.reserveLinksDeleted += r.links
      s.reserveFilesDeleted += r.files
      s.reservesDeleted += r.reserves
      s.reportsDeleted += r.reports
    }
    if (worksites.length < RECEPTION_PV_PURGE_BATCH) break
    const last = worksites[worksites.length - 1]
    after = { companyId: last.companyId, worksiteId: last.worksiteId }
  }
  return s
}
