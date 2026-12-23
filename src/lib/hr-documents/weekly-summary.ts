/**
 * Dossier salarié, lot 3 : résumé RH du lundi (un seul e-mail par semaine au lieu de notifications dispersées).
 * Contenu : pièces expirées, pièces qui expirent sous 30 jours, dossiers incomplets, documents à vérifier.
 * Aucun détail médical : seulement le nom de la pièce attendue.
 */
import type { PrismaClient } from "@prisma/client"
import type { Dossier, Piece } from "./dossier.core"
import { countToSort, loadDossiers } from "./dossier.service"

export type SummaryLine = { employee: string; text: string }
export type WeeklySummary = { expired: SummaryLine[]; expiring: SummaryLine[]; incomplete: SummaryLine[]; toSort: number }

const fmt = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

const renewed = (p: Piece) => p.renewal ? " — nouvelle pièce reçue, date à saisir" : ""

/** Construction pure du résumé à partir des dossiers. */
export function buildWeeklySummary(rows: { name: string; dossier: Dossier }[], toSort: number): WeeklySummary {
  const out: WeeklySummary = { expired: [], expiring: [], incomplete: [], toSort }
  for (const { name, dossier } of [...rows].sort((a, b) => a.name.localeCompare(b.name, "fr"))) {
    for (const p of dossier.pieces) {
      if (p.status === "EXPIRED") out.expired.push({ employee: name, text: `${p.label} (expiré le ${fmt(p.doc!.expiresAt!)})${renewed(p)}` })
      else if (p.status === "EXPIRING") out.expiring.push({ employee: name, text: `${p.label} (expire le ${fmt(p.doc!.expiresAt!)})${renewed(p)}` })
    }
    const missing = dossier.pieces.filter((p) => p.required && p.status === "MISSING").map((p) => p.label)
    if (missing.length) out.incomplete.push({ employee: name, text: `manque : ${missing.join(", ")}` })
  }
  return out
}

export function isEmptySummary(s: WeeklySummary) {
  return !s.expired.length && !s.expiring.length && !s.incomplete.length && s.toSort === 0
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

/** Corps HTML de l'e-mail (texte échappé). */
export function weeklySummaryHtml(s: WeeklySummary, company: string, appUrl: string): { subject: string; html: string } {
  const section = (title: string, lines: SummaryLine[], color: string) => lines.length === 0 ? "" :
    `<h3 style="color:${color};margin:18px 0 6px;font-size:15px;">${esc(title)} (${lines.length})</h3><ul style="margin:0;padding-left:18px;color:#334155;line-height:1.6;">${
      lines.slice(0, 40).map((l) => `<li><strong>${esc(l.employee)}</strong> — ${esc(l.text)}</li>`).join("")}${lines.length > 40 ? `<li>… et ${lines.length - 40} autre(s)</li>` : ""}</ul>`
  const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;">
    <h2 style="color:#1e293b;margin:0 0 4px;">Résumé RH de la semaine</h2>
    <p style="color:#64748b;margin:0 0 8px;">${esc(company)}</p>
    ${section("Pièces expirées", s.expired, "#b91c1c")}
    ${section("Pièces qui expirent sous 30 jours", s.expiring, "#b45309")}
    ${section("Dossiers incomplets", s.incomplete, "#334155")}
    ${s.toSort ? `<p style="color:#334155;margin-top:18px;"><strong>${s.toSort}</strong> document(s) déposé(s) attendent une vérification.</p>` : ""}
    <p style="margin-top:22px;"><a href="${esc(appUrl)}/employes" style="background:#c4532d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;">Ouvrir les employés</a></p>
  </div>`
  const n = s.expired.length + s.expiring.length
  return { subject: n ? `Résumé RH : ${n} pièce(s) à renouveler` : "Résumé RH de la semaine", html }
}

/** Résumé d'une société (salariés actifs seulement). */
export async function loadWeeklySummary(db: PrismaClient, companyId: string, today: string): Promise<WeeklySummary> {
  const employees = await db.employee.findMany({ where: { companyId, active: true }, select: { id: true, firstName: true, lastName: true, jobTitle: true } })
  const map = await loadDossiers(db, companyId, employees, today)
  const rows = employees.map((e) => ({ name: `${e.firstName} ${e.lastName}`.trim(), dossier: map.get(e.id)! }))
  return buildWeeklySummary(rows, await countToSort(db, companyId))
}
