/**
 * Heures RH, lot 30 : e-mail au salarié quand un document l'attend (envoi ou relance), en plus de la notification dans
 * l'application. Interrupteur explicite HR_SIGNATURE_MAIL_ENABLED, éteint par défaut. Le message ne contient ni le
 * document, ni son titre, ni le nom du salarié : seulement le nom de la société et le lien vers « Mon contrat ».
 */
export type SignatureMailKind = "REQUEST" | "REMINDER"
export type SignatureMailOutcome = "DISABLED" | "SKIPPED" | "SENT" | "FAILED"

export const SIGNATURE_MAIL_DETAIL: Record<SignatureMailKind, string> = {
  REQUEST: "E-mail envoyé au salarié pour un document à signer.",
  REMINDER: "E-mail de relance envoyé au salarié pour un document à signer.",
}

export function signatureMailEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.HR_SIGNATURE_MAIL_ENABLED === "true"
}

/** Lien absolu vers « Mon contrat » ; `null` si l'adresse de l'application n'est pas une adresse https sans identifiants. */
export function myContractUrl(appUrl: string | undefined): string | null {
  try {
    const u = new URL(appUrl ?? "")
    if (u.protocol !== "https:" || u.username || u.password) return null
    return new URL("/mon-contrat", u.origin).toString()
  } catch {
    return null
  }
}

/** Nom de société sûr dans un objet d'e-mail : sans retour à la ligne ni caractère de contrôle, borné. */
export function mailCompanyName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Votre entreprise"
}

export function signatureMailContent(kind: SignatureMailKind, companyName: string, url: string): { subject: string; text: string } {
  const company = mailCompanyName(companyName)
  if (kind === "REMINDER") return {
    subject: `Rappel : un document à signer vous attend (${company})`,
    text: `Bonjour,\n\nUn document envoyé par ${company} attend toujours votre réponse. Connectez-vous à Planificator pour le lire, puis le signer ou le refuser :\n${url}\n\nCe message ne contient pas le document.`,
  }
  return {
    subject: `Un document à signer vous attend (${company})`,
    text: `Bonjour,\n\n${company} vous demande de lire et de signer un document. Connectez-vous à Planificator pour le consulter :\n${url}\n\nCe message ne contient pas le document.`,
  }
}

export function signatureMailKey(kind: SignatureMailKind, signatureId: string, at: Date): string {
  return kind === "REQUEST" ? `hr-signature-request-${signatureId}` : `hr-signature-reminder-${signatureId}-${at.getTime()}`
}

/** Message de confirmation affiché au responsable, selon l'issue de l'e-mail. */
export function withMailNote(message: string, outcome: SignatureMailOutcome): string {
  if (outcome === "SENT") return `${message} Un e-mail l'a aussi prévenu.`
  if (outcome === "FAILED") return `${message} L'e-mail n'a pas pu partir : la notification dans l'application reste.`
  return message
}
