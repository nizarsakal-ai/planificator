/**
 * Suivi des camions, sans saisie : kilomètres et prix du déplacement par chantier, déduits du planning, des logements,
 * des tickets photographiés et du relevé bancaire. Lecture seule (seules les distances sont mises en mémoire).
 *
 * Carburant = kilomètres × consommation mesurée (10 L/100 km à défaut) × prix réellement payé (moyenne nationale à défaut).
 * Les péages sont les montants réels. Seules des adresses et des coordonnées partent vers l'IGN.
 */
import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { MileageDomainError } from "./mileage-domain"
import { reserveImportProvider } from "./import-provider-quota"
import { ignGeocode, ignRouteKm } from "./planned-mileage-ign"
import { CROW_FLIGHT_DETOUR_FACTOR, PLANNED_MILEAGE_DEPOT, crowFlightKm, hasPlannedMileageDepot, type DistanceSource, type Point, type TruckTeamPeriod } from "./planned-mileage-domain"
import { addDays, applyOdometer, legKey, planTrips, teamOnDay, tripKm, type OdometerReading, type TripLeg, type TripPlace, type TripStay, type TripWorkDay } from "./fleet-trips-domain"
import { loadCompanyCardSpend } from "./v3/bank-fuel-service"
import { BANK_REFERENCE_PREFIX } from "./v3/bank-fuel-domain"
import { TOLL_REFERENCE } from "./v3/driver-fuel-ticket-domain"
import { nationalAveragePrice } from "./v3/fuel-estimate-providers"
import { ticketMileagePlausible } from "./v3/fuel-consumption-domain"
import { loadOdometerHistory, loadTruckConsumption, odometerPointsFromHistory } from "./v3/fuel-consumption-service"
import { computeWorksiteCosts, truckAveragePrice, type CostExpense, type FuelPrice } from "./v3/worksite-costs-domain"

/** Jours lus avant la période : nuits précédentes et relevés de compteur. */
const LOOKBACK_DAYS = 31
const LOOKAHEAD_DAYS = 14
const CONCURRENT_DISTANCES = 4
const txOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5_000, timeout: 20_000 }
const utc = (day: string) => new Date(`${day}T00:00:00.000Z`)
const iso = (d: Date) => d.toISOString().slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100
const civilDay = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d)

export interface FleetAlert { kind: "TICKET" | "ADDRESS" | "ODOMETER" | "CONSUMPTION"; text: string; href: string }
export interface FleetSpan { worksiteId: string; name: string; from: string; to: string }
export interface FleetTruckRow {
  id: string; matricule: string; model: string; teamName: string | null; driverName: string | null
  spans: FleetSpan[]; km: number; fuelCost: number | null; tolls: number; total: number
  /** Au moins une distance à vol d'oiseau (itinéraire indisponible). */
  approximate: boolean
  /** Kilomètres recalés sur le compteur pour au moins un jour. */
  measured: boolean
  alerts: FleetAlert[]
}
export interface FleetWorksiteRow { worksiteId: string; name: string; km: number; fuelCost: number | null; tolls: number; total: number }
export interface FleetOverview {
  trucks: FleetTruckRow[]; worksites: FleetWorksiteRow[]
  /** Pleins du relevé bancaire dont la carte n'est encore rattachée à aucun camion. */
  unknownCardFills: number
  depotLabel: string | null
}
export interface FleetOverviewDeps { db: PrismaClient; fetchFn?: typeof fetch; now?: Date }

/** Valeur gardée en mémoire par société ; `load` renvoie aussi sa durée de vie. */
async function cached<T>(db: PrismaClient, companyId: string, parts: unknown[], load: () => Promise<{ value: T; ttl: string } | null>): Promise<T | null> {
  const key = createHash("sha256").update(JSON.stringify([...parts, companyId])).digest("hex")
  const hit = await db.$queryRaw<{ value: T }[]>`SELECT "value" FROM "vehicle_cartography_cache" WHERE "key" = ${key} AND "companyId" = ${companyId} AND "expiresAt" > clock_timestamp()`
  if (hit.length) return hit[0].value
  const fresh = await load()
  if (!fresh) return null
  await db.$executeRaw`INSERT INTO "vehicle_cartography_cache" ("key","companyId","value","expiresAt")
    VALUES (${key}, ${companyId}, ${JSON.stringify(fresh.value)}::jsonb, clock_timestamp() + ${fresh.ttl}::interval)
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "expiresAt" = EXCLUDED."expiresAt"`
  return fresh.value
}

function mapProvider(db: PrismaClient, companyId: string, fetchFn: typeof fetch) {
  const reserve = (provider: "ROUTING" | "GEOCODING") => db.$transaction((tx) => reserveImportProvider(tx, companyId, provider), txOptions)
  return {
    geocode: (address: string) => cached<Point>(db, companyId, ["fleet-geocode-v1", address.trim().toLowerCase().replace(/\s+/g, " ")], async () => {
      try {
        await reserve("GEOCODING")
        const value = await ignGeocode(address, fetchFn)
        return value ? { value, ttl: "30 days" } : null
      } catch (e) {
        if (e instanceof MileageDomainError) return null
        throw e
      }
    }),
    distance: async (leg: TripLeg): Promise<{ km: number; source: DistanceSource }> => {
      const [a, b] = [leg.from, leg.to].sort((x, y) => x.key.localeCompare(y.key)).map((p) => p.point)
      const c = (n: number) => n.toFixed(5)
      const value = await cached<{ km: number; source: DistanceSource }>(db, companyId, ["fleet-leg-v1", c(a.latitude), c(a.longitude), c(b.latitude), c(b.longitude)], async () => {
        try {
          await reserve("ROUTING")
          return { value: { km: await ignRouteKm(a, b, fetchFn), source: "ROUTE" }, ttl: "30 days" }
        } catch (e) {
          if (!(e instanceof MileageDomainError)) throw e
          return { value: { km: crowFlightKm(a, b) * CROW_FLIGHT_DETOUR_FACTOR, source: "ESTIMATE" }, ttl: "1 hour" }
        }
      })
      return value!
    },
  }
}

async function load(tx: Prisma.TransactionClient, companyId: string, from: string, to: string, now: Date) {
  const lo = addDays(from, -LOOKBACK_DAYS), hi = addDays(to, LOOKAHEAD_DAYS)
  const [company, settings, trucks, periods] = [
    await tx.company.findUnique({ where: { id: companyId }, select: { address: true } }),
    await tx.companySettings.findUnique({ where: { companyId }, select: { timezone: true } }),
    await tx.truck.findMany({
      where: { companyId, active: true }, orderBy: { matricule: "asc" }, take: 100,
      select: { id: true, matricule: true, marque: true, modele: true, teamId: true, team: { select: { name: true } }, chauffeur: { select: { firstName: true, lastName: true } } },
    }),
    await tx.truckAssignment.findMany({ where: { companyId }, select: { truckId: true, teamId: true, startedAt: true, endedAt: true } }),
  ]
  const timeZone = settings?.timezone || "Europe/Paris"
  const periodsOf = (t: { id: string; teamId: string | null }): TruckTeamPeriod[] => {
    const own = periods.filter((p) => p.truckId === t.id)
    return own.length > 0 ? own : t.teamId ? [{ teamId: t.teamId, startedAt: new Date(0), endedAt: null }] : []
  }
  const teamIds = [...new Set([...periods.map((p) => p.teamId), ...trucks.map((t) => t.teamId)].filter((x): x is string => !!x))]
  const assignments = teamIds.length === 0 ? [] : await tx.assignment.findMany({
    where: { teamId: { in: teamIds }, date: { gte: utc(lo), lte: utc(hi) }, status: { not: "REFUSED" }, worksite: { companyId } },
    select: { teamId: true, date: true, worksite: { select: { id: true, name: true, address: true, latitude: true, longitude: true } } },
    orderBy: { date: "asc" },
  })
  const stays = teamIds.length === 0 ? [] : await tx.accommodation.findMany({
    where: { companyId, teamId: { in: teamIds }, status: { not: "CANCELLED" }, startDate: { lte: utc(hi) }, endDate: { gte: utc(lo) } },
    select: { id: true, teamId: true, startDate: true, endDate: true, address: true, zipCode: true, city: true, housingPlace: { select: { latitude: true, longitude: true } } },
  })
  const { fuel, otherSpend } = await loadCompanyCardSpend(tx, companyId, timeZone, from, to)
  const perTruck = new Map<string, { expenses: (CostExpense & { missingTicket: boolean })[]; price: number | null; consumption: Awaited<ReturnType<typeof loadTruckConsumption>>; readings: OdometerReading[] }>()
  for (const t of trucks) {
    const rows = await tx.vehicleExpense.findMany({
      where: { companyId, truckId: t.id, status: { in: ["PENDING", "APPROVED"] }, currency: "EUR", occurredAt: { gte: utc(addDays(from, -183)), lt: utc(addDays(to, 2)) } },
      select: { id: true, occurredAt: true, category: true, status: true, amount: true, litres: true, reference: true, documentVersionId: true, mileageObservation: true },
      orderBy: { occurredAt: "asc" }, take: 2_000,
    })
    const points = odometerPointsFromHistory(await loadOdometerHistory(tx, companyId, t.id))
    const readings: OdometerReading[] = points.map((p) => ({ day: civilDay(new Date(p.at), timeZone), km: p.km }))
    for (const r of rows) {
      if (r.mileageObservation && ticketMileagePlausible(points, r.occurredAt.getTime(), r.mileageObservation)) readings.push({ day: civilDay(r.occurredAt, timeZone), km: r.mileageObservation })
    }
    perTruck.set(t.id, {
      readings: readings.filter((r) => r.day >= lo && r.day <= hi),
      price: truckAveragePrice(rows.filter((r) => r.category === "FUEL").map((r) => ({ amount: Number(r.amount), litres: r.litres === null ? null : Number(r.litres) }))),
      consumption: await loadTruckConsumption(tx, companyId, t.id, new Date(Math.min(utc(addDays(to, 1)).getTime(), now.getTime()))),
      expenses: rows.map((r) => ({
        id: r.id, day: civilDay(r.occurredAt, timeZone), category: r.category as CostExpense["category"], status: r.status as CostExpense["status"],
        amount: Number(r.amount), litres: r.litres === null ? null : Number(r.litres), toll: r.category === "OTHER" && r.reference === TOLL_REFERENCE,
        missingTicket: r.category === "FUEL" && !r.documentVersionId && !!r.reference?.startsWith(BANK_REFERENCE_PREFIX),
      })).filter((e) => e.day >= from && e.day <= to),
    })
  }
  return { lo, hi, company, trucks, periodsOf, assignments, stays, fuel, otherSpend, perTruck }
}

/** L'appelant a déjà vérifié la session : administrateur, société de la session. */
export async function readFleetOverview(input: { companyId: string; from: string; to: string }, deps: FleetOverviewDeps): Promise<FleetOverview> {
  const { companyId, from, to } = input
  const { db, fetchFn = fetch, now = new Date() } = deps
  const data = await db.$transaction((tx) => load(tx, companyId, from, to, now), txOptions)
  const map = mapProvider(db, companyId, fetchFn)

  const hasPoint = (p: { latitude: number | null; longitude: number | null } | null): p is Point => !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
  const depotAddress = data.company?.address?.trim() || null
  const depotPoint: Point | null = hasPlannedMileageDepot(companyId) ? PLANNED_MILEAGE_DEPOT : depotAddress ? await map.geocode(depotAddress) : null
  const depot: TripPlace | null = depotPoint ? { key: "depot", point: depotPoint } : null

  const sites = new Map<string, TripPlace>()
  const names = new Map<string, string>()
  for (const { worksite: w } of data.assignments) {
    if (names.has(w.id)) continue
    names.set(w.id, w.name)
    const point = hasPoint(w) ? { latitude: w.latitude, longitude: w.longitude } : w.address?.trim() ? await map.geocode(w.address) : null
    if (point) sites.set(w.id, { key: `site:${w.id}`, point })
  }
  const stays: (TripStay & { teamId: string })[] = []
  for (const s of data.stays) {
    const address = [s.address, s.zipCode, s.city].filter((x) => x?.trim()).join(" ")
    const point = hasPoint(s.housingPlace) ? { latitude: s.housingPlace.latitude, longitude: s.housingPlace.longitude } : await map.geocode(address)
    if (point) stays.push({ teamId: s.teamId, start: iso(s.startDate), end: iso(s.endDate), place: { key: `stay:${s.id}`, point } })
  }

  const plans = data.trucks.map((truck) => {
    const periods = data.periodsOf(truck)
    const days: TripWorkDay[] = data.assignments.filter((a) => teamOnDay(periods, iso(a.date)) === a.teamId).map((a) => ({ day: iso(a.date), worksiteId: a.worksite.id }))
    const ownStays = stays.filter((s) => teamOnDay(periods, s.start) === s.teamId)
    return { truck, days, trips: depot ? planTrips({ days, stays: ownStays, sites, depot, from: data.lo, to: data.hi }) : [] }
  })

  const legs = new Map(plans.flatMap((p) => p.trips.flatMap((d) => d.legs)).map((l) => [legKey(l), l]))
  const distances = new Map<string, { km: number; source: DistanceSource }>()
  const queue = [...legs.entries()]
  await Promise.all(Array.from({ length: CONCURRENT_DISTANCES }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) distances.set(next[0], await map.distance(next[1]))
  }))

  let national: FuelPrice | null = null
  if (plans.some((p) => p.trips.length > 0 && !data.perTruck.get(p.truck.id)!.price)) {
    try { national = { pricePerLitre: await nationalAveragePrice("GAZOLE", fetchFn), source: "NATIONAL_AVERAGE" } }
    catch (e) { if (!(e instanceof MileageDomainError)) throw e }
  }

  const inPeriod = (d: { day: string }) => d.day >= from && d.day <= to
  const totals = new Map<string, FleetWorksiteRow>()
  const rows = plans.map(({ truck, days, trips }): FleetTruckRow => {
    const own = data.perTruck.get(truck.id)!
    const real = applyOdometer(tripKm(trips, distances), own.readings)
    const kms = real.days.filter(inPeriod)
    const measuredRate = own.consumption.current.status === "OK" ? own.consumption.current.lPer100Km : null
    const costs = computeWorksiteCosts({
      tours: kms.map((d) => ({ id: d.day, title: d.day, startDay: d.day, endDay: d.day, estimatedKm: d.km, worksiteId: d.worksiteId })),
      expenses: own.expenses.filter((e) => e.toll),
      assignments: days,
      cardSpend: data.otherSpend.filter((c) => c.truckId === truck.id && c.category === "TOLL").map((c) => ({ day: c.day, kind: "TOLL" as const, amount: -c.amountCents / 100 })),
      worksiteNames: names,
      fuelPrice: own.price ? { pricePerLitre: own.price, source: "TRUCK_HISTORY" } : national,
      ...(measuredRate ? { consumptionLPer100Km: measuredRate } : {}),
    })
    for (const r of costs.rows) {
      const key = r.worksiteId ?? ""
      const t = totals.get(key) ?? { worksiteId: key, name: r.name, km: 0, fuelCost: null, tolls: 0, total: 0 }
      t.km += r.km
      if (r.estimatedFuelCost !== null) t.fuelCost = round2((t.fuelCost ?? 0) + r.estimatedFuelCost)
      t.tolls = round2(t.tolls + r.cardSpend.TOLL)
      t.total = round2((t.fuelCost ?? 0) + t.tolls)
      totals.set(key, t)
    }
    const spans: FleetSpan[] = []
    for (const d of [...days].filter(inPeriod).sort((a, b) => a.day.localeCompare(b.day))) {
      const last = spans[spans.length - 1]
      if (last?.worksiteId === d.worksiteId) last.to = d.day
      else spans.push({ worksiteId: d.worksiteId, name: names.get(d.worksiteId) ?? "Chantier", from: d.day, to: d.day })
    }
    const base = `/vehicules/${encodeURIComponent(truck.id)}`
    const missing = own.expenses.filter((e) => e.missingTicket)
    const alerts: FleetAlert[] = []
    if (missing.length > 0) alerts.push({ kind: "TICKET", text: missing.length === 1 ? `Ticket du ${missing[0].day.slice(8)}/${missing[0].day.slice(5, 7)} à demander` : `${missing.length} tickets à demander`, href: `${base}/couts` })
    for (const s of new Map(spans.filter((x) => !sites.has(x.worksiteId)).map((x) => [x.worksiteId, x])).values()) alerts.push({ kind: "ADDRESS", text: `Adresse à compléter : ${s.name}`, href: `/chantiers/${s.worksiteId}` })
    if (real.suspicious && inPeriod(real.suspicious)) alerts.push({ kind: "ODOMETER", text: "Compteur à vérifier", href: "/vehicules?vue=camions" })
    if (own.consumption.riseRatio !== null) alerts.push({ kind: "CONSUMPTION", text: `Consommation en hausse de ${Math.round(own.consumption.riseRatio * 100)} %`, href: `${base}/couts` })
    const tolls = round2(costs.rows.reduce((s, r) => s + r.cardSpend.TOLL, 0))
    return {
      id: truck.id, matricule: truck.matricule, model: [truck.marque, truck.modele].filter((x) => x?.trim()).join(" "),
      teamName: truck.team?.name ?? null, driverName: truck.chauffeur ? `${truck.chauffeur.firstName} ${truck.chauffeur.lastName}`.trim() : null,
      spans, km: costs.totals.km, fuelCost: costs.totals.estimatedFuelCost, tolls, total: round2((costs.totals.estimatedFuelCost ?? 0) + tolls),
      approximate: kms.some((d) => d.approximate), measured: kms.some((d) => real.measured.has(d.day)), alerts,
    }
  })
  return {
    trucks: rows,
    worksites: [...totals.values()].filter((t) => t.km > 0 || t.total > 0).sort((a, b) => Number(!a.worksiteId) - Number(!b.worksiteId) || b.total - a.total || a.name.localeCompare(b.name, "fr")),
    unknownCardFills: data.fuel.filter((l) => l.resolution.kind === "UNRESOLVED" || l.resolution.kind === "ONLY_TOUR" || l.resolution.kind === "TOWN").length,
    depotLabel: depot ? (hasPlannedMileageDepot(companyId) ? PLANNED_MILEAGE_DEPOT.label : depotAddress) : null,
  }
}
