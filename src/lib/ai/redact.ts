/**
 * Minimisation des données envoyées à l'IA (AITD, section 5) : masque avant envoi les coordonnées bancaires, adresses
 * e-mail, numéros de téléphone et numéros de carte présents dans un texte libre. Fonctions pures, sans dépendance.
 *
 * Chaque fonction d'IA ne masque que ce dont elle n'a pas besoin : une extraction qui doit renvoyer le téléphone du
 * contact garde les téléphones (`keep: ["phone"]`). Le choix est documenté au point d'appel.
 *
 * Prudence contre les faux positifs : un IBAN n'est masqué que si sa clé de contrôle est juste ou s'il suit le mot
 * « IBAN » ; un BIC seulement après « BIC » ou « SWIFT » ; une carte seulement si la clé de Luhn est juste et jamais
 * pour 14 chiffres (longueur d'un SIRET, qui respecte aussi Luhn).
 */

export const REDACTION_TOKENS = {
  iban: "[IBAN masqué]",
  bic: "[BIC masqué]",
  email: "[e-mail masqué]",
  phone: "[téléphone masqué]",
  card: "[carte masquée]",
} as const

/** Catégories masquables ; « iban » couvre aussi le BIC. */
export type AiRedactionCategory = "iban" | "email" | "phone" | "card"

// ─── IBAN / BIC ──────────────────────────────────────────────────────────────

/** Clé de contrôle ISO 13616 (mod 97). */
export function isValidIbanChecksum(compact: string): boolean {
  const s = compact.toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false
  const rearranged = s.slice(4) + s.slice(0, 4)
  let rem = 0
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch
    for (const d of v) rem = (rem * 10 + Number(d)) % 97
  }
  return rem === 1
}

const IBAN_CANDIDATE = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}/g
const IBAN_LABEL_BEFORE = /\bIBAN\b[^A-Za-z0-9\n]{0,6}$/i

/**
 * Plus long préfixe (en groupes séparés par des espaces) qui forme un IBAN. Avec la mention « IBAN » juste avant,
 * la clé n'est pas exigée (saisie avec une faute) : on garde les groupes de 1 à 4 caractères contenant un chiffre.
 */
function ibanPrefixLength(candidate: string, labelled: boolean): number {
  const parts = candidate.split(" ")
  for (let n = parts.length; n >= 1; n--) {
    const compact = parts.slice(0, n).join("")
    if (compact.length < 15) break
    if (isValidIbanChecksum(compact)) return parts.slice(0, n).join(" ").length
  }
  if (!labelled) return 0
  if (parts.length === 1) return candidate.length
  let n = 1
  while (n < parts.length && parts[n].length <= 4 && /\d/.test(parts[n])) n++
  const kept = parts.slice(0, n)
  return kept.join("").length >= 15 ? kept.join(" ").length : 0
}

export function redactIbanBic(text: string): string {
  const withoutIban = text.replace(IBAN_CANDIDATE, (match: string, offset: number, whole: string) => {
    const labelled = IBAN_LABEL_BEFORE.test(whole.slice(Math.max(0, offset - 12), offset))
    const len = ibanPrefixLength(match, labelled)
    return len === 0 ? match : REDACTION_TOKENS.iban + match.slice(len)
  })
  // BIC : 8 ou 11 caractères, seulement après la mention « BIC » ou « SWIFT » (sinon trop de mots en capitales).
  return withoutIban.replace(
    /\b(BIC|SWIFT)(\s*(?:code)?\s*[:=]?\s*)([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)(?![A-Za-z0-9])/gi,
    (_m, label: string, sep: string) => `${label}${sep}${REDACTION_TOKENS.bic}`
  )
}

// ─── E-mails ─────────────────────────────────────────────────────────────────

export function redactEmails(text: string): string {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, REDACTION_TOKENS.email)
}

// ─── Téléphones ──────────────────────────────────────────────────────────────

/** Français : 0X XX XX XX XX, +33 X…, 0033 X…, +33 (0)X… ; séparateurs espace, point, tiret. */
const FR_PHONE = /(?<![\d+])(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|0)[1-9](?:[\s.-]?\d{2}){4}(?![\d])/g
/** International : + ou 00, indicatif, puis 2 à 6 groupes ; validé ensuite sur le nombre de chiffres (8 à 15). */
const INTL_PHONE = /(?<![\w+])(?:\+|00)[1-9]\d{0,3}(?:[\s.-]?\(?\d{1,4}\)?){2,6}(?![\d])/g

export function redactPhones(text: string): string {
  return text
    .replace(FR_PHONE, REDACTION_TOKENS.phone)
    .replace(INTL_PHONE, (m) => {
      const digits = m.replace(/\D/g, "").replace(/^00/, "")
      return digits.length >= 8 && digits.length <= 15 ? REDACTION_TOKENS.phone : m
    })
}

// ─── Cartes bancaires ────────────────────────────────────────────────────────

export function isValidLuhn(digits: string): boolean {
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i])
    if (double) { d *= 2; if (d > 9) d -= 9 }
    sum += d
    double = !double
  }
  return digits.length > 0 && sum % 10 === 0
}

/** Contigu (13 à 19 chiffres), groupé par 4 (4-4-4-1…7) ou format Amex 4-6-5. */
const CARD_CANDIDATE = /(?<![\d])(?:\d{13,19}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{4}[ -]\d{6}[ -]\d{5})(?![\d])/g

export function redactCardNumbers(text: string): string {
  return text.replace(CARD_CANDIDATE, (m) => {
    const digits = m.replace(/\D/g, "")
    // 14 chiffres = longueur d'un SIRET (qui respecte aussi Luhn) : jamais masqué comme carte.
    if (digits.length < 13 || digits.length > 19 || digits.length === 14) return m
    if (!/^[2-6]/.test(digits)) return m
    return isValidLuhn(digits) ? REDACTION_TOKENS.card : m
  })
}

// ─── Combinaison ─────────────────────────────────────────────────────────────

/**
 * Masque toutes les catégories sauf celles listées dans `keep`. Ordre : IBAN/BIC d'abord (ils contiennent de longues
 * suites de chiffres), puis e-mails, cartes, téléphones.
 */
export function redactForAi(text: string, opts: { keep?: readonly AiRedactionCategory[] } = {}): string {
  if (!text) return text
  const keep = new Set(opts.keep ?? [])
  let out = text
  if (!keep.has("iban")) out = redactIbanBic(out)
  if (!keep.has("email")) out = redactEmails(out)
  if (!keep.has("card")) out = redactCardNumbers(out)
  if (!keep.has("phone")) out = redactPhones(out)
  return out
}
