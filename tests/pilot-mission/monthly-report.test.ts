/**
 * Planificator Pilote, lot S3 : rapport mensuel « Mission accomplie ». Gabarit (contenu, échappement, lien), interrupteur
 * et liste des sociétés inscrites, mois du rapport (mois précédent à Paris), envoi aux administrateurs actifs seulement,
 * sans doublon pour un destinataire déjà servi. Base et vue simulées, aucun envoi réel.
 * Exécution : `node --import tsx --test tests/pilot-mission/monthly-report.test.ts`.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import type { PrismaClient } from "@prisma/client"
import { RecordingMailer } from "@/lib/billing/mail/mailer"
import type { MissionView } from "@/lib/pilot-mission/mission.core"
import { backlogLine, isPilotReportEnabled, monthlyReportMail, pilotReportCompanyIds, pilotReportSince, reportMonthOf } from "@/lib/pilot-mission/monthly-report.core"
import { runMonthlyReports } from "@/lib/pilot-mission/monthly-report.service"

const VIEW: MissionView = {
  month: { year: 2026, month: 11 }, label: "Novembre 2026",
  totals: { done: 20, pending: 2, late: 1 },
  sections: [
    { key: "invoices", title: "Factures clients", items: [
      { key: "issued", label: "18 factures émises ce mois-ci", state: "DONE", count: 18, amountCents: BigInt(2348000), href: "/factures" },
      { key: "drafts", label: "2 brouillons de facture à émettre", state: "PENDING", count: 2, href: "/factures" },
    ] },
    { key: "collections", title: "Encaissements", items: [
      { key: "reminders", label: "2 relances <script>", state: "DONE", count: 2, href: "/factures" },
      { key: "overdue", label: "1 facture échue non payée (à ce jour)", state: "LATE", count: 1, amountCents: BigInt(312000), href: "/factures" },
      { key: "paid", label: "Aucun encaissement ce mois-ci", state: "NONE", count: 0, href: "/factures" },
    ] },
  ],
}

describe("gabarit du rapport", () => {
  const m = monthlyReportMail(VIEW, "GALYA & Co", "https://www.planificatorpro.fr/")
  it("objet, totaux, travail fait, décisions (retards d'abord), lien vers le mois", () => {
    assert.equal(m.subject, "Mission accomplie — Novembre 2026 — GALYA & Co")
    assert.match(m.text, /Fait : 20 · En attente : 2 · En retard : 1/)
    assert.match(m.text, /- 18 factures émises ce mois-ci · 23\s480,00\s€ TTC/)
    const decide = m.text.split("Ce qui attend votre décision :")[1]
    assert.ok(decide.indexOf("échue") < decide.indexOf("brouillons"), "retard avant attente")
    assert.ok(!m.text.includes("Aucun encaissement"), "lignes neutres absentes")
    assert.match(m.html, /href="https:\/\/www\.planificatorpro\.fr\/mission-du-mois\?mois=2026-11"/)
    assert.match(m.text, /expert-comptable/)
  })
  it("tout est échappé dans le HTML", () => {
    assert.ok(!m.html.includes("<script>"))
    assert.match(m.html, /2 relances &lt;script&gt;/)
    assert.match(m.html, /GALYA &amp; Co/)
  })
  it("mois vide : phrases de repli", () => {
    const e = monthlyReportMail({ ...VIEW, totals: { done: 0, pending: 0, late: 0 }, sections: [] }, "X", "https://a.fr")
    assert.match(e.text, /Aucune opération enregistrée ce mois-ci\./)
    assert.match(e.text, /Rien : tout est à jour\./)
  })
})

describe("interrupteur, sociétés inscrites, mois du rapport", () => {
  it("désactivé par défaut ; activé seulement par « true »", () => {
    assert.equal(isPilotReportEnabled({}), false)
    assert.equal(isPilotReportEnabled({ PILOT_MONTHLY_REPORT_ENABLED: "1" }), false)
    assert.equal(isPilotReportEnabled({ PILOT_MONTHLY_REPORT_ENABLED: "true" }), true)
  })
  it("liste explicite, identifiants valides seulement, sans doublon", () => {
    assert.deepEqual(pilotReportCompanyIds({}), [])
    assert.deepEqual(pilotReportCompanyIds({ PILOT_REPORT_COMPANY_IDS: " cmvl0yv6q000ye4yjxs2mggy8 , bad id!,cmvl0yv6q000ye4yjxs2mggy8,," }), ["cmvl0yv6q000ye4yjxs2mggy8"])
  })
  it("mois précédent, passage d'année compris", () => {
    assert.deepEqual(reportMonthOf({ year: 2027, month: 1 }), { year: 2026, month: 12 })
  })
  it("cron planifié le 1er du mois, route fermée sans interrupteur", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] }
    assert.deepEqual(vercel.crons.filter((c) => c.path === "/api/cron/pilot-monthly-report"), [{ path: "/api/cron/pilot-monthly-report", schedule: "0 7 1 * *" }])
    const route = readFileSync("src/app/api/cron/pilot-monthly-report/route.ts", "utf8")
    assert.ok(route.indexOf("isPilotReportEnabled()") < route.indexOf("assertCronBearerAuth(req)"))
  })
})

describe("envoi", () => {
  const ID = "cmvl0yv6q000ye4yjxs2mggy8"
  function fakeDb(existingSentTo: string[] = []) {
    const logs: Record<string, unknown>[] = []
    const db = {
      company: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.includes(ID) ? [{ id: ID, name: "GALYA EVENTS", email: "contact@galya.test" }] : [] },
      user: { findMany: async ({ where }: { where: { companyId: string; role: string; active: boolean } }) => {
        assert.deepEqual([where.role, where.active], ["ADMIN", true])
        return [{ email: "a@galya.test" }, { email: "b@galya.test" }]
      } },
      billingMailLog: {
        findFirst: async ({ where }: { where: { to: string; documentId: string; status: string } }) => (existingSentTo.includes(where.to) && where.documentId === "2026-11" && where.status === "SENT" ? { id: "x" } : null),
        create: async ({ data }: { data: Record<string, unknown> }) => { logs.push(data); return { id: "l" } },
      },
    }
    return { db: db as unknown as PrismaClient, logs }
  }
  const NOW = new Date("2026-12-01T07:00:00Z")
  const load = async () => VIEW

  it("aucune société inscrite : rien n'est lu ni envoyé", async () => {
    const mailer = new RecordingMailer()
    const r = await runMonthlyReports(fakeDb().db, NOW, {}, mailer, load)
    assert.deepEqual([r.month, r.companies, r.recipients], ["2026-11", 0, 0])
    assert.equal(mailer.sent.length, 0)
  })
  it("un courrier par administrateur actif, journalisé, mois précédent", async () => {
    const mailer = new RecordingMailer()
    const { db, logs } = fakeDb()
    const r = await runMonthlyReports(db, NOW, { PILOT_REPORT_COMPANY_IDS: ID }, mailer, load)
    assert.deepEqual(mailer.sent.map((m) => m.to), ["a@galya.test", "b@galya.test"])
    assert.equal(mailer.sent[0].replyTo, "contact@galya.test")
    assert.deepEqual(logs.map((l) => [l.kind, l.documentType, l.documentId, l.status]), [["PILOT_MONTHLY_REPORT", "PilotReport", "2026-11", "SIMULATED"], ["PILOT_MONTHLY_REPORT", "PilotReport", "2026-11", "SIMULATED"]])
    assert.ok(logs.every((l) => !("html" in l) && !("text" in l)), "jamais le corps dans le journal")
    assert.deepEqual([r.companies, r.recipients, r.simulated, r.alreadySent], [1, 2, 2, 0])
  })
  it("destinataire déjà servi pour le mois : pas de second envoi ; société inconnue ou inactive comptée à part", async () => {
    const mailer = new RecordingMailer()
    const r = await runMonthlyReports(fakeDb(["a@galya.test"]).db, NOW, { PILOT_REPORT_COMPANY_IDS: `${ID},cmzzzzzzzzzzzzzzzzzzzzzzz` }, mailer, load)
    assert.deepEqual(mailer.sent.map((m) => m.to), ["b@galya.test"])
    assert.deepEqual([r.alreadySent, r.skipped], [1, 1])
  })
})

describe("historique repris dans le rapport", () => {
  const since = new Date("2027-01-01T00:00:00.000Z")
  it("réglage PILOT_REPORT_SINCE : date valide seulement", () => {
    assert.deepEqual(pilotReportSince({ PILOT_REPORT_SINCE: " 2027-01-01 " }), since)
    for (const bad of [undefined, "", "2027-13-01", "2027-02-30", "01/01/2027", "2027-1-1"]) assert.equal(pilotReportSince({ PILOT_REPORT_SINCE: bad }), null, String(bad))
  })
  it("ligne grise à part, au singulier comme au pluriel, et seulement s'il reste de l'historique", () => {
    const w = (supplierInvoices: number, bankTransactions: number) => backlogLine({ ...VIEW, backlog: { since, supplierInvoices, bankTransactions } })
    assert.match(w(784, 1614) ?? "", /^Reprise de l'historique \(avant le 1er janvier 2027\) : 784 factures et 1\s614 opérations bancaires, traitées à part\.$/)
    assert.equal(w(1, 0), "Reprise de l'historique (avant le 1er janvier 2027) : 1 facture, traitées à part.")
    assert.equal(w(0, 1), "Reprise de l'historique (avant le 1er janvier 2027) : 1 opération bancaire, traitées à part.")
    assert.equal(w(0, 0), null)
    assert.equal(backlogLine(VIEW), null)
    const m = monthlyReportMail({ ...VIEW, backlog: { since, supplierInvoices: 784, bankTransactions: 1614 } }, "GALYA", "https://x.test")
    assert.match(m.html, /color:#94a3b8;font-size:13px[^>]*>Reprise de l&#39;historique|color:#94a3b8;font-size:13px[^>]*>Reprise de l'historique/)
    assert.ok(m.text.trimEnd().includes("traitées à part."))
    assert.ok(!monthlyReportMail(VIEW, "GALYA", "https://x.test").html.includes("Reprise de l"))
  })
  it("l'envoi passe la date de début au calcul", async () => {
    const seen: unknown[] = []
    const db = { company: { findMany: async () => [{ id: "cmvl0yv6q000ye4yjxs2mggy8", name: "G", email: null }] }, user: { findMany: async () => [{ email: "a@galya.test" }] }, billingMailLog: { findFirst: async () => ({ id: "deja" }) } } as unknown as PrismaClient
    const load = (async (...args: unknown[]) => { seen.push(args[5]); return VIEW }) as never
    await runMonthlyReports(db, new Date("2027-02-01T07:00:00Z"), { PILOT_REPORT_COMPANY_IDS: "cmvl0yv6q000ye4yjxs2mggy8", PILOT_REPORT_SINCE: "2027-01-01" }, new RecordingMailer(), load)
    assert.deepEqual(seen, [{ backlogBefore: since }])
  })
})
