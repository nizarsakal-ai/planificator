/**
 * Planificator Pilote, lot S3 (23/12/2026) : rapport mensuel « Mission accomplie » envoyé au gérant. Gabarit PUR (aucune
 * base, aucun envoi) bâti sur la vue « Mission du mois » (lot S1). Toute valeur affichée est échappée.
 */
import { escapeHtml } from "@/lib/billing/mail/templates"
import { formatEuro } from "@/lib/billing/money"
import { monthKey, monthLabel, shiftMonth, type MissionItem, type MissionMonth, type MissionView } from "@/lib/pilot-mission/mission.core"

export const PILOT_REPORT_FLAG_NAME = "PILOT_MONTHLY_REPORT_ENABLED"
export const PILOT_REPORT_COMPANIES_NAME = "PILOT_REPORT_COMPANY_IDS"
export const PILOT_REPORT_MAIL_KIND = "PILOT_MONTHLY_REPORT"
export const PILOT_REPORT_DOCUMENT_TYPE = "PilotReport"

type Env = Record<string, string | undefined>

/** Envoi automatique désactivé par défaut. */
export function isPilotReportEnabled(env: Env = process.env): boolean {
  return env[PILOT_REPORT_FLAG_NAME] === "true"
}

/** Sociétés clientes du service, listées explicitement (aucune par défaut : aucun e-mail ne part sans inscription). */
export function pilotReportCompanyIds(env: Env = process.env): string[] {
  return [...new Set((env[PILOT_REPORT_COMPANIES_NAME] ?? "").split(",").map((s) => s.trim()).filter((s) => /^[a-z0-9]{10,40}$/.test(s)))]
}

/** Mois du rapport : le mois civil (Paris) qui précède `current`. */
export const reportMonthOf = (current: MissionMonth): MissionMonth => shiftMonth(current, -1)

const line = (i: MissionItem) => `${i.label}${i.amountCents !== undefined ? ` · ${formatEuro(i.amountCents)} TTC` : ""}`

export function monthlyReportMail(view: MissionView, companyName: string, appUrl: string): { subject: string; html: string; text: string } {
  const month = monthLabel(view.month)
  const subject = `Mission accomplie — ${month} — ${companyName}`.slice(0, 300)
  const done = view.sections.flatMap((s) => s.items.filter((i) => i.state === "DONE"))
  const decide = view.sections.flatMap((s) => s.items.filter((i) => i.state === "LATE" || i.state === "PENDING"))
    .sort((a, b) => (a.state === b.state ? 0 : a.state === "LATE" ? -1 : 1))
  const url = `${appUrl.replace(/\/+$/, "")}/mission-du-mois?mois=${monthKey(view.month)}`
  const tile = (label: string, value: number, bg: string, fg: string) =>
    `<td style="width:33%;padding:4px"><div style="background:${bg};color:${fg};border-radius:8px;padding:10px"><div style="font-size:12px">${label}</div><div style="font-size:22px;font-weight:600">${value}</div></div></td>`
  const list = (items: MissionItem[]) => `<ul style="margin:0 0 16px;padding-left:20px;color:#334155;line-height:1.7">${items.map((i) => `<li>${escapeHtml(line(i))}</li>`).join("")}</ul>`

  const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:32px;color:#1e293b">
  <h1 style="font-size:20px;margin:0 0 4px">Mission accomplie — ${escapeHtml(month)}</h1>
  <p style="margin:0 0 16px;color:#64748b">Bonjour, voici le travail fait pour ${escapeHtml(companyName)} en ${escapeHtml(month.toLowerCase())}.</p>
  <table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:16px"><tr>
    ${tile("Fait", view.totals.done, "#dcfce7", "#166534")}${tile("En attente", view.totals.pending, "#fef3c7", "#92400e")}${tile("En retard", view.totals.late, "#fee2e2", "#991b1b")}
  </tr></table>
  ${done.length > 0 ? list(done) : `<p style="color:#64748b">Aucune opération enregistrée ce mois-ci.</p>`}
  <h2 style="font-size:16px;margin:0 0 6px">Ce qui attend votre décision</h2>
  ${decide.length > 0 ? list(decide) : `<p style="color:#64748b">Rien : tout est à jour.</p>`}
  <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(url)}" style="background:#0f3460;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600">Voir la mission du mois</a></p>
  <p style="color:#94a3b8;font-size:12px;margin-top:24px">Vos factures, encaissements et pièces sont prêts pour votre expert-comptable. Rapport envoyé par Planificator Pilote.</p>
</div>`

  const text = [
    `Mission accomplie — ${month} — ${companyName}`,
    `Fait : ${view.totals.done} · En attente : ${view.totals.pending} · En retard : ${view.totals.late}`,
    "",
    ...(done.length > 0 ? done.map((i) => `- ${line(i)}`) : ["Aucune opération enregistrée ce mois-ci."]),
    "",
    "Ce qui attend votre décision :",
    ...(decide.length > 0 ? decide.map((i) => `- ${line(i)}`) : ["Rien : tout est à jour."]),
    "",
    `Voir la mission du mois : ${url}`,
    "Vos factures, encaissements et pièces sont prêts pour votre expert-comptable.",
  ].join("\n")
  return { subject, html, text }
}
