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
  const field = parseZipField(input.zipCode, input.city)
  if (field.status === "ok") return field.zip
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

// ─── Cohérence entre un séjour et un lieu du carnet (#442) ─────────────────
// La clé « voie|code postal » ne contient pas la ville : deux communes qui partagent un code postal et un
// nom de voie donnent la même clé. Ces fonctions ne changent ni la clé ni le schéma ; elles décident si le
// rattachement est sûr. En cas de doute, ne pas rattacher : un séjour non rangé se corrige, un séjour mal rangé non.

/** Ville comparable : simplifiée, abréviations développées (st → saint), « cedex » et arrondissement retirés. */
export function normalizeCity(city: string | null | undefined): string | null {
  if (!city) return null
  const s = expandWords(simplifyText(city))
    .replace(/ cedex( \d+)?$/, "")
    .replace(/ \d{1,2}(e|er|eme)?$/, "")
    .trim()
  return s || null
}

/** Un seul code à 5 chiffres, espace de présentation admis (« 12 345 »), puis éventuellement un complément. */
const ZIP_FIELD_RE = /^(\d{2})\s?(\d{3})(?:[\s,;-]+(.+))?$/
const CEDEX_RE = /^cedex(\s*\d{1,3})?$/i

export type ZipField = { status: "none" } | { status: "ok"; zip: string } | { status: "invalid" }

/**
 * Lecture stricte du champ code postal : un seul code à 5 chiffres, même espacé (« 12 345 »), éventuellement
 * suivi de « CEDEX » (et d'un numéro) ou du nom de la commune saisie dans le champ ville (après normalisation).
 * Autre commune, plusieurs codes, chiffres en trop, champ ville absent pour vérifier la commune, texte illisible :
 * « invalid ». Champ vide : « none ».
 */
export function parseZipField(zip: string | null | undefined, city: string | null | undefined): ZipField {
  const raw = (zip ?? "").trim()
  if (!raw) return { status: "none" }
  const m = raw.match(ZIP_FIELD_RE)
  if (!m) return { status: "invalid" }
  const code = `${m[1]}${m[2]}`
  const rest = m[3]?.trim() ?? ""
  if (!rest || CEDEX_RE.test(rest)) return { status: "ok", zip: code }
  const restCity = normalizeCity(rest)
  const fieldCity = normalizeCity(city)
  if (restCity && fieldCity && restCity === fieldCity && !/\d{5}/.test(rest)) return { status: "ok", zip: code }
  return { status: "invalid" }
}

/** Code postal du champ lu strictement sans contexte de ville (« 12 345 », « 12345 CEDEX 9 » → « 12345 »), ou null. */
export function normalizeZipCode(zip: string | null | undefined): string | null {
  const f = parseZipField(zip, null)
  return f.status === "ok" ? f.zip : null
}

export interface StayAddressFields {
  address?: string | null
  city?: string | null
  zipCode?: string | null
}

/** Ville et code postal connus d'un séjour ou d'un lieu, d'après ses champs et son adresse complète. */
export interface ResolvedArea {
  city: string | null
  zipCode: string | null
  /**
   * false si le champ code postal est illisible ou ambigu, si l'adresse complète contient plusieurs codes postaux
   * différents, ou si l'adresse complète contredit la ville ou le code postal saisis.
   */
  consistent: boolean
}

export function resolveArea(input: StayAddressFields): ResolvedArea {
  const field = parseZipField(input.zipCode, input.city)
  const fieldZip = field.status === "ok" ? field.zip : null
  const addressZips = [...new Set((input.address ?? "").match(/\b\d{5}\b/g) ?? [])]
  const addressZip = addressZips.length === 1 ? addressZips[0] : null
  const fieldCity = normalizeCity(input.city)
  // Ville écrite après le code postal dans l'adresse complète (« 12 rue X, 12345 Ville »).
  const addressCity = addressZip ? normalizeCity(splitFrenchAddress({ address: input.address, city: null }).city) : null
  const consistent =
    field.status !== "invalid" &&
    addressZips.length <= 1 &&
    !(fieldZip && addressZip && fieldZip !== addressZip) &&
    !(fieldCity && addressCity && fieldCity !== addressCity)
  return { city: fieldCity ?? addressCity, zipCode: fieldZip ?? addressZip, consistent }
}

export type PlaceMatch = "match" | "conflict"

/**
 * Rattrapage automatique : le séjour peut-il être rangé dans ce lieu trouvé par sa clé ?
 * « match » seulement si les deux villes sont connues et égales, les codes postaux non contradictoires et
 * chaque côté cohérent avec lui-même. Ville absente d'un côté, différente ou contradictoire : « conflict »
 * (doute), le séjour n'est pas rattaché. Aucune identité n'est déduite d'une donnée manquante.
 */
export function classifyPlaceMatch(place: StayAddressFields, stay: StayAddressFields): PlaceMatch {
  const p = resolveArea(place)
  const s = resolveArea(stay)
  if (!p.consistent || !s.consistent) return "conflict"
  if (!p.city || !s.city || p.city !== s.city) return "conflict"
  if (p.zipCode && s.zipCode && p.zipCode !== s.zipCode) return "conflict"
  return "match"
}

/**
 * Formulaire « Réserver ici » : l'adresse, la ville et le code postal envoyés sont-ils ceux du pré-remplissage ?
 * Comparaison stricte à la mise en forme près (casse, accents, ponctuation, abréviations, espaces du code postal) :
 * une ville ou un code postal ajouté, retiré ou changé suffit à rompre le rattachement.
 */
export function sameStayAddress(a: StayAddressFields, b: StayAddressFields): boolean {
  const street = (v: string | null | undefined) => expandWords(simplifyText(v ?? ""))
  const zip = (v: StayAddressFields) => {
    const f = parseZipField(v.zipCode, v.city)
    return f.status === "ok" ? f.zip : f.status === "none" ? "" : `illisible:${simplifyText(v.zipCode ?? "")}`
  }
  return (
    street(a.address) === street(b.address) &&
    (normalizeCity(a.city) ?? "") === (normalizeCity(b.city) ?? "") &&
    zip(a) === zip(b)
  )
}

/**
 * Contrôle serveur d'un rattachement explicite (identifiant de fiche envoyé) : le séjour correspond-il à la fiche ?
 * - même voie, écrite en adresse complète cohérente ou en adresse courte,
 * - fiche et séjour cohérents chacun avec eux-mêmes (code postal lisible, adresse complète conforme aux champs) ;
 * - une ville ou un code postal connu de la fiche ne peut ni changer ni disparaître du séjour.
 */
export function stayFitsPlace(place: StayAddressFields, stay: StayAddressFields): boolean {
  // Une ville peut aussi faire partie du nom de la rue. Ne pas la retrancher de la voie.
  const streetOf = (v: StayAddressFields) => expandWords(simplifyText(splitFrenchAddress({ address: v.address }).street))
  const placeStreet = streetOf(place)
  if (!placeStreet || placeStreet !== streetOf(stay)) return false
  const p = resolveArea(place)
  const s = resolveArea(stay)
  if (!p.consistent || !s.consistent) return false
  if (p.city && s.city !== p.city) return false
  if (p.zipCode && s.zipCode !== p.zipCode) return false
  return true
}
