/**
 * Texte libre collé pour pré-remplir un logement avec l'IA : seuls les premiers caractères partent au service d'IA,
 * pour limiter les données transférées (et le coût).
 */
import { redactForAi, type AiRedactionCategory } from "@/lib/ai/redact"

export const LOGEMENT_AI_TEXT_MAX_CHARS = 8000

/**
 * Minimisation (AITD §5) : le formulaire extrait le téléphone du contact (contactPhone), l'adresse et le code d'accès :
 * ils restent. E-mails, IBAN/BIC et numéros de carte, jamais extraits, sont masqués avant envoi.
 */
export const LOGEMENT_AI_REDACTION_KEEP: readonly AiRedactionCategory[] = ["phone"]

export function redactLogementTextForAi(text: string): string {
  return redactForAi(text, { keep: LOGEMENT_AI_REDACTION_KEEP })
}

export const LOGEMENT_AI_TEXT_TRUNCATED_NOTICE = `Texte trop long : seuls les ${LOGEMENT_AI_TEXT_MAX_CHARS} premiers caractères ont été analysés. Vérifiez les champs.`

export function capLogementAiText(rawText: string): { text: string; truncated: boolean } {
  if (rawText.length <= LOGEMENT_AI_TEXT_MAX_CHARS) return { text: rawText, truncated: false }
  return { text: rawText.slice(0, LOGEMENT_AI_TEXT_MAX_CHARS), truncated: true }
}

/** Journal d'erreur sans contenu : nom et code seulement (jamais le message, qui peut reprendre le texte envoyé). */
export function describeAiErrorForLog(err: unknown): { name: string; code?: string | number } {
  if (!err || typeof err !== "object") return { name: typeof err }
  const e = err as { name?: unknown; code?: unknown; status?: unknown }
  const name = typeof e.name === "string" ? e.name : "Error"
  const code = typeof e.code === "string" || typeof e.code === "number" ? e.code : typeof e.status === "number" ? e.status : undefined
  return code === undefined ? { name } : { name, code }
}
