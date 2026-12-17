import { Resend } from "resend"
import { resolveSender } from "@/lib/mail/sender"

const resend = new Resend(process.env.RESEND_API_KEY)

// Expéditeur limité aux domaines vérifiés sur Resend (voir src/lib/mail/sender.ts), afin que les e-mails partent
// toujours, même si la variable Vercel FROM_EMAIL est mal configurée.
const FROM = resolveSender()
const APP_URL = process.env.NEXTAUTH_URL ?? "http://localhost:3000"

// ─── Invitation ───────────────────────────────────────────────────────────────

export async function sendInvitationEmail({
  to,
  token,
  companyName,
  invitedByName,
  role,
}: {
  to: string
  token: string
  companyName: string
  invitedByName: string
  role: string
}) {
  const url = `${APP_URL}/invitation?token=${token}`

  const roleLabels: Record<string, string> = {
    ADMIN:       "Administrateur",
    TEAM_LEADER: "Chef d'équipe",
    EMPLOYEE:    "Employé",
  }

  await resend.emails.send({
    from: FROM,
    to,
    subject: `Invitation à rejoindre ${companyName} sur Planificator`,
    html: `
      <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 32px;">
        <div style="background: #0f3460; color: white; padding: 24px; border-radius: 12px; text-align: center; margin-bottom: 32px;">
          <h1 style="margin: 0; font-size: 24px;">Planificator</h1>
          <p style="margin: 8px 0 0; opacity: 0.8; font-size: 14px;">Planning d'équipes</p>
        </div>

        <h2 style="color: #1e293b; margin-bottom: 8px;">Vous êtes invité !</h2>
        <p style="color: #64748b; line-height: 1.6;">
          <strong>${invitedByName}</strong> vous invite à rejoindre <strong>${companyName}</strong>
          en tant que <strong>${roleLabels[role] ?? role}</strong>.
        </p>

        <div style="text-align: center; margin: 32px 0;">
          <a href="${url}"
             style="background: #0f3460; color: white; padding: 14px 32px; border-radius: 8px;
                    text-decoration: none; font-weight: 600; font-size: 15px; display: inline-block;">
            Accepter l'invitation
          </a>
        </div>

        <p style="color: #94a3b8; font-size: 12px; text-align: center;">
          Ce lien est valable 7 jours. Si vous n'attendiez pas cette invitation, ignorez cet email.
        </p>
      </div>
    `,
  })
}

// ─── Réinitialisation mot de passe ───────────────────────────────────────────

export async function sendPasswordResetEmail({
  to,
  token,
}: {
  to: string
  token: string
}) {
  const url = `${APP_URL}/reinitialiser?token=${token}`

  await resend.emails.send({
    from: FROM,
    to,
    subject: "Réinitialisation de votre mot de passe Planificator",
    html: `
      <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 32px;">
        <div style="background: #0f3460; color: white; padding: 24px; border-radius: 12px; text-align: center; margin-bottom: 32px;">
          <h1 style="margin: 0; font-size: 24px;">Planificator</h1>
        </div>

        <h2 style="color: #1e293b; margin-bottom: 8px;">Réinitialisation du mot de passe</h2>
        <p style="color: #64748b; line-height: 1.6;">
          Vous avez demandé à réinitialiser votre mot de passe. Cliquez sur le bouton ci-dessous.
        </p>

        <div style="text-align: center; margin: 32px 0;">
          <a href="${url}"
             style="background: #0f3460; color: white; padding: 14px 32px; border-radius: 8px;
                    text-decoration: none; font-weight: 600; font-size: 15px; display: inline-block;">
            Réinitialiser mon mot de passe
          </a>
        </div>

        <p style="color: #94a3b8; font-size: 12px; text-align: center;">
          Ce lien expire dans 1 heure. Si vous n'avez pas fait cette demande, ignorez cet email.
        </p>
      </div>
    `,
  })
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function header() {
  return `
    <div style="background:#0f3460;color:white;padding:24px;border-radius:12px;text-align:center;margin-bottom:32px;">
      <h1 style="margin:0;font-size:22px;">Planificator</h1>
      <p style="margin:8px 0 0;opacity:.8;font-size:13px;">Planning d'équipes</p>
    </div>`
}

function btn(url: string, label: string) {
  return `
    <div style="text-align:center;margin:28px 0;">
      <a href="${url}" style="background:#0f3460;color:white;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;display:inline-block;">
        ${label}
      </a>
    </div>`
}

function footer(msg = "Si vous n'attendiez pas cet email, ignorez-le.") {
  return `<p style="color:#94a3b8;font-size:11px;text-align:center;margin-top:24px;">${msg}</p>`
}

// ─── Premier accès / Bienvenue → employé ─────────────────────────────────────

export async function sendWelcomeEmail({
  to,
  token,
  employeeName,
  companyName,
}: {
  to: string
  token: string
  employeeName: string
  companyName: string
}) {
  const url = `${APP_URL}/reinitialiser?token=${token}`

  await resend.emails.send({
    from: FROM,
    to,
    subject: `Bienvenue sur Planificator — ${companyName}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#1e293b;margin-bottom:8px;">Bienvenue, ${employeeName} !</h2>
      <p style="color:#64748b;line-height:1.6;">
        Votre compte a été créé sur <strong>Planificator</strong> pour <strong>${companyName}</strong>.<br><br>
        Cliquez sur le bouton ci-dessous pour définir votre mot de passe et accéder à votre planning.
      </p>
      ${btn(url, "Accéder à mon compte")}
      <p style="color:#94a3b8;font-size:12px;text-align:center;">
        Ce lien est valable 72 heures. Si vous n'attendiez pas cet email, ignorez-le.
      </p>
    </div>`,
  })
}

// ─── Nouvelle affectation → chef d'équipe ─────────────────────────────────────

export async function sendAssignmentCreatedEmail({
  to, teamLeaderName, worksiteName, dateLabel, companyName,
}: {
  to: string; teamLeaderName: string; worksiteName: string; dateLabel: string; companyName: string
}) {
  const url = `${APP_URL}/planning/equipe`
  await resend.emails.send({
    from: FROM, to,
    subject: `Nouvelle affectation — ${worksiteName}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#1e293b;margin-bottom:8px;">Nouvelle affectation</h2>
      <p style="color:#64748b;line-height:1.6;">
        Bonjour <strong>${teamLeaderName}</strong>,<br><br>
        Votre équipe a été affectée au chantier <strong>${worksiteName}</strong>
        (${companyName}) le <strong>${dateLabel}</strong>.<br>
        Rien à confirmer. En cas d'empêchement, appuyez sur « Je ne peux pas » dans votre planning.
      </p>
      ${btn(url, "Voir mon planning")}
      ${footer()}
    </div>`,
  })
}

// ─── Affectation confirmée → admins ──────────────────────────────────────────

export async function sendAssignmentConfirmedEmail({
  to, teamName, worksiteName, dateLabel, worksiteId,
}: {
  to: string; teamName: string; worksiteName: string; dateLabel: string; worksiteId: string
}) {
  const url = `${APP_URL}/chantiers/${worksiteId}`
  await resend.emails.send({
    from: FROM, to,
    subject: `Affectation confirmée — ${worksiteName}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#16a34a;margin-bottom:8px;">✓ Affectation confirmée</h2>
      <p style="color:#64748b;line-height:1.6;">
        L'équipe <strong>${teamName}</strong> a confirmé son affectation
        au chantier <strong>${worksiteName}</strong> le <strong>${dateLabel}</strong>.
      </p>
      ${btn(url, "Voir le chantier")}
      ${footer()}
    </div>`,
  })
}

// ─── Absence approuvée → employé ─────────────────────────────────────────────

export async function sendAbsenceApprovedEmail({
  to, employeeName, typeLabel, startDate, endDate,
}: {
  to: string; employeeName: string; typeLabel: string; startDate: string; endDate: string
}) {
  await resend.emails.send({
    from: FROM, to,
    subject: `Absence approuvée — ${typeLabel}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#16a34a;margin-bottom:8px;">✓ Absence approuvée</h2>
      <p style="color:#64748b;line-height:1.6;">
        Bonjour <strong>${employeeName}</strong>,<br><br>
        Votre demande d'absence (<strong>${typeLabel}</strong>) du <strong>${startDate}</strong> au <strong>${endDate}</strong>
        a été <strong>approuvée</strong>.
      </p>
      ${footer()}
    </div>`,
  })
}

// ─── Rappel d'échéance d'un salarié → administrateur (Heures RH, lot 11) ─────────
// Sujet et corps préparés par `reminderEmail` (textes échappés) ; rien n'est composé ici.

export async function sendDeadlineReminderEmail({ to, subject, html }: { to: string; subject: string; html: string }) {
  await resend.emails.send({ from: FROM, to, subject, html })
}

// ─── Pièce demandée par les RH → salarié (dossier salarié, lot 2) ─────────────

export async function sendHrDocumentRequestEmail({ to, firstName, request }: { to: string; firstName: string; request: string }) {
  const url = `${APP_URL}/mes-documents`
  await resend.emails.send({
    from: FROM, to,
    subject: "Un document vous est demandé",
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#1e293b;margin-bottom:8px;">Un document vous est demandé</h2>
      <p style="color:#64748b;line-height:1.6;">
        Bonjour <strong>${escapeHtml(firstName)}</strong>,<br><br>
        ${escapeHtml(request)}<br><br>
        Ouvrez « Mes documents » et appuyez sur « Envoyer ». Une photo prise avec votre téléphone suffit.
      </p>
      ${btn(url, "Envoyer le document")}
      ${footer()}
    </div>`,
  })
}

// ─── Absence refusée → employé ────────────────────────────────────────────────

export async function sendAbsenceRejectedEmail({
  to, employeeName, typeLabel, startDate, endDate, refusalNote,
}: {
  to: string; employeeName: string; typeLabel: string; startDate: string; endDate: string; refusalNote?: string
}) {
  await resend.emails.send({
    from: FROM, to,
    subject: `Absence refusée — ${typeLabel}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#dc2626;margin-bottom:8px;">✗ Absence refusée</h2>
      <p style="color:#64748b;line-height:1.6;">
        Bonjour <strong>${employeeName}</strong>,<br><br>
        Votre demande d'absence (<strong>${typeLabel}</strong>) du <strong>${startDate}</strong> au <strong>${endDate}</strong>
        a été <strong>refusée</strong>.
      </p>
      ${refusalNote ? `<div style="background:#fef2f2;border-left:3px solid #dc2626;padding:12px 16px;border-radius:4px;margin:16px 0;">
        <p style="margin:0;color:#7f1d1d;font-size:13px;"><strong>Motif :</strong> ${refusalNote}</p>
      </div>` : ""}
      ${footer()}
    </div>`,
  })
}

// ─── Affectation refusée → admins ─────────────────────────────────────────────

export async function sendAssignmentRefusedEmail({
  to, teamName, worksiteName, dateLabel, refusalReason, worksiteId,
}: {
  to: string; teamName: string; worksiteName: string; dateLabel: string; refusalReason?: string; worksiteId: string
}) {
  const url = `${APP_URL}/chantiers/${worksiteId}`
  await resend.emails.send({
    from: FROM, to,
    subject: `Affectation refusée — ${worksiteName}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#dc2626;margin-bottom:8px;">✗ Affectation refusée</h2>
      <p style="color:#64748b;line-height:1.6;">
        L'équipe <strong>${teamName}</strong> a refusé son affectation
        au chantier <strong>${worksiteName}</strong> le <strong>${dateLabel}</strong>.
      </p>
      ${refusalReason ? `<div style="background:#fef2f2;border-left:3px solid #dc2626;padding:12px 16px;border-radius:4px;margin:16px 0;">
        <p style="margin:0;color:#7f1d1d;font-size:13px;"><strong>Raison :</strong> ${refusalReason}</p>
      </div>` : ""}
      ${btn(url, "Voir le chantier")}
      ${footer()}
    </div>`,
  })
}

// ─── Logement créé ─────────────────────────────────────────────────────────────

export async function sendLogementCreatedEmail({
  to,
  recipientName,
  teamName,
  address,
  startLabel,
  endLabel,
  doorCode,
  contactPhone,
  companyName,
}: {
  to: string
  recipientName: string
  teamName: string
  address: string
  startLabel: string
  endLabel: string
  doorCode?: string | null
  contactPhone?: string | null
  companyName: string
}) {
  await resend.emails.send({
    from: FROM,
    to,
    subject: `Logement réservé — ${teamName}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#0f3460;margin-bottom:8px;">🏠 Logement réservé</h2>
      <p style="color:#64748b;line-height:1.6;">
        Bonjour <strong>${recipientName}</strong>,<br><br>
        Un logement a été réservé pour l'équipe <strong>${teamName}</strong>
        du <strong>${startLabel}</strong> au <strong>${endLabel}</strong>.
      </p>
      <div style="background:#f0f7ff;border-left:3px solid #0f3460;padding:16px;border-radius:4px;margin:16px 0;">
        <p style="margin:0 0 8px;color:#0f3460;font-weight:600;">📍 ${address}</p>
        ${doorCode ? `<p style="margin:0 0 4px;color:#334155;font-size:13px;">🔑 Code porte : <strong>${doorCode}</strong></p>` : ""}
        ${contactPhone ? `<p style="margin:0;color:#334155;font-size:13px;">📞 Contact : <strong>${contactPhone}</strong></p>` : ""}
      </div>
      ${btn(`${APP_URL}/planning/moi`, "Voir mon planning")}
      ${footer()}
    </div>`,
  })
}

// ─── Boîte Gmail Consultations inaccessible → admins ─────────────────────────

/**
 * Alerte : Gmail refuse l'accès à une boîte Consultations (jeton révoqué/expiré
 * ou accès Gmail non accordé). Aucune donnée d'e-mail, aucun jeton, aucun code HTTP.
 * Lève une erreur si Resend refuse l'envoi (l'appelant journalise, best-effort).
 */
export async function sendAcquisitionMailboxAlertEmail({
  to, gmailAddress, companyName, consecutiveFailures,
}: {
  to: string; gmailAddress: string; companyName: string; consecutiveFailures: number
}) {
  const url = `${APP_URL}/parametres`
  const safeAddress = escapeHtml(gmailAddress)
  const safeCompany = escapeHtml(companyName)
  const { error } = await resend.emails.send({
    from: FROM, to,
    subject: `Action requise — reconnecter la boîte Gmail ${gmailAddress}`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#1e293b;margin-bottom:8px;">Les consultations ne sont plus importées</h2>
      <p style="color:#64748b;line-height:1.6;">
        Gmail refuse l'accès à la boîte <strong>${safeAddress}</strong> (${safeCompany})
        depuis ${consecutiveFailures} synchronisations consécutives.
        Aucune nouvelle consultation n'est importée tant que la boîte n'est pas reconnectée.<br><br>
        Dans Paramètres, cliquez sur <strong>Reconnecter</strong> à côté de la boîte,
        puis sur l'écran Google <strong>cochez « Lire vos e-mails Gmail »</strong> avant de valider.
      </p>
      ${btn(url, "Reconnecter la boîte")}
      ${footer()}
    </div>`,
  })
  if (error) throw new Error(`RESEND_${error.name ?? "ERROR"}`)
}

// ─── Super PDP à reconnecter → administrateurs (lot PA13) ────────────────────

/**
 * Alerte : l'autorisation Super PDP d'une société a expiré ou a été retirée ; plus aucune facture reçue ni statut ne passe.
 * Aucun jeton, aucun code HTTP, aucune donnée de facture. Lève une erreur si Resend refuse l'envoi (l'appelant journalise).
 */
export async function sendSuperPdpReconnectEmail({ to, companyName }: { to: string; companyName: string }) {
  const url = `${APP_URL}/factures/parametres`
  const safeCompany = escapeHtml(companyName)
  const { error } = await resend.emails.send({
    from: FROM, to,
    subject: "Action requise — reconnecter Super PDP (facture électronique)",
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px;">
      ${header()}
      <h2 style="color:#1e293b;margin-bottom:8px;">La facture électronique est interrompue</h2>
      <p style="color:#64748b;line-height:1.6;">
        L'autorisation donnée à Planificator sur le compte Super PDP de <strong>${safeCompany}</strong> a expiré.
        Tant qu'elle n'est pas renouvelée, les factures fournisseurs reçues n'arrivent plus dans Planificator
        et les statuts (encaissement, refus…) ne sont plus transmis.<br><br>
        Dans Paramètres de facturation, cliquez sur <strong>Reconnecter</strong> dans la carte Super PDP.
      </p>
      ${btn(url, "Reconnecter Super PDP")}
      ${footer("Ce message est envoyé au plus une fois par semaine tant que le compte n'est pas reconnecté.")}
    </div>`,
  })
  if (error) throw new Error(`RESEND_${error.name ?? "ERROR"}`)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}
