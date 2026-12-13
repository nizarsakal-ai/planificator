// Adresse d'expéditeur des e-mails envoyés par Resend.
// Resend refuse tout envoi depuis un domaine non vérifié (erreur 403) : on n'accepte donc FROM_EMAIL que si son
// domaine figure dans la liste des domaines vérifiés sur le compte Resend, sinon on retombe sur l'expéditeur par défaut.
// Depuis le 29/11/2026, l'adresse de Planificator est www.planificatorpro.fr ; galyaevents.fr reste vérifié (repli).

export const VERIFIED_SENDER_DOMAINS = ["planificatorpro.fr", "galyaevents.fr"] as const
export const DEFAULT_SENDER = "Planificator <noreply@planificatorpro.fr>"

function senderDomain(from: string): string | null {
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from
  const at = address.lastIndexOf("@")
  if (at < 0) return null
  return address.slice(at + 1).trim().toLowerCase()
}

export function resolveSender(configured: string | undefined = process.env.FROM_EMAIL): string {
  const value = configured?.trim()
  if (!value) return DEFAULT_SENDER
  const domain = senderDomain(value)
  return domain && (VERIFIED_SENDER_DOMAINS as readonly string[]).includes(domain) ? value : DEFAULT_SENDER
}

const DIACRITICS = /[\u0300-\u036f]/g

/** Nom affiché sûr dans un en-tête From : sans guillemets, chevrons, séparateurs ni caractères de contrôle. */
export function senderDisplayName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f"<>,;:\\@]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
}

/** Partie locale dérivée du nom de la société : minuscules ASCII, chiffres et tirets (« Noisac Structures » → « noisac-structures »). */
export function senderLocalPart(name: string): string {
  return name.normalize("NFD").replace(DIACRITICS, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")
}

/**
 * Expéditeur d'un courrier envoyé POUR LE COMPTE d'une société cliente : son nom en clair et une adresse à son nom, mais
 * toujours sur un domaine vérifié de Planificator. Envoyer depuis le domaine de la société exigerait qu'elle l'ait vérifié
 * (SPF/DKIM) chez le prestataire d'envoi : sans cela le courrier est refusé ou classé comme usurpation.
 */
export function companySender(companyName: string, configured: string | undefined = process.env.FROM_EMAIL): string {
  const base = resolveSender(configured)
  const display = senderDisplayName(companyName)
  const local = senderLocalPart(companyName)
  const domain = senderDomain(base)
  if (!display || !local || !domain) return base
  return `"${display}" <${local}@${domain}>`
}

/** Adresse de réponse : celle de la société si elle est bien formée, sinon aucune. */
export function replyToAddress(email: string | null | undefined): string | undefined {
  const value = email?.trim()
  return value && value.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value) ? value : undefined
}
