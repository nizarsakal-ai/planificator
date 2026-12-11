// ═══════════════════════════════════════════════════════════════════════════
// Carnet des logements — clé de rapprochement d'une adresse (fonctions pures, sans base).
// Deux séjours au même endroit doivent donner la même clé, même si l'adresse a été saisie différemment :
// « 12 av. Jean-Jaurès, 76000 Rouen » et « 12 avenue Jean Jaures » + code postal 76000 → même lieu.
// ═══════════════════════════════════════════════════════════════════════════

/** Abréviations courantes des voies françaises, ramenées au mot entier. */
const STREET_WORDS: Record<string, string> = {
  av: "avenue", ave: "avenue", bd: "boulevard", bld: "boulevard", blvd: "boulevard", boul: "boulevard",
  r: "rue", pl: "place", chem: "chemin", ch: "chemin", imp: "impasse", rte: "route", all: "allee",
  fbg: "faubourg", sq: "square", qu: "quai", crs: "cours", lot: "lotissement", res: "residence",
  st: "saint", ste: "sainte", zi: "zone industrielle", za: "zone artisanale",
}

const ZIP_RE = /\b(\d{5})\b/

/** Minuscules, sans accents, ponctuation remplacée par des espaces, espaces réduits. */
export function simplifyText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

function expandWords(simplified: string): string {
  return simplified
    .split(" ")
    .map((w) => STREET_WORDS[w] ?? w)
    .join(" ")
}

export interface HousingAddressInput {
  address: string | null | undefined
  city?: string | null
  zipCode?: string | null
}

/** Code postal du séjour : celui saisi, sinon celui trouvé dans l'adresse complète. */
export function resolveZipCode(input: HousingAddressInput): string | null {
  const own = input.zipCode?.match(ZIP_RE)?.[1]
  if (own) return own
  return input.address?.match(ZIP_RE)?.[1] ?? null
}

/**
 * Clé du lieu : « voie normalisée|code postal » (ou la ville si aucun code postal n'est connu).
 * Le code postal, la ville et « France » sont retirés de la partie voie pour que l'adresse complète et
 * l'adresse courte donnent la même clé. Renvoie null si l'adresse est vide (le séjour n'est pas rangé).
 */
export function buildHousingMatchKey(input: HousingAddressInput): string | null {
  const zip = resolveZipCode(input)
  const city = input.city ? simplifyText(input.city) : ""

  // Format français « voie, code postal ville » : tout ce qui suit le code postal est la ville.
  const raw = input.address ?? ""
  const zipAt = raw.search(ZIP_RE)
  let street = simplifyText(zipAt > 0 ? raw.slice(0, zipAt) : raw.replace(ZIP_RE, " "))
  if (city) {
    const cityRe = new RegExp(`(^| )${city.replace(/ /g, " ")}( |$)`, "g")
    street = street.replace(cityRe, " ").trim().replace(/\s+/g, " ")
  }
  street = street.replace(/(^| )france$/, "").trim()
  street = expandWords(street)
  if (!street) return null

  const area = zip ?? city
  return `${street}|${area}`
}

/**
 * Sépare une adresse complète « voie, code postal ville » pour la fiche du lieu.
 * Si l'adresse ne contient pas de code postal, elle est gardée telle quelle avec la ville saisie.
 */
export function splitFrenchAddress(input: HousingAddressInput): { street: string; zipCode: string | null; city: string | null } {
  const raw = (input.address ?? "").trim()
  const ownCity = input.city?.trim() || null
  const m = raw.match(ZIP_RE)
  if (!m || m.index === undefined || m.index === 0) {
    return { street: raw, zipCode: resolveZipCode(input), city: ownCity }
  }
  const street = raw.slice(0, m.index).replace(/[\s,;-]+$/, "").trim()
  const after = raw.slice(m.index + m[1].length).replace(/^[\s,;-]+/, "").replace(/[\s,;-]*france$/i, "").trim()
  return { street: street || raw, zipCode: resolveZipCode(input), city: ownCity ?? (after || null) }
}

const SENTENCE_RE = /\b(confirm[ée]e?s?|r[ée]servation|booking|votre|merci)\b/i

/**
 * Nom d'établissement exploitable pour le carnet, ou null.
 * Écarte les bouts de phrase des e-mails Booking (« …ement à Arles est confirmé. ») et les noms qui ne font
 * que répéter l'adresse (« 72 Rue Bayard »).
 */
export function cleanPropertyName(name: string | null | undefined, address: string | null | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ")
  if (!n || n.length < 2 || n.length > 160) return null
  if (SENTENCE_RE.test(simplifyText(n))) return null
  if (/^[a-zà-ÿ]/.test(n) && /[.!]$/.test(n)) return null
  const street = simplifyText((address ?? "").split(/,|\b\d{5}\b/)[0] ?? "")
  if (street && simplifyText(n) === street) return null
  return n
}
