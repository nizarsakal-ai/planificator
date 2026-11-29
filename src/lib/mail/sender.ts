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
