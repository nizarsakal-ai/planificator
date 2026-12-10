// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — position d'une adresse française (Géoplateforme IGN, service public gratuit, sans clé).
// Jamais bloquant : en cas d'échec, de réponse douteuse ou de délai dépassé, renvoie null.
// ═══════════════════════════════════════════════════════════════════════════

import type { GeocodePort, GeocodeResult } from "@/lib/geo/geocode.port"

export const HOUSING_GEOCODE_URL = "https://data.geopf.fr/geocodage/search"
const TIMEOUT_MS = 4_000
/** En dessous de ce score, l'IGN n'est pas sûr de l'adresse : on préfère ne rien placer. */
const MIN_SCORE = 0.5

/** Lit la première réponse de l'IGN ; tout champ inattendu donne null, jamais d'exception. */
export function parseIgnGeocodeResponse(json: unknown): GeocodeResult {
  const features = (json as { features?: unknown } | null)?.features
  if (!Array.isArray(features) || features.length === 0) return null
  const f = features[0] as { geometry?: { type?: unknown; coordinates?: unknown }; properties?: { score?: unknown } }
  const c = f?.geometry?.coordinates
  const score = f?.properties?.score
  if (f?.geometry?.type !== "Point" || !Array.isArray(c) || c.length !== 2) return null
  const [longitude, latitude] = c as unknown[]
  if (typeof longitude !== "number" || typeof latitude !== "number") return null
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null
  if (typeof score !== "number" || score < MIN_SCORE) return null
  return { latitude, longitude }
}

export function createHousingGeocoder(fetchFn: typeof fetch = fetch): GeocodePort {
  return {
    async geocodeAddress(address: string): Promise<GeocodeResult> {
      const q = address.trim().replace(/\s+/g, " ")
      if (q.length < 3 || q.length > 300) return null
      const url = new URL(HOUSING_GEOCODE_URL)
      url.searchParams.set("q", q)
      url.searchParams.set("index", "address")
      url.searchParams.set("limit", "1")
      try {
        const res = await fetchFn(url, {
          cache: "no-store",
          redirect: "error",
          headers: { Accept: "application/json", "User-Agent": "Planificator/1.0" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!res.ok) return null
        return parseIgnGeocodeResponse(await res.json())
      } catch {
        return null
      }
    },
  }
}

export const housingGeocoder = createHousingGeocoder()
