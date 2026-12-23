// ═══════════════════════════════════════════════════════════════════════════
// Dossier salarié (17/12/2026) — pièces obligatoires selon le poste, ce qui manque, ce qui expire.
// Logique pure : aucune lecture de base, aucune date implicite (« today » est fourni).
// ═══════════════════════════════════════════════════════════════════════════

import { categoryDefinition } from "./catalog"

/** Délai à partir duquel une pièce « expire bientôt » (comme Combo : alerte 30 jours avant). */
export const EXPIRING_DAYS = 30

/** Statuts qui comptent comme une pièce reçue : ni envoi en cours, ni pièce bloquée. */
const RECEIVED_STATUSES = new Set(["RECEIVED", "READY", "REVIEWED", "PUBLISHED"])

export type PieceDef = { key: string; label: string; categories: readonly string[]; required: boolean }

const IDENTITY: PieceDef = { key: "IDENTITY", label: "Identité ou titre de séjour", categories: ["RESIDENCE_PERMIT", "ID_CARD", "PASSPORT"], required: true }
const BASE: PieceDef[] = [
  IDENTITY,
  { key: "SOCIAL_SECURITY", label: "Carte Vitale", categories: ["SOCIAL_SECURITY"], required: true },
  { key: "BANK_DETAILS", label: "RIB", categories: ["BANK_DETAILS"], required: true },
  { key: "PROOF_OF_ADDRESS", label: "Justificatif de domicile", categories: ["PROOF_OF_ADDRESS"], required: true },
  { key: "CONTRACT", label: "Contrat de travail", categories: ["CONTRACT"], required: true },
  { key: "MEDICAL_VISIT", label: "Visite médicale", categories: ["MEDICAL_VISIT"], required: true },
]
const DRIVING: PieceDef = { key: "DRIVING_LICENSE", label: "Permis de conduire", categories: ["DRIVING_LICENSE"], required: true }
/** Suivies seulement si le salarié en a déjà une : pas exigées de tout le monde. */
const TRACKED: PieceDef[] = [
  { key: "QUALIFICATION", label: "Habilitations (CACES…)", categories: ["QUALIFICATION"], required: false },
  { key: "HEALTH_INSURANCE", label: "Attestation mutuelle", categories: ["HEALTH_INSURANCE"], required: false },
]

const isDriver = (jobTitle: string | null | undefined) => /chauffeur|conducteur|livreur/i.test(jobTitle ?? "")

/** Pièces obligatoires selon le poste. Le permis n'est exigé que des chauffeurs. */
export function requiredPieces(jobTitle: string | null | undefined): PieceDef[] {
  return isDriver(jobTitle) ? [...BASE.slice(0, 5), DRIVING, BASE[5]] : [...BASE]
}

export type DossierDoc = { id: string; category: string; status: string; title: string; period: string; expiresAt: string | null; createdAt: string }
export type PieceStatus = "OK" | "NO_DATE" | "EXPIRING" | "EXPIRED" | "MISSING"
export type Piece = {
  key: string; label: string; required: boolean; status: PieceStatus
  /** Pièce retenue (la plus durable, sinon la plus récente). */
  doc: DossierDoc | null
  /** Pièce plus récente, encore sans date, reçue alors que la pièce retenue expire ou a expiré. */
  renewal: DossierDoc | null
  /** La catégorie de la pièce retenue a une fin de validité. */
  expires: boolean
  daysLeft: number | null
}
export type Dossier = {
  pieces: Piece[]
  required: number
  received: number
  /** Prochaine fin de validité connue (expirée comprise). */
  next: { label: string; date: string; daysLeft: number; status: "EXPIRED" | "EXPIRING" | "OK" } | null
  alerts: string[]
}

const DAY = 86_400_000
const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY)
const expiresCategory = (category: string) => categoryDefinition(category)?.expires === true

function pick(docs: DossierDoc[]): DossierDoc | null {
  if (docs.length === 0) return null
  return [...docs].sort((a, b) => {
    if (a.expiresAt && b.expiresAt && a.expiresAt !== b.expiresAt) return a.expiresAt < b.expiresAt ? 1 : -1
    if (a.expiresAt !== b.expiresAt) return a.expiresAt ? -1 : 1
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
  })[0]
}

/**
 * Renouvellement reçu mais pas encore daté. L'ancienne pièce reste retenue (son état « expiré » n'est pas masqué par un envoi
 * non vérifié) ; dès que la nouvelle a une date plus lointaine, c'est elle qui est retenue.
 */
function pickRenewal(docs: DossierDoc[], current: DossierDoc): DossierDoc | null {
  return pick(docs.filter((d) => !d.expiresAt && expiresCategory(d.category) && d.createdAt > current.createdAt))
}

function evaluate(def: PieceDef, docs: DossierDoc[], today: string): Piece {
  const candidates = docs.filter((d) => def.categories.includes(d.category) && RECEIVED_STATUSES.has(d.status))
  const doc = pick(candidates)
  if (!doc) return { key: def.key, label: def.label, required: def.required, status: "MISSING", doc: null, renewal: null, expires: false, daysLeft: null }
  const expires = expiresCategory(doc.category)
  if (!expires) return { key: def.key, label: def.label, required: def.required, status: "OK", doc, renewal: null, expires, daysLeft: null }
  if (!doc.expiresAt) return { key: def.key, label: def.label, required: def.required, status: "NO_DATE", doc, renewal: null, expires, daysLeft: null }
  const daysLeft = daysBetween(today, doc.expiresAt)
  const status: PieceStatus = daysLeft < 0 ? "EXPIRED" : daysLeft <= EXPIRING_DAYS ? "EXPIRING" : "OK"
  return { key: def.key, label: def.label, required: def.required, status, doc, renewal: status === "OK" ? null : pickRenewal(candidates, doc), expires, daysLeft }
}

/** Dossier d'un salarié : chaque pièce attendue avec son état, le compte « reçues / attendues » et les alertes. */
export function buildDossier(input: { jobTitle: string | null | undefined; docs: DossierDoc[]; today: string }): Dossier {
  const pieces = requiredPieces(input.jobTitle).map((def) => evaluate(def, input.docs, input.today))
  for (const def of TRACKED) {
    const piece = evaluate(def, input.docs, input.today)
    if (piece.status !== "MISSING") pieces.push(piece)
  }
  const required = pieces.filter((p) => p.required)
  const received = required.filter((p) => p.status === "OK" || p.status === "NO_DATE" || p.status === "EXPIRING").length
  const dated = pieces.filter((p) => p.daysLeft !== null && p.doc?.expiresAt)
    .sort((a, b) => (a.daysLeft! - b.daysLeft!))
  const first = dated[0]
  const next = first ? { label: first.label, date: first.doc!.expiresAt!, daysLeft: first.daysLeft!, status: first.status as "EXPIRED" | "EXPIRING" | "OK" } : null
  const alerts: string[] = []
  for (const p of pieces) {
    if (p.renewal) alerts.push(`Nouvelle pièce reçue, date de fin à saisir : ${p.label}`)
    else if (p.status === "EXPIRED") alerts.push(`À renouveler : ${p.label}`)
    else if (p.status === "EXPIRING") alerts.push(`${p.label} : expire ${p.daysLeft === 0 ? "aujourd'hui" : `dans ${p.daysLeft} j`}`)
  }
  for (const p of pieces) if (p.required && p.status === "MISSING") alerts.push(`Manque : ${p.label}`)
  return { pieces, required: required.length, received, next, alerts }
}

export type DossierCounters = { incomplete: number; expiring: number; expired: number }

/** Compteurs de la liste des employés. */
export function dossierCounters(dossiers: Iterable<Dossier>): DossierCounters {
  const c = { incomplete: 0, expiring: 0, expired: 0 }
  for (const d of dossiers) {
    if (d.received < d.required) c.incomplete++
    if (d.pieces.some((p) => p.status === "EXPIRED")) c.expired++
    else if (d.pieces.some((p) => p.status === "EXPIRING")) c.expiring++
  }
  return c
}

/** Une date AAAA-MM-JJ valide (calendrier réel), ou null. */
export function parseExpiryDate(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
  const d = new Date(`${raw}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? null : raw
}

/** Texte d'une demande de pièce ; le dossier et l'espace salarié reconnaissent la pièce par ce début de message. */
export const pieceRequestBody = (label: string) => `Merci d'envoyer : ${label}. Une photo prise avec votre téléphone suffit.`

/** Pièce visée par une demande (libellé et catégorie à proposer au salarié), ou null pour une demande libre. */
export function requestedPiece(body: string): { label: string; category: string | null } | null {
  const m = /^Merci d'envoyer : (.+?)\. Une photo/.exec(body)
  if (!m) return null
  const all = [...BASE, DRIVING, ...TRACKED]
  const def = all.find((d) => d.label === m[1])
  if (!def) return null
  return { label: def.label, category: def.categories.length === 1 ? def.categories[0] : null }
}
