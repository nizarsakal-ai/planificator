/**
 * Compléments de la fiche « Prochaine intervention » du tableau de bord : distance depuis le dépôt et avancement de
 * la préparation (tâches du chantier). Lecture seule, filtrée par société, sans aucun appel réseau : la distance vient
 * du cache d'itinéraires déjà calculés (IGN), sinon d'une estimation à vol d'oiseau majorée quand le chantier a des
 * coordonnées. Sans dépôt connu pour la société, aucune distance n'est affichée (jamais estimée depuis un autre siège).
 */
import type { PrismaClient } from "@prisma/client"
import {
  CROW_FLIGHT_DETOUR_FACTOR, PLANNED_MILEAGE_DEPOT, crowFlightKm, hasPlannedMileageDepot, type DistanceSource,
} from "@/lib/vehicules/planned-mileage-domain"
import { plannedMileageCacheKey } from "@/lib/vehicules/planned-mileage-service"

/** Vitesse moyenne retenue pour la durée indicative du trajet (route + ville). */
export const DASHBOARD_AVERAGE_SPEED_KMH = 60

export interface InterventionTravel { km: number; minutes: number; estimated: boolean }
export interface InterventionPreparation { done: number; total: number }
export interface InterventionExtras { travel: InterventionTravel | null; preparation: InterventionPreparation | null }

export interface ExtrasWorksite { id: string; address: string | null; latitude: number | null; longitude: number | null }

/** Distance aller simple → kilomètres arrondis et durée indicative (arrondie à 5 minutes, 5 au minimum). */
export function toTravel(oneWayKm: number, source: DistanceSource): InterventionTravel | null {
  if (!Number.isFinite(oneWayKm) || oneWayKm < 0) return null
  const km = Math.max(1, Math.round(oneWayKm))
  const minutes = Math.max(5, Math.round((oneWayKm / DASHBOARD_AVERAGE_SPEED_KMH) * 60 / 5) * 5)
  return { km, minutes, estimated: source === "ESTIMATE" }
}

/** « 18 km · 20 min », « ≈ 18 km · 20 min » si estimé, « 1 h 05 » au-delà d'une heure. */
export function travelLabel(travel: InterventionTravel): string {
  const h = Math.floor(travel.minutes / 60)
  const m = travel.minutes % 60
  const duration = h > 0 ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`
  return `${travel.estimated ? "≈ " : ""}${travel.km} km · ${duration}`
}

/** Tâches du chantier : terminées sur total ; null si le chantier n'a aucune tâche. */
export function toPreparation(counts: { status: string; count: number }[]): InterventionPreparation | null {
  const total = counts.reduce((sum, c) => sum + c.count, 0)
  if (total === 0) return null
  return { done: counts.filter((c) => c.status === "DONE").reduce((sum, c) => sum + c.count, 0), total }
}

type ExtrasDb = Pick<PrismaClient, "$queryRaw"> & { task: Pick<PrismaClient["task"], "groupBy"> }

export async function loadInterventionExtras(db: ExtrasDb, companyId: string, worksite: ExtrasWorksite): Promise<InterventionExtras> {
  const [travel, groups] = await Promise.all([
    loadTravel(db, companyId, worksite).catch(() => null),
    db.task.groupBy({ by: ["status"], where: { companyId, worksiteId: worksite.id }, _count: { _all: true } }).catch(() => []),
  ])
  return { travel, preparation: toPreparation(groups.map((g) => ({ status: g.status, count: g._count._all }))) }
}

async function loadTravel(db: ExtrasDb, companyId: string, worksite: ExtrasWorksite): Promise<InterventionTravel | null> {
  if (!hasPlannedMileageDepot(companyId)) return null
  const key = plannedMileageCacheKey(companyId, { ...worksite, name: "" })
  const hit = await db.$queryRaw<{ value: { oneWayKm: number; source: DistanceSource } }[]>`
    SELECT "value" FROM "vehicle_cartography_cache" WHERE "key" = ${key} AND "companyId" = ${companyId} AND "expiresAt" > clock_timestamp()`
  if (hit.length) return toTravel(hit[0].value.oneWayKm, hit[0].value.source)
  if (worksite.latitude == null || worksite.longitude == null) return null
  const target = { latitude: worksite.latitude, longitude: worksite.longitude }
  return toTravel(crowFlightKm(PLANNED_MILEAGE_DEPOT, target) * CROW_FLIGHT_DETOUR_FACTOR, "ESTIMATE")
}
