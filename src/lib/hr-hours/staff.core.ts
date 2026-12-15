// Heures RH, lot 10 : signature du contrat par le salarié et services de l'entreprise — logique pure (aucune base, aucune
// session). Signature électronique SIMPLE : le compte connecté, le nom retapé et la case d'accord. Ce qui est signé est figé
// à la demande (termes du contrat et texte saisi) ; un contrat modifié ensuite rend la signature « à refaire ».
import { CONTRACT_TYPE_LABEL, addDays, fmtCents, fmtWeekly, formatDay, longDay, parseDay, type ContractLike } from "@/lib/hr-hours/hr-hours.core"

export const STAFF_ERRORS = {
  contract: "Contrat introuvable.",
  employee: "Ce salarié n'a pas de fiche active : la signature ne peut pas lui être demandée.",
  kind: "Choisissez « contrat », « avenant » ou « attestation ».",
  attestationBody: "Écrivez le texte de l'attestation : c'est lui que le salarié lit et signe.",
  title: "Le titre ne doit pas dépasser 120 caractères.",
  body: "Le texte ne doit pas dépasser 20 000 caractères.",
  pending: "Une demande de signature attend déjà une réponse pour ce contrat. Retirez-la avant d'en faire une autre.",
  pendingAttestation: "Une attestation attend déjà la signature de ce salarié. Retirez-la avant d'en envoyer une autre.",
  request: "Demande de signature introuvable.",
  notPending: "Cette demande n'attend plus de réponse.",
  changed: "Le contrat a été modifié depuis la demande. Demandez à votre responsable de vous renvoyer la signature.",
  accept: "Cochez la case pour confirmer que vous avez lu et que vous acceptez.",
  name: "Le nom saisi ne correspond pas à votre fiche. Écrivez votre prénom et votre nom.",
  reason: "Le motif ne doit pas dépasser 300 caractères.",
  signedContract: "Ce contrat a été signé par le salarié : il ne peut pas être supprimé. Mettez-lui plutôt une date de fin.",
  departmentName: "Donnez un nom au service (60 caractères au plus).",
  departmentTaken: "Un service porte déjà ce nom.",
  department: "Service introuvable.",
  departmentEmployee: "Salarié introuvable.",
  tooManyDepartments: "Vous avez atteint le nombre maximal de services (100).",
  reminderTooSoon: "Le salarié a déjà été relancé il y a moins de 24 heures pour ce document.",
  reminderSelf: "Ce document vous est adressé : ouvrez « Mon contrat » pour le signer.",
  dueDate: "La date limite de signature doit être comprise entre aujourd'hui et un an plus tard.",
  expired: "Le délai pour signer ce document est dépassé. Demandez à votre responsable de vous le renvoyer.",
  expiredReminder: "Le délai de signature est dépassé : renvoyez le document au lieu de relancer.",
  otpConsumed: "Ce code n'est plus valable. Demandez-en un nouveau.",
} as const

export const SIGNATURE_KINDS = ["CONTRACT", "AMENDMENT", "ATTESTATION"] as const
export type SignatureKind = (typeof SIGNATURE_KINDS)[number]
export const SIGNATURE_KIND_LABEL: Record<SignatureKind, string> = { CONTRACT: "Contrat de travail", AMENDMENT: "Avenant au contrat", ATTESTATION: "Attestation ou document à signer" }
/** Lot 27 : natures qui engagent les termes du contrat (figés, comparés ensuite) ; une attestation porte seulement son texte. */
export const CONTRACT_KINDS = ["CONTRACT", "AMENDMENT"] as const
export const isContractKind = (kind: string) => kind === "CONTRACT" || kind === "AMENDMENT"
export type SignatureStatus = "PENDING" | "SIGNED" | "DECLINED" | "WITHDRAWN"
export const MAX_SIGNATURE_BODY = 20000
export const MAX_DEPARTMENTS = 100

type Plan<T> = { ok: true; value: T } | { ok: false; error: string }

/** Les termes du contrat, en une phrase : c'est elle qui est figée à la demande et comparée ensuite. */
export function contractTerms(c: Pick<ContractLike, "type" | "startDate" | "endDate" | "weeklyMinutes" | "hourlyRateCents" | "monthlyBaseCents">): string {
  const parts = [`${CONTRACT_TYPE_LABEL[c.type]} à partir du ${longDay(c.startDate)}${c.endDate ? ` jusqu'au ${longDay(c.endDate)}` : ", sans date de fin"}`, `${fmtWeekly(c.weeklyMinutes)} par semaine`]
  if (c.hourlyRateCents !== null) parts.push(`${fmtCents(c.hourlyRateCents)} € brut de l'heure`)
  if (c.monthlyBaseCents !== null) parts.push(`${fmtCents(c.monthlyBaseCents)} € brut par mois`)
  return parts.join(" · ")
}

export interface SignatureDraft { kind: SignatureKind; title: string; body: string }
/** Demande du responsable : titre par défaut selon la nature ; le texte est facultatif (les termes sont toujours joints). */
export function planSignatureRequest(input: { kind: string; title: string; body: string }): Plan<SignatureDraft> {
  if (!(SIGNATURE_KINDS as readonly string[]).includes(input.kind)) return { ok: false, error: STAFF_ERRORS.kind }
  const kind = input.kind as SignatureKind
  const title = input.title.replace(/\s+/g, " ").trim()
  if (title.length > 120) return { ok: false, error: STAFF_ERRORS.title }
  const body = input.body.replace(/\r\n?/g, "\n").trim()
  if (body.length > MAX_SIGNATURE_BODY) return { ok: false, error: STAFF_ERRORS.body }
  // Lot 27 : une attestation n'a pas de termes de contrat joints : son texte est obligatoire.
  if (kind === "ATTESTATION" && body.length === 0) return { ok: false, error: STAFF_ERRORS.attestationBody }
  return { ok: true, value: { kind, title: title || SIGNATURE_KIND_LABEL[kind], body } }
}
/** Ce qui est soumis à signature, sous une forme stable : sert à calculer l'empreinte. */
export const signatureContent = (d: { kind: string; title: string; terms: string; body: string }) => JSON.stringify([d.kind, d.title, d.terms, d.body])

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
/** Le nom retapé vaut signature : prénom puis nom, ou nom puis prénom, sans tenir compte des accents ni de la casse. */
export function nameMatches(typed: string, firstName: string, lastName: string): boolean {
  const t = fold(typed), f = fold(firstName), l = fold(lastName)
  return t.length > 0 && (t === `${f} ${l}`.trim() || t === `${l} ${f}`.trim())
}
export function planDecline(reason: string): Plan<string> {
  const r = reason.replace(/\s+/g, " ").trim()
  return r.length > 300 ? { ok: false, error: STAFF_ERRORS.reason } : { ok: true, value: r }
}

export type SignatureState = "PENDING" | "SIGNED" | "OUTDATED" | "DECLINED" | "WITHDRAWN" | "EXPIRED"
/**
 * État montré à l'écran : une signature dont les termes ne sont plus ceux du contrat est « à refaire ». Lot 29 : avec le
 * jour de la société (`todayKey`), une demande en attente dont la date limite est passée est « délai dépassé ».
 */
export function signatureState(s: { status: SignatureStatus; terms: string; kind?: string; dueDate?: Date | null }, currentTerms: string, todayKey?: string): SignatureState {
  if (todayKey !== undefined && isExpired(s, todayKey)) return "EXPIRED"
  // Lot 27 : une attestation ne dépend pas des termes du contrat : elle reste signée si le contrat change.
  return s.status === "SIGNED" && (s.kind === undefined || isContractKind(s.kind)) && s.terms !== currentTerms ? "OUTDATED" : s.status
}

// ───────────────────────────── lot 29 : date limite de signature ─────────────────────────────

/** Une date limite au plus un an après aujourd'hui. */
export const MAX_DUE_DAYS = 365
/** Date limite saisie (AAAA-MM-JJ) : vide = sans date limite ; sinon entre aujourd'hui et un an plus tard (jour de la société). */
export function planDueDate(raw: string, todayKey: string): Plan<string | null> {
  const v = raw.trim()
  if (v === "") return { ok: true, value: null }
  const day = parseDay(v), today = parseDay(todayKey)
  if (!day || !today || formatDay(day) !== v) return { ok: false, error: STAFF_ERRORS.dueDate }
  if (v < todayKey || v > formatDay(addDays(today, MAX_DUE_DAYS))) return { ok: false, error: STAFF_ERRORS.dueDate }
  return { ok: true, value: v }
}
/** Le dernier jour pour signer est inclus : la demande expire le lendemain. */
export const isExpired = (s: { status: SignatureStatus; dueDate?: Date | null }, todayKey: string) =>
  s.status === "PENDING" && !!s.dueDate && formatDay(s.dueDate) < todayKey
/** « à signer avant le 31 décembre 2026 inclus ». */
export const dueLabel = (dueDate: Date) => `à signer au plus tard le ${longDay(dueDate)}`

// ───────────────────────────── lot 27 : modèles d'attestation ─────────────────────────────

export interface AttestationVars { employee: string; jobTitle: string; company: string; date: string }
export interface AttestationTemplate { key: string; label: string; title: string; text: string }
/**
 * Modèles proposés au responsable, rédigés pour Planificator. Les mots entre accolades sont remplacés par la fiche ;
 * les crochets signalent ce que le responsable doit compléter avant l'envoi. Le texte reste modifiable.
 */
export const ATTESTATION_TEMPLATES: readonly AttestationTemplate[] = [
  {
    key: "materiel", label: "Remise de matériel", title: "Attestation de remise de matériel",
    text: "Je soussigné(e) {salarié}, {poste}, reconnais avoir reçu de {entreprise}, le {date}, le matériel suivant :\n- [matériel, marque, numéro de série]\n\nJe m'engage à l'utiliser pour mon travail, à en prendre soin et à le rendre en bon état à la demande de l'entreprise ou à mon départ.",
  },
  {
    key: "reglement", label: "Règlement intérieur", title: "Accusé de lecture du règlement intérieur",
    text: "Je soussigné(e) {salarié}, {poste}, reconnais avoir reçu et lu le règlement intérieur de {entreprise} dans sa version du [date de la version].\n\nJ'ai pu poser mes questions et je m'engage à le respecter.",
  },
  {
    key: "securite", label: "Consignes de sécurité", title: "Attestation de prise de connaissance des consignes de sécurité",
    text: "Je soussigné(e) {salarié}, {poste}, atteste avoir reçu le {date} les consignes de sécurité de mon poste chez {entreprise} :\n- [consignes ou formation suivie]\n\nJe m'engage à les appliquer et à porter les équipements de protection fournis.",
  },
  {
    key: "informatique", label: "Charte informatique", title: "Engagement à respecter la charte informatique",
    text: "Je soussigné(e) {salarié}, {poste}, reconnais avoir pris connaissance de la charte d'utilisation des outils informatiques et des téléphones de {entreprise}.\n\nJe m'engage à en respecter les règles, notamment la confidentialité de mes identifiants.",
  },
  { key: "libre", label: "Texte libre", title: "", text: "" },
]
/** Remplit un modèle : {salarié}, {poste}, {entreprise}, {date}. Un poste absent devient « salarié(e) ». */
export function fillAttestation(text: string, v: AttestationVars): string {
  return text.replace(/\{salarié\}/g, v.employee).replace(/\{poste\}/g, v.jobTitle || "salarié(e)").replace(/\{entreprise\}/g, v.company).replace(/\{date\}/g, v.date)
}
export const SIGNATURE_STATE_LABEL: Record<SignatureState, string> = {
  PENDING: "En attente de signature", SIGNED: "Signé", OUTDATED: "Signé avant modification : à refaire signer", DECLINED: "Refusé par le salarié", WITHDRAWN: "Demande retirée",
  EXPIRED: "Délai dépassé",
}
export const SIGNATURE_STATE_BADGE: Record<SignatureState, string> = {
  PENDING: "bg-amber-100 text-amber-800", SIGNED: "bg-emerald-100 text-emerald-800", OUTDATED: "bg-amber-100 text-amber-800", DECLINED: "bg-rose-100 text-rose-800", WITHDRAWN: "bg-slate-100 text-slate-600",
  EXPIRED: "bg-rose-100 text-rose-800",
}
/** Empreinte abrégée affichée aux deux parties (les 12 premiers caractères suffisent à comparer). */
export const shortHash = (hash: string) => hash.slice(0, 12)

/** Nom d'un service : espaces resserrés, 1 à 60 caractères. */
export function planDepartmentName(raw: string): Plan<string> {
  const name = raw.replace(/\s+/g, " ").trim()
  return name.length < 1 || name.length > 60 ? { ok: false, error: STAFF_ERRORS.departmentName } : { ok: true, value: name }
}
/** Deux noms de service sont les mêmes sans tenir compte des accents ni de la casse. */
export const sameDepartmentName = (a: string, b: string) => fold(a) === fold(b)

// ───────────────────────────── lot 28 : page des signatures ─────────────────────────────

/** Filtres de la page des signatures (paramètre « etat » de l'adresse). */
export const SIGNATURE_FILTERS = [
  { key: "toutes", label: "Toutes", status: null },
  { key: "attente", label: "En attente", status: "PENDING" },
  { key: "signees", label: "Signées", status: "SIGNED" },
  { key: "refusees", label: "Refusées", status: "DECLINED" },
  { key: "retirees", label: "Retirées", status: "WITHDRAWN" },
] as const
export type SignatureFilter = (typeof SIGNATURE_FILTERS)[number]
/** Filtre lu de l'adresse ; toute valeur inconnue revient à « toutes ». */
export function parseSignatureFilter(raw: unknown): SignatureFilter {
  return SIGNATURE_FILTERS.find((f) => f.key === raw) ?? SIGNATURE_FILTERS[0]
}
/** Une relance au plus toutes les 24 heures pour un même document. */
export const REMINDER_COOLDOWN_MS = 24 * 3600 * 1000
export const REMINDER_DETAIL = "Relance envoyée au salarié pour un document à signer."
export const reminderAllowed = (last: Date | null, now: Date) => last === null || now.getTime() - last.getTime() >= REMINDER_COOLDOWN_MS
/** Jours entiers écoulés depuis la demande (jamais négatif). */
export const daysWaiting = (requestedAt: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - requestedAt.getTime()) / 86400000))
/** Au-delà de 7 jours sans réponse, la demande est signalée : c'est le moment de relancer. */
export const WAITING_ALERT_DAYS = 7
export const waitingLabel = (days: number) => (days === 0 ? "envoyé aujourd'hui" : days === 1 ? "en attente depuis 1 jour" : `en attente depuis ${days} jours`)
/** Contrat proposé pour un envoi depuis la page : celui en cours aujourd'hui, sinon le plus récent. */
export function pickSignatureContract<C extends { startDate: Date; endDate: Date | null }>(contracts: readonly C[], today: Date): C | null {
  const t = today.getTime()
  const current = contracts.find((c) => c.startDate.getTime() <= t && (c.endDate === null || c.endDate.getTime() >= t))
  if (current) return current
  return [...contracts].sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0] ?? null
}
