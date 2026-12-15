// Signature du contrat avec code (13/12/2026) — logique pure (aucune base, aucune session). Drapeau
// CONTRACT_SIGNATURE_OTP_ENABLED, éteint par défaut : éteint, la signature reste celle du lot 10 (nom retapé).
// Allumé : code à usage unique reçu par e-mail + nom retapé côté salarié, contreseing de l'employeur, remise du PDF
// signé au salarié par e-mail (date enregistrée). Le code n'est jamais stocké ni journalisé : seule son empreinte.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import { addDays, formatDay, longDay } from "@/lib/hr-hours/hr-hours.core"
import { publicHolidays } from "@/lib/hr-hours/leave.core"
import { isContractKind } from "@/lib/hr-hours/staff.core"

type Env = Record<string, string | undefined>
export const CONTRACT_SIGNATURE_OTP_FLAG = "CONTRACT_SIGNATURE_OTP_ENABLED"
export function isContractSignatureOtpEnabled(env: Env = process.env): boolean {
  return env[CONTRACT_SIGNATURE_OTP_FLAG] === "true"
}

export const OTP_ERRORS = {
  noCode: "Demandez d'abord votre code : il arrive par e-mail.",
  format: "Le code fait 6 chiffres.",
  expired: "Ce code a expiré (10 minutes). Demandez-en un nouveau.",
  tooMany: "Trop d'essais avec ce code. Demandez-en un nouveau.",
  wrong: "Code incorrect.",
  resendTooSoon: "Un code vient d'être envoyé. Attendez une minute avant d'en demander un autre.",
  resendHourly: "Trop de codes demandés en une heure. Réessayez plus tard.",
  noEmail: "Votre compte n'a pas d'adresse e-mail : signez avec votre nom seulement.",
  mailFailed: "Le code n'a pas pu être envoyé. Réessayez dans une minute.",
  notPending: "Ce document n'attend plus votre signature.",
} as const

export const COUNTERSIGN_ERRORS = {
  request: "Document signé introuvable.",
  notSigned: "Le salarié n'a pas encore signé ce document.",
  kind: "Seuls le contrat et ses avenants se contresignent.",
  already: "Ce document est déjà signé pour l'employeur.",
  outdated: "Le contrat a été modifié depuis la signature du salarié : faites-le d'abord signer à nouveau.",
  role: "Seul un administrateur de l'entreprise peut signer pour l'employeur.",
  self: "Vous ne pouvez pas contresigner votre propre contrat : demandez à un autre administrateur.",
  confirm: "Cochez « Je signe pour l'employeur ».",
  name: "Le nom saisi ne correspond pas à votre fiche. Écrivez votre prénom et votre nom.",
} as const

export const DELIVERY_ERRORS = {
  notBoth: "Le contrat doit d'abord être signé par les deux parties.",
  noEmail: "Le salarié n'a pas d'adresse e-mail : remettez-lui le PDF en main propre.",
  failed: "L'e-mail n'a pas pu partir. Réessayez plus tard.",
  disabled: "L'envoi d'e-mails n'est pas configuré.",
} as const

// ───────────────────────────── code à usage unique ─────────────────────────────

export const OTP_TTL_MS = 10 * 60 * 1000
export const OTP_MAX_ATTEMPTS = 5
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000
export const OTP_MAX_PER_HOUR = 5

/** Code à 6 chiffres tiré au hasard (générateur cryptographique). */
export const generateCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0")
export const generateSalt = (): string => randomBytes(16).toString("hex")
/** Empreinte du code : HMAC-SHA-256 avec le secret serveur (s'il existe), salé par enregistrement et lié au document. */
export function hashCode(code: string, salt: string, signatureId: string, pepper = ""): string {
  return createHmac("sha256", `otp:${pepper}`).update(`${salt}:${signatureId}:${code}`).digest("hex")
}
export function codeMatches(code: string, salt: string, signatureId: string, expectedHash: string, pepper = ""): boolean {
  const a = Buffer.from(hashCode(code, salt, signatureId, pepper), "hex")
  const b = Buffer.from(expectedHash, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}
/** Code saisi : chiffres seulement (espaces tolérés), exactement 6 ; `null` sinon. */
export function normalizeCode(raw: string): string | null {
  const v = raw.replace(/\s+/g, "")
  return /^\d{6}$/.test(v) ? v : null
}
export const otpExpiresAt = (now: Date) => new Date(now.getTime() + OTP_TTL_MS)

/** Envoi d'un nouveau code : une minute au moins depuis le précédent, cinq au plus par heure. */
export function resendAllowed(previous: readonly Date[], now: Date): { ok: true } | { ok: false; error: string } {
  const t = now.getTime()
  if (previous.some((d) => t - d.getTime() < OTP_RESEND_COOLDOWN_MS)) return { ok: false, error: OTP_ERRORS.resendTooSoon }
  if (previous.filter((d) => t - d.getTime() < 3600_000).length >= OTP_MAX_PER_HOUR) return { ok: false, error: OTP_ERRORS.resendHourly }
  return { ok: true }
}

/** Le code le plus récent peut-il encore être essayé ? (avant l'essai : expiré, consommé ou essais épuisés). */
export function codeUsable(c: { expiresAt: Date; attempts: number; consumedAt: Date | null } | null, now: Date): { ok: true } | { ok: false; error: string } {
  if (!c || c.consumedAt) return { ok: false, error: OTP_ERRORS.noCode }
  if (c.expiresAt.getTime() <= now.getTime()) return { ok: false, error: OTP_ERRORS.expired }
  if (c.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, error: OTP_ERRORS.tooMany }
  return { ok: true }
}
export const wrongCodeMessage = (attemptsUsed: number) => {
  const left = Math.max(0, OTP_MAX_ATTEMPTS - attemptsUsed)
  return left === 0 ? OTP_ERRORS.tooMany : `${OTP_ERRORS.wrong} ${left === 1 ? "Il reste 1 essai." : `Il reste ${left} essais.`}`
}

/** « l•••@exemple.fr » : première lettre, puis le domaine. */
export function maskEmail(email: string | null | undefined): string {
  const e = (email ?? "").trim()
  const at = e.lastIndexOf("@")
  if (at < 1) return e ? "•••" : ""
  return `${e[0]}•••${e.slice(at)}`
}

// ───────────────────────────── méthode et état des signatures ─────────────────────────────

export type SignMethod = "NAME_ONLY" | "EMAIL_OTP"
export const SIGN_METHOD_LABEL: Record<SignMethod, string> = {
  EMAIL_OTP: "code reçu par e-mail et nom retapé",
  NAME_ONLY: "nom retapé seulement (sans code)",
}
/** Méthode affichée ; `null` (signature d'avant le drapeau) = nom retapé. */
export const methodOf = (m: string | null | undefined): SignMethod => (m === "EMAIL_OTP" ? "EMAIL_OTP" : "NAME_ONLY")

export type PartiesState = "EMPLOYEE_ONLY" | "BOTH"
export const PARTIES_LABEL: Record<PartiesState, string> = { EMPLOYEE_ONLY: "Signé par le salarié", BOTH: "Signé par les deux parties" }
export const PARTIES_BADGE: Record<PartiesState, string> = { EMPLOYEE_ONLY: "bg-amber-100 text-amber-800", BOTH: "bg-emerald-100 text-emerald-800" }
export const partiesState = (s: { employerSignedAt: Date | null }): PartiesState => (s.employerSignedAt ? "BOTH" : "EMPLOYEE_ONLY")

// ───────────────────────────── contreseing de l'employeur ─────────────────────────────

export interface CountersignInput {
  status: string; kind: string; employerSignedAt: Date | null; termsCurrent: boolean
  signerUserId: string | null; actorUserId: string; actorRole: string | null; confirm: boolean
}
/** Règles du contreseing, avant le contrôle du nom : administrateur actif de la société, document du contrat signé
 * par le salarié, pas encore contresigné, termes inchangés, jamais son propre contrat. */
export function planCountersign(i: CountersignInput): { ok: true } | { ok: false; error: string } {
  if (i.actorRole !== "ADMIN" && i.actorRole !== "SUPER_ADMIN") return { ok: false, error: COUNTERSIGN_ERRORS.role }
  if (i.status !== "SIGNED") return { ok: false, error: COUNTERSIGN_ERRORS.notSigned }
  if (!isContractKind(i.kind)) return { ok: false, error: COUNTERSIGN_ERRORS.kind }
  if (i.employerSignedAt) return { ok: false, error: COUNTERSIGN_ERRORS.already }
  if (!i.termsCurrent) return { ok: false, error: COUNTERSIGN_ERRORS.outdated }
  if (i.signerUserId !== null && i.signerUserId === i.actorUserId) return { ok: false, error: COUNTERSIGN_ERRORS.self }
  if (!i.confirm) return { ok: false, error: COUNTERSIGN_ERRORS.confirm }
  return { ok: true }
}

// ───────────────────────────── remise du CDD (L1242-13) ─────────────────────────────

/** Jour ouvrable : tous les jours sauf le dimanche et les jours fériés légaux. */
export function isWorkingDay(day: Date): boolean {
  return day.getUTCDay() !== 0 && !publicHolidays(day.getUTCFullYear()).has(formatDay(day))
}
/** Dernier jour pour remettre le CDD : le 2e jour ouvrable qui suit l'embauche (jour de début). */
export function cddDeliveryDeadline(startDate: Date): Date {
  let d = startDate, n = 0
  while (n < 2) { d = addDays(d, 1); if (isWorkingDay(d)) n++ }
  return d
}
export type CddDelivery = { deadline: Date; late: boolean; delivered: boolean }
/**
 * CDD : remise du contrat signé dans les deux jours ouvrables suivant l'embauche. `null` hors CDD. `late` : non remis
 * et la date limite est passée, ou remis après elle. `todayKey` = jour de la société (AAAA-MM-JJ).
 */
export function cddDeliveryCheck(c: { type: string; startDate: Date }, deliveredAt: Date | null, todayKey: string, timeZone = "Europe/Paris"): CddDelivery | null {
  if (c.type !== "CDD") return null
  const deadline = cddDeliveryDeadline(c.startDate)
  const limit = formatDay(deadline)
  if (deliveredAt) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(deliveredAt)
    return { deadline, delivered: true, late: day > limit }
  }
  return { deadline, delivered: false, late: todayKey > limit }
}
export function cddDeliveryMessage(d: CddDelivery): string | null {
  if (!d.late) return null
  return d.delivered
    ? `CDD remis au salarié après le délai légal de 2 jours ouvrables (date limite : ${longDay(d.deadline)}).`
    : `CDD pas encore remis au salarié : le délai légal de 2 jours ouvrables après l'embauche est dépassé (date limite : ${longDay(d.deadline)}).`
}

// ───────────────────────────── e-mails ─────────────────────────────

export const OTP_MAIL_DETAIL = "Code de signature envoyé par e-mail au salarié."
export const DELIVERY_DETAIL = "Contrat signé par les deux parties envoyé au salarié par e-mail."
export const COUNTERSIGN_DETAIL = "Document contresigné pour l'employeur."

const safeCompany = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Votre entreprise"
export function otpMailContent(code: string, companyName: string): { subject: string; text: string } {
  const company = safeCompany(companyName)
  return {
    subject: `Votre code pour signer (${company})`,
    text: `Bonjour,\n\nVotre code pour signer le document envoyé par ${company} : ${code}\n\nIl est valable 10 minutes. Ne le donnez à personne : il vaut signature.\nSi vous n'avez rien demandé, ignorez ce message.`,
  }
}
export function deliveryMailContent(companyName: string, url: string): { subject: string; text: string } {
  const company = safeCompany(companyName)
  return {
    subject: `Votre contrat signé (${company})`,
    text: `Bonjour,\n\nVotre contrat est maintenant signé par vous et par ${company}. Téléchargez-le et gardez-en une copie :\n${url}\n\nLe lien demande de vous connecter à Planificator.`,
  }
}
