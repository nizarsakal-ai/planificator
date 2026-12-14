/**
 * E-mail d'envoi des photos d'engins au client : noms des pièces jointes, texte et version HTML. Fonctions pures.
 *
 * - Pièces jointes nommées d'après le chantier, l'engin et le moment (« MAIRIE-ALZONNE_FQ-643-VZ_Apres_1.jpg ») au lieu
 *   de « photo-1.jpg » : le client sait ce qu'il ouvre sans regarder l'image.
 * - En-tête au logo de l'entreprise (image jointe en ligne, référencée par `cid:`), à défaut son nom.
 * - Signature et expéditeur au nom de l'entreprise émettrice (l'application sert plusieurs sociétés).
 * - Pour chaque photo : date, heure et auteur de la prise, les mêmes que sur l'écran de validation (« Prise … · … »).
 * - Adresse unique de réception : si elle est configurée, tous les envois partent vers elle seule.
 */
import { DEFAULT_SENDER } from "@/lib/mail/sender"

export const DELIVERY_LOGO_CONTENT_ID = "logo-entreprise"
const FALLBACK_COMPANY_NAME = "Planificator"

export interface DeliveryMailPhoto {
  mimeType: string
  /** Immatriculation de l'engin ; absente pour une photo historique sans engin lisible. */
  truckMatricule?: string | null
  phase?: "BEFORE" | "AFTER" | string | null
  /** Date et heure de la prise, telles qu'affichées à la validation (heure de dépôt depuis le téléphone). */
  shotAt?: Date | string | null
  /** Personne qui a pris la photo (nom figé au dépôt). */
  takenByName?: string | null
}

export interface DeliveryMailCompany { name?: string | null; hasLogo: boolean }

const PHASE_LABEL: Record<string, string> = { BEFORE: "Avant chantier", AFTER: "Après chantier" }
const PHASE_SLUG: Record<string, string> = { BEFORE: "Avant", AFTER: "Apres" }
const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" })
const timeFr = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Paris" })

/** Morceau de nom de fichier : ASCII, sans espace ni caractère interdit par les systèmes de fichiers. */
export function filenamePart(value: string, max = 40): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "")
}

export function phaseLabel(phase: DeliveryMailPhoto["phase"]): string {
  return (phase && PHASE_LABEL[phase]) || "Photo"
}

/** « 27/11/2026 à 18:26 » (heure de Paris) ; vide si la date est absente ou illisible. */
export function shotDateTime(value: DeliveryMailPhoto["shotAt"]): string {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? "" : `${dateFr.format(date)} à ${timeFr.format(date)}`
}

export interface DeliveryRecipient { label: string | null; email: string }

/**
 * Destinataires réels d'un envoi. Si une adresse unique est configurée (variable d'environnement), elle remplace la
 * liste du chantier : tous les envois de photos d'engins partent vers elle seule, même pour un chantier sans
 * destinataire saisi. Valeur vide ou invalide : on garde la liste du chantier.
 */
export function deliveryRecipients(configured: string | undefined, worksiteRecipients: readonly DeliveryRecipient[]): DeliveryRecipient[] {
  const unique = configured?.trim() ?? ""
  if (unique.length > 0 && unique.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(unique)) return [{ label: null, email: unique }]
  return [...worksiteRecipients]
}

/**
 * Noms des pièces jointes, dans l'ordre du lot : `<chantier>_<engin>_<Avant|Apres>_<n>.<ext>`, `n` repartant de 1 pour
 * chaque couple engin + moment. Toujours uniques ; sans engin ni moment connus : `<chantier>_Photo_<n>`.
 */
export function deliveryFilenames(worksiteName: string, photos: readonly DeliveryMailPhoto[]): string[] {
  const site = filenamePart(worksiteName) || "Chantier"
  const counters = new Map<string, number>()
  const used = new Set<string>()
  return photos.map((photo) => {
    const truck = photo.truckMatricule ? filenamePart(photo.truckMatricule, 20) : ""
    const phase = (photo.phase && PHASE_SLUG[photo.phase]) || "Photo"
    const stem = [site, truck, phase].filter(Boolean).join("_")
    const ext = photo.mimeType === "image/png" ? "png" : "jpg"
    let n = (counters.get(stem) ?? 0) + 1
    while (used.has(`${stem}_${n}.${ext}`)) n += 1
    counters.set(stem, n)
    const name = `${stem}_${n}.${ext}`
    used.add(name)
    return name
  })
}

export function escapeMailHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim()

export function companyDisplayName(company: DeliveryMailCompany | null | undefined): string {
  return oneLine(company?.name ?? "") || FALLBACK_COMPANY_NAME
}

/**
 * Expéditeur : variable dédiée si elle est définie, sinon « <Entreprise> <adresse par défaut de Planificator> ».
 * Le nom affiché est nettoyé (pas de guillemet, chevron, virgule ni saut de ligne : en-tête d'e-mail).
 */
export function deliverySender(company: DeliveryMailCompany | null | undefined, configured: string | undefined): string {
  const override = configured?.trim()
  if (override) return override
  const address = /<([^>]+)>/.exec(DEFAULT_SENDER)?.[1] ?? DEFAULT_SENDER
  const display = companyDisplayName(company).replace(/["<>,;:\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || FALLBACK_COMPANY_NAME
  return `${display} <${address}>`
}

export interface DeliveryMailContent { subject: string; text: string; html: string }

export function buildDeliveryMail(input: { worksiteName: string; company?: DeliveryMailCompany | null; photos: readonly DeliveryMailPhoto[]; filenames: readonly string[]; part?: { index: number; total: number } | null }): DeliveryMailContent {
  const worksite = oneLine(input.worksiteName)
  const company = companyDisplayName(input.company)
  const count = input.photos.length
  const plural = count > 1 ? "s" : ""
  // Lot réparti sur plusieurs e-mails (taille des pièces jointes) : le client sait qu'il en attend d'autres.
  const part = input.part && input.part.total > 1 ? input.part : null
  const partNote = part ? `Les photos de ce chantier sont réparties sur ${part.total} e-mails : celui-ci est le ${part.index} sur ${part.total}.` : ""
  const rows = input.photos.map((photo, i) => ({
    file: input.filenames[i] ?? `photo-${i + 1}`,
    truck: oneLine(photo.truckMatricule ?? "") || "—",
    phase: phaseLabel(photo.phase),
    date: shotDateTime(photo.shotAt) || "—",
    by: oneLine(photo.takenByName ?? "") || "—",
  }))

  const text = [
    "Bonjour,",
    "",
    `Vous trouverez en pièces jointes ${count > 1 ? `les ${count} photos validées` : "la photo validée"} du chantier ${worksite}.`,
    ...(partNote ? ["", partNote] : []),
    "",
    ...rows.map((r) => `- ${r.file} : engin ${r.truck}, ${r.phase.toLowerCase()}${r.date !== "—" ? `, prise le ${r.date}` : ""}${r.by !== "—" ? ` par ${r.by}` : ""}`),
    "",
    "Cordialement,",
    company,
  ].join("\n")

  const e = escapeMailHtml
  const cell = "padding:8px 10px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#1f2937;text-align:left;"
  const head = "padding:8px 10px;border-bottom:2px solid #e5e7eb;font-size:12px;color:#6b7280;text-align:left;font-weight:600;"
  const header = input.company?.hasLogo
    ? `<img src="cid:${DELIVERY_LOGO_CONTENT_ID}" alt="${e(company)}" height="56" style="height:56px;width:auto;max-width:260px;display:block;border:0;">`
    : `<span style="font-size:20px;font-weight:700;color:#111827;">${e(company)}</span>`
  const html = `<!doctype html>
<html lang="fr"><body style="margin:0;padding:0;background:#f3f4f6;">
<div style="font-family:Arial,Helvetica,sans-serif;max-width:720px;margin:0 auto;padding:24px 12px;">
  <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid #e5e7eb;">${header}</div>
    <div style="padding:24px;">
      <p style="margin:0 0 4px;font-size:12px;color:#6b7280;">Photos du chantier</p>
      <h1 style="margin:0 0 20px;font-size:20px;line-height:1.3;color:#111827;">${e(worksite)}</h1>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1f2937;">Bonjour,</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937;">Vous trouverez en pièces jointes ${count > 1 ? `les <strong>${count} photos validées</strong>` : "la <strong>photo validée</strong>"} de ce chantier.</p>${partNote ? `
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#1f2937;background:#f3f4f6;border-radius:8px;padding:10px 12px;">${e(partNote)}</p>` : ""}
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 20px;">
        <tr><th style="${head}">Fichier joint</th><th style="${head}">Engin</th><th style="${head}">Moment</th><th style="${head}">Prise le</th><th style="${head}">Prise par</th></tr>
        ${rows.map((r) => `<tr><td style="${cell}word-break:break-all;">${e(r.file)}</td><td style="${cell}white-space:nowrap;">${e(r.truck)}</td><td style="${cell}white-space:nowrap;">${e(r.phase)}</td><td style="${cell}white-space:nowrap;">${e(r.date)}</td><td style="${cell}">${e(r.by)}</td></tr>`).join("\n        ")}
      </table>
      <p style="margin:0;font-size:15px;line-height:1.6;color:#1f2937;">Cordialement,<br><strong>${e(company)}</strong></p>
    </div>
  </div>
  <p style="margin:12px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${count} photo${plural} jointe${plural} · envoi depuis Planificator pour ${e(company)}</p>
</div>
</body></html>`

  return { subject: `Photos du chantier — ${worksite}${part ? ` (${part.index}/${part.total})` : ""}`, text, html }
}
