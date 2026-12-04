// Compléments de l'extraction OCR d'une facture fournisseur (SPEC-BILLING-C5 §3.6 bis). Rien ici ne relit la pièce :
// 1) montants : une pièce qui n'affiche qu'un total TTC reçoit HT et TVA calculés (taux lu, sinon 10 % en restauration) ;
// 2) SIRET : recherché dans l'annuaire public des entreprises (base Sirene) à partir du nom et du code postal lus.
// Toute valeur déduite est signalée dans `estimated` et reste une proposition : la validation comptable est humaine.
import { z } from "zod"
import type { OcrEstimatedField, OcrExtraction, SiretCandidate } from "./ocr-provider"

/** Taux appliqué à un ticket de restaurant sans détail de TVA : 10 % (restauration sur place). L'alcool relève de 20 %. */
export const RESTAURANT_DEFAULT_VAT_BP = 1000
const ESTIMATED_CONFIDENCE = 0.5
const BP = BigInt(10000)

function withEstimated(e: OcrExtraction, fields: OcrEstimatedField[]): OcrEstimatedField[] {
  return [...new Set([...(e.estimated ?? []), ...fields])]
}

/**
 * Complète HT et TVA quand seul le TTC est lu. Ne touche jamais une extraction qui porte déjà un HT ou une TVA.
 * Taux imprimé sur la pièce : simple calcul. Taux absent : 10 % uniquement pour la restauration, signalé comme estimé.
 */
export function completeAmountsFromTtc(e: OcrExtraction): OcrExtraction {
  const ttc = e.totalTTCCents
  if (ttc === null || ttc <= BigInt(0) || e.totalHTCents !== null || e.vatCents !== null) return e
  const readRate = e.vatRateBp
  const rateBp = readRate !== null ? readRate : e.category === "restauration" ? RESTAURANT_DEFAULT_VAT_BP : null
  if (rateBp === null || rateBp < 0 || rateBp > 10000) return e
  const divisor = BP + BigInt(rateBp)
  const ht = (ttc * BP + divisor / BigInt(2)) / divisor
  const estimated: OcrEstimatedField[] = readRate === null ? ["amounts", "vatRate"] : ["amounts"]
  return {
    ...e, totalHTCents: ht, vatCents: ttc - ht, vatRateBp: rateBp, amountsAdjusted: true,
    confidence: { ...e.confidence, amountHT: ESTIMATED_CONFIDENCE, vatAmount: ESTIMATED_CONFIDENCE, ...(readRate === null ? { vatRate: ESTIMATED_CONFIDENCE } : {}) },
    estimated: withEstimated(e, estimated),
  }
}

// ── Annuaire des entreprises (API publique « Recherche d'entreprises », sans clé) ─────────────────────────────────────────────
export const SIRENE_SEARCH_URL = "https://recherche-entreprises.api.gouv.fr/search"
export const SIRENE_LOOKUP_FLAG_NAME = "SUPPLIER_SIRENE_LOOKUP_ENABLED"
const SIRENE_TIMEOUT_MS = 4000
const MAX_CANDIDATES = 5

/** Actif par défaut (donnée publique, aucune clé) ; SUPPLIER_SIRENE_LOOKUP_ENABLED=false le coupe. Jamais en test. */
export function isSireneLookupEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.NODE_ENV === "test" || env.VITEST || env.NODE_TEST_CONTEXT) return false
  return env[SIRENE_LOOKUP_FLAG_NAME] !== "false"
}

const text = z.string().nullable().optional()
const establishmentSchema = z.object({
  siret: text, adresse: text, code_postal: text, libelle_commune: text, etat_administratif: text,
  nom_commercial: text, liste_enseignes: z.array(z.string()).nullable().optional(),
}).passthrough()
const responseSchema = z.object({
  results: z.array(z.object({
    nom_complet: text, nom_raison_sociale: text,
    siege: establishmentSchema.nullable().optional(),
    matching_etablissements: z.array(establishmentSchema).nullable().optional(),
  }).passthrough()),
}).passthrough()

/** Lecture tolérante de la réponse : établissements actifs, SIRET à 14 chiffres, dans le code postal demandé s'il est connu. */
export function parseSireneResponse(raw: unknown, postalCode: string | null): SiretCandidate[] {
  const p = responseSchema.safeParse(raw)
  if (!p.success) return []
  const out = new Map<string, SiretCandidate>()
  for (const r of p.data.results) {
    const establishments = r.matching_etablissements?.length ? r.matching_etablissements : r.siege ? [r.siege] : []
    for (const e of establishments) {
      const siret = (e.siret ?? "").replace(/\s/g, "")
      if (!/^\d{14}$/.test(siret) || out.has(siret)) continue
      if (e.etat_administratif && e.etat_administratif !== "A") continue
      if (postalCode && e.code_postal !== postalCode) continue
      const name = (e.liste_enseignes?.find((n) => n.trim()) ?? e.nom_commercial ?? r.nom_complet ?? r.nom_raison_sociale ?? "").trim()
      out.set(siret, { siret, name: name.slice(0, 200), address: (e.adresse ?? [e.code_postal, e.libelle_commune].filter(Boolean).join(" ")).trim().slice(0, 300) })
      if (out.size >= MAX_CANDIDATES) return [...out.values()]
    }
  }
  return [...out.values()]
}

export type SireneLookup = (query: { name: string; postalCode: string | null }) => Promise<SiretCandidate[]>

// Mots qui figurent sur un ticket mais rarement dans la dénomination enregistrée : ils font échouer la recherche plein texte.
const NOISE_WORDS = new Set(["restaurant", "sarl", "sas", "sasu", "eurl", "sa", "snc", "sci", "ste", "societe", "ets", "etablissements", "etablissement"])
const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** Requêtes essayées dans l'ordre : le nom lu tel quel, puis sans les mots génériques (forme juridique, « restaurant »…). */
export function sireneQueries(name: string): string[] {
  const full = name.replace(/[^\p{L}\p{N}'&-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100)
  const stripped = full.split(" ").filter((w) => !NOISE_WORDS.has(fold(w))).join(" ").trim()
  return [...new Set([full, stripped])].filter((q) => q.length >= 3)
}

/**
 * Recherche réelle. Seuls le nom et le code postal du FOURNISSEUR sortent du serveur ; aucune donnée de la société cliente.
 * Chaque appel laisse une trace technique sans nom ni SIRET (statut, nombre de réponses), pour diagnostiquer un SIRET resté vide.
 */
export function createSireneLookup(fetchImpl: typeof fetch = fetch, log: (line: string) => void = (line) => console.info(line)): SireneLookup {
  return async ({ name, postalCode }) => {
    const queries = sireneQueries(name)
    for (const [attempt, q] of queries.entries()) {
      const url = new URL(SIRENE_SEARCH_URL)
      url.searchParams.set("q", q)
      if (postalCode) url.searchParams.set("code_postal", postalCode)
      url.searchParams.set("per_page", "10")
      const trace = `[sirene] essai=${attempt + 1}/${queries.length} code_postal=${postalCode ? "lu" : "absent"}`
      let res: Response
      try { res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(SIRENE_TIMEOUT_MS), cache: "no-store" }) }
      catch (e) { log(`${trace} erreur=${e instanceof Error ? e.name : "inconnue"}`); return [] }
      if (!res.ok) { log(`${trace} http=${res.status}`); return [] }
      let body: unknown
      try { body = await res.json() } catch { log(`${trace} http=${res.status} corps=illisible`); return [] }
      const results = body && typeof body === "object" && Array.isArray((body as { results?: unknown }).results) ? (body as { results: unknown[] }).results.length : -1
      const candidates = parseSireneResponse(body, postalCode)
      log(`${trace} http=${res.status} resultats=${results} retenus=${candidates.length}`)
      if (candidates.length > 0) return candidates
    }
    if (queries.length === 0) log("[sirene] aucun essai : nom trop court")
    return []
  }
}

/**
 * Renseigne le SIRET absent. Rempli d'office seulement si le code postal est lu ET qu'un seul établissement actif répond ;
 * sinon les établissements possibles sont proposés. Une panne de l'annuaire ne bloque jamais le dépôt.
 */
export async function enrichWithSirene(e: OcrExtraction, lookup: SireneLookup): Promise<OcrExtraction> {
  if (e.siret || !e.supplier) return e
  let candidates: SiretCandidate[]
  try { candidates = await lookup({ name: e.supplier, postalCode: e.postalCode ?? null }) } catch { return e }
  if (candidates.length === 0) return e
  if (e.postalCode && candidates.length === 1) {
    return { ...e, siret: candidates[0].siret, confidence: { ...e.confidence, siret: ESTIMATED_CONFIDENCE }, estimated: withEstimated(e, ["siret"]) }
  }
  return { ...e, siretCandidates: candidates }
}

/** Motif pour lequel la recherche du SIRET est lancée ou non : trace technique, sans nom ni SIRET. */
export function describeSireneDecision(e: OcrExtraction, enabled: boolean): string {
  if (e.siret) return "inutile:siret_lu"
  if (!e.supplier) return "impossible:nom_non_lu"
  return enabled ? "lancee" : "desactivee"
}

/** Chaîne complète appliquée après l'OCR d'une facture fournisseur. */
export async function enrichSupplierExtraction(e: OcrExtraction, lookup: SireneLookup | null): Promise<OcrExtraction> {
  const withAmounts = completeAmountsFromTtc(e)
  return lookup ? enrichWithSirene(withAmounts, lookup) : withAmounts
}
