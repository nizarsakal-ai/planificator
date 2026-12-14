/**
 * Tableau de bord financier de l'accueil (rendu serveur) : onglets, vue d'ensemble financière et rapport financier.
 * Les données sont lues par `@/lib/finance-dashboard/queries` (bornées par la société de la session) ; ce fichier ne
 * fait que mettre en forme. Rendu uniquement pour ADMIN / SUPER_ADMIN, drapeau FINANCE_DASHBOARD_ENABLED actif.
 */
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import { cn } from "@/lib/utils"
import { centsToDisplayNumber, formatEuro } from "@/lib/billing/money"
import { serverNow } from "@/lib/billing/clock"
import {
  acceptanceBp, granularityFromParam, monthRangeFromParams, shareBp, startOfParisDay, yearRange,
  type FinanceReport, type Granularity, type MonthRange, type Split,
} from "@/lib/finance-dashboard/finance.core"
import { invoicesHref, quotesHref } from "@/lib/finance-dashboard/finance-links"
import { isAccountingModuleEnabled } from "@/lib/accounting/accounting-feature-flag"
import { activeWorksites, financeReport, lateTasks, pendingQuotes, unpaidSummary } from "@/lib/finance-dashboard/queries"
import { MaybeLink, PANEL } from "@/components/dashboard/DashboardBlocks"
import { QuoteBars, RevenueBars, SharePie } from "@/components/dashboard/finance/FinanceCharts"
import { FINANCE_COLORS } from "@/components/dashboard/finance/finance-colors"
import {
  ArrowRight, BarChart3, CheckCircle2, ClipboardList, FilePlus2, FileText, HardHat, Receipt, RefreshCw, TrendingUp, Wallet,
} from "@/components/icons/icones"

export type DashboardView = "apercu" | "finances"
export const viewFromParam = (v: string | undefined): DashboardView => (v === "finances" ? "finances" : "apercu")

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" })
const fmtDate = (d: Date | null) => (d ? dateFr.format(d) : "—")
const pctLabel = (bp: number | null) => (bp === null ? "—" : `${(bp / 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`)

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-pf-primary/60"

// ─── Onglets ─────────────────────────────────────────────────────────────────

export function FinanceTabs({ view }: { view: DashboardView }) {
  const tab = (v: DashboardView, label: string, href: string) => (
    <Link
      href={href}
      aria-current={view === v ? "page" : undefined}
      className={cn(
        "rounded-[9px] px-3.5 py-1.5 text-[13px] font-semibold transition-colors motion-reduce:transition-none", focus,
        view === v ? "bg-pf-card text-pf-primary-ink shadow-sm" : "text-pf-muted hover:text-pf-ink",
      )}
    >
      {label}
    </Link>
  )
  return (
    <nav aria-label="Vues du tableau de bord" className="inline-flex gap-1 rounded-xl border border-pf-line bg-pf-bg2 p-1">
      {tab("apercu", "Vue d'ensemble", "/dashboard")}
      {tab("finances", "Rapport financier", "/dashboard?vue=finances")}
    </nav>
  )
}

// ─── Briques ─────────────────────────────────────────────────────────────────

function PanelHeader({ icon: Icon, title, sub, href, linkLabel = "Voir tout" }: { icon: React.ElementType; title: string; sub?: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-[18px]">
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-pf-primary" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-pf-ink">{title}</h3>
          {sub && <p className="text-xs text-pf-muted">{sub}</p>}
        </div>
      </div>
      {href && (
        <Link href={href} className={cn("inline-flex shrink-0 items-center gap-1 rounded-lg border border-pf-line px-2.5 py-1.5 text-xs font-bold text-pf-primary-ink hover:bg-pf-primary-soft", focus)}>
          {linkLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  )
}

const TONE = {
  neutral: "bg-pf-bg2 text-pf-ink",
  paid: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  upcoming: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  overdue: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  unknown: "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300",
} as const

function Tile({ label, cents, tone, sub, href }: { label: string; cents: bigint; tone: keyof typeof TONE; sub?: string; href?: string }) {
  return (
    <MaybeLink href={href} label={href ? `${label} : ${formatEuro(cents)}, voir les factures` : undefined}
      className={cn("block min-w-0 rounded-lg border border-transparent px-3 py-2.5", TONE[tone])}>
      <p className="truncate text-xs font-semibold opacity-90">{label}</p>
      <p className="mt-0.5 truncate font-display text-lg font-extrabold tabular-nums">{formatEuro(cents)}</p>
      {sub && <p className="truncate text-[11px] opacity-80">{sub}</p>}
    </MaybeLink>
  )
}

/** Titre de bloc menant à la liste détaillée (« Revenus » → factures, « Devis… » → devis). */
function TitleLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={cn("rounded-sm text-[15px] font-bold text-pf-ink hover:text-pf-primary-ink hover:underline", focus)}>
      {children}
    </Link>
  )
}

function Badge({ tone, children }: { tone: "overdue" | "pending" | "ok"; children: React.ReactNode }) {
  const cls = tone === "overdue" ? TONE.overdue : tone === "ok" ? TONE.paid : "bg-pf-primary-soft text-pf-primary-ink"
  return <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold", cls)}>{children}</span>
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-6 text-center text-sm text-pf-muted">{children}</p>
}

const revenueBars = (r: FinanceReport) => r.series.map((s) => ({
  label: s.label,
  paid: centsToDisplayNumber(s.paid), upcoming: centsToDisplayNumber(s.upcoming),
  overdue: centsToDisplayNumber(s.overdue), unknown: centsToDisplayNumber(s.unknown),
}))

function SplitTiles({ r, range }: { r: FinanceReport; range: MonthRange }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      <Tile label="Facturé" cents={r.billedTTC} tone="neutral" sub="TTC, net d'avoirs" href={invoicesHref("all", range)} />
      <Tile label="Payé" cents={r.split.paid} tone="paid" sub={pctLabel(shareBp(r.split.paid, r.billedTTC))} href={invoicesHref("paid", range)} />
      <Tile label="À venir" cents={r.split.upcoming} tone="upcoming" sub="Échéance non passée" href={invoicesHref("upcoming", range)} />
      <Tile label="En retard" cents={r.split.overdue} tone="overdue" sub={pctLabel(shareBp(r.split.overdue, r.billedTTC))} href={invoicesHref("overdue", range)} />
    </div>
  )
}

function UnknownNote({ split }: { split: Split }) {
  if (split.unknown === BigInt(0)) return null
  return (
    <p className="text-xs text-pf-muted">
      Dont <span className="font-semibold text-pf-ink">{formatEuro(split.unknown)}</span> à vérifier : factures importées partiellement
      payées ou sans statut connu (le montant déjà réglé n&apos;est pas connu).{" "}
      <Link href="/factures/importees" className={cn("rounded-sm font-bold text-pf-primary-ink hover:underline", focus)}>Voir les factures importées →</Link>
    </p>
  )
}

/** Une lecture en échec n'empêche jamais l'accueil de s'afficher : bloc remplacé par un message, erreur journalisée sans donnée. */
async function readOrNull<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try { return await read() } catch (err) {
    console.error(`[tableau de bord financier] ${what}`, err instanceof Error ? err.name : "Error")
    return null
  }
}

function Unavailable({ title }: { title: string }) {
  return <section className={cn(PANEL, "px-5 py-4 text-sm text-pf-muted")}>{title} : indisponible pour le moment. Rechargez la page dans un instant.</section>
}

// ─── Listes ──────────────────────────────────────────────────────────────────

async function UnpaidPanel({ companyId, today }: { companyId: string; today: Date }) {
  const u = await readOrNull("impayés", () => unpaidSummary(prisma, companyId, today))
  if (!u) return <Unavailable title="Derniers impayés" />
  return (
    <section className={cn(PANEL, "pb-2")}>
      <PanelHeader icon={Wallet} title="Derniers impayés" sub={`${u.count} facture${u.count > 1 ? "s" : ""} en retard · ${formatEuro(u.totalCents)}`} href={invoicesHref("overdue")} />
      {u.latest.length === 0 ? <Empty>Aucune facture en retard de paiement.</Empty> : (
        <ul className="mt-2">
          {u.latest.map((i) => (
            <li key={i.key} className="border-t border-pf-line first:border-t-0">
              <Link href={i.href} className={cn("flex items-center gap-3 px-5 py-2.5 hover:bg-pf-bg2/60", focus)}>
                <div className="w-32 shrink-0">
                  <p className="truncate text-sm font-semibold text-pf-ink">{i.number}</p>
                  <p className="text-[11px] text-pf-muted">{fmtDate(i.issueDate)}</p>
                </div>
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-pf-ink">{i.clientName}</p>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-semibold tabular-nums text-pf-ink">{formatEuro(i.remainingCents)}</p>
                  <p className="text-[11px] text-pf-muted">Échue le {fmtDate(i.dueDate)}</p>
                </div>
                <Badge tone="overdue">En retard</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

async function PendingQuotesPanel({ companyId }: { companyId: string }) {
  const q = await readOrNull("devis en attente", () => pendingQuotes(prisma, companyId))
  if (!q) return <Unavailable title="Devis en attente" />
  return (
    <section className={cn(PANEL, "pb-2")}>
      <PanelHeader icon={FileText} title="Devis en attente" sub={`${q.count} devis · ${formatEuro(q.totalCents)} TTC`} href={quotesHref("SENT")} />
      {q.latest.length === 0 ? <Empty>Aucun devis envoyé en attente de réponse.</Empty> : (
        <ul className="mt-2">
          {q.latest.map((d) => (
            <li key={d.id} className="border-t border-pf-line first:border-t-0">
              <Link href={`/devis/${d.id}`} className={cn("flex items-center gap-3 px-5 py-2.5 hover:bg-pf-bg2/60", focus)}>
                <div className="w-32 shrink-0">
                  <p className="truncate text-sm font-semibold text-pf-ink">{d.number}</p>
                  <p className="text-[11px] text-pf-muted">{fmtDate(d.issueDate)}</p>
                </div>
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-pf-ink">{d.clientName}</p>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-pf-ink">{formatEuro(d.ttcCents)}</p>
                <Badge tone="pending">Envoyé</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

async function WorksitesPanel({ companyId, today }: { companyId: string; today: Date }) {
  const w = await readOrNull("chantiers", () => activeWorksites(prisma, companyId, today))
  if (!w) return <Unavailable title="Chantiers en cours" />
  return (
    <section className={cn(PANEL, "pb-2")}>
      <PanelHeader icon={HardHat} title="Chantiers en cours" sub={`${w.count} en cours${w.lateCount > 0 ? ` · ${w.lateCount} en retard` : ""}`} href="/chantiers?etat=active" />
      {w.latest.length === 0 ? <Empty>Aucun chantier en cours.</Empty> : (
        <ul className="mt-2">
          {w.latest.map((s) => (
            <li key={s.id} className="border-t border-pf-line first:border-t-0">
              <Link href={`/chantiers/${s.id}`} className={cn("flex items-center gap-3 px-5 py-2.5 hover:bg-pf-bg2/60", focus)}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-pf-ink">{s.name}{s.address ? <span className="font-normal text-pf-muted"> · {s.address}</span> : null}</p>
                  <p className="text-[11px] text-pf-muted">{fmtDate(s.startDate)} – {fmtDate(s.endDate)}</p>
                </div>
                {s.late ? <Badge tone="overdue">En retard</Badge> : <Badge tone="ok">Dans les temps</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

async function LateTasksPanel({ companyId, today, now }: { companyId: string; today: Date; now: Date }) {
  const t = await readOrNull("tâches", () => lateTasks(prisma, companyId, today, now))
  if (!t) return <Unavailable title="Tâches en retard" />
  return (
    <section className={cn(PANEL, "pb-2")}>
      <PanelHeader icon={ClipboardList} title="Tâches en retard" sub={`${t.count} tâche${t.count > 1 ? "s" : ""}`} href="/taches" />
      {t.latest.length === 0 ? <Empty>Aucune tâche en retard.</Empty> : (
        <ul className="mt-2">
          {t.latest.map((k) => (
            <li key={k.id} className="border-t border-pf-line first:border-t-0">
              <Link href="/taches" className={cn("flex items-center gap-3 px-5 py-2.5 hover:bg-pf-bg2/60", focus)}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-pf-ink">{k.title}</p>
                  <p className="truncate text-[11px] text-pf-muted">
                    {[k.assigneeName, k.worksiteName].filter(Boolean).join(" · ") || "Non assignée"}
                  </p>
                </div>
                <Badge tone="overdue">Échue le {fmtDate(k.dueDate)}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function QuickActions() {
  const action = (href: string, label: string, Icon: React.ElementType) => (
    <Link href={href} className={cn(PANEL, "flex flex-col items-center justify-center gap-2 px-3 py-5 text-center text-sm font-bold text-pf-ink transition-colors hover:border-pf-primary/50 hover:bg-pf-primary-soft motion-reduce:transition-none", focus)}>
      <Icon className="h-7 w-7 text-pf-primary" aria-hidden="true" />
      {label}
    </Link>
  )
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {action("/devis/nouveau", "Créer un devis", FilePlus2)}
      {action("/factures/nouvelle", "Créer une facture", Receipt)}
      {action("/factures-fournisseurs/nouvelle", "Créer une dépense", Wallet)}
    </div>
  )
}

// ─── Vue d'ensemble (haut de l'accueil) ──────────────────────────────────────

/** Bloc financier placé en tête de la vue d'ensemble ; le reste de l'accueil (planning, RH) suit, inchangé. */
export async function FinanceOverview({ companyId, year }: { companyId: string; year?: string }) {
  const now = serverNow()
  const today = startOfParisDay(now)
  const range = yearRange(year, now)
  const r = await readOrNull("revenus", () => financeReport(prisma, companyId, range, "mois", today))
  const y = Number(range.firstMonth.slice(0, 4))
  const currentYear = today.getUTCFullYear()

  return (
    <div className="space-y-4">
      <QuickActions />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {!r ? <Unavailable title="Revenus" /> : <section className={cn(PANEL, "space-y-4 px-5 pb-4 pt-[18px]")}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <TrendingUp className="mt-0.5 h-5 w-5 text-pf-primary" aria-hidden="true" />
                <div>
                  <h3><TitleLink href={invoicesHref("all", range)}>Revenus</TitleLink></h3>
                  <p className="text-xs text-pf-muted">{formatEuro(r.billedTTC)} facturés en {y}, dont {formatEuro(r.split.overdue)} en retard · TTC, par date de facture</p>
                </div>
              </div>
              <nav aria-label="Année" className="inline-flex gap-1 rounded-xl border border-pf-line bg-pf-bg2 p-1">
                {[currentYear - 2, currentYear - 1, currentYear].map((v) => (
                  <Link key={v} href={v === currentYear ? "/dashboard" : `/dashboard?annee=${v}`} aria-current={v === y ? "page" : undefined}
                    className={cn("rounded-[9px] px-2.5 py-1 text-xs font-semibold", focus, v === y ? "bg-pf-card text-pf-primary-ink shadow-sm" : "text-pf-muted hover:text-pf-ink")}>
                    {v}
                  </Link>
                ))}
              </nav>
            </div>
            <SplitTiles r={r} range={range} />
            <RevenueBars data={revenueBars(r)} />
            <UnknownNote split={r.split} />
          </section>}
          <UnpaidPanel companyId={companyId} today={today} />
        </div>
        <div className="space-y-4">
          <PendingQuotesPanel companyId={companyId} />
          <WorksitesPanel companyId={companyId} today={today} />
          <LateTasksPanel companyId={companyId} today={today} now={now} />
        </div>
      </div>
    </div>
  )
}

// ─── Rapport financier (onglet) ──────────────────────────────────────────────

const GRANULARITIES: { v: Granularity; l: string }[] = [{ v: "mois", l: "Mensuel" }, { v: "trimestre", l: "Trimestriel" }, { v: "total", l: "Total" }]

function SummaryRow({ label, cents, color, strong, href }: { label: string; cents: bigint; color?: string; strong?: boolean; href?: string }) {
  return (
    <MaybeLink href={href} className={cn("flex items-center justify-between gap-3 px-5 py-2", strong && "bg-pf-bg2/70 py-3")}>
      <span className={cn("flex items-center gap-2 text-sm", strong ? "font-bold text-pf-ink" : "text-pf-muted")}>
        {color && <span className="h-0.5 w-3.5 rounded" style={{ background: color }} aria-hidden="true" />}
        {label}
      </span>
      <span className={cn("tabular-nums", strong ? "text-base font-extrabold" : "text-sm font-semibold", cents < BigInt(0) ? "text-red-600" : "text-pf-ink")}>{formatEuro(cents)}</span>
    </MaybeLink>
  )
}

/** Grande tuile du rapport (montant et part du facturé), cliquable vers les factures correspondantes. */
function BigTile({ label, cents, color, sub, href }: { label: string; cents: bigint; color: string; sub: string; href: string }) {
  return (
    <MaybeLink href={href} label={`${label} : ${formatEuro(cents)}, voir les factures`} className={cn(PANEL, "block p-5")}>
      <p className="text-sm font-bold text-pf-ink">{label}</p>
      <p className={cn("mt-4 font-display text-[28px] font-extrabold tabular-nums", color)}>{formatEuro(cents)}</p>
      <p className="text-xs text-pf-muted">{sub}</p>
    </MaybeLink>
  )
}

export async function FinanceReportView({ companyId, params }: { companyId: string; params: { du?: string; au?: string; par?: string } }) {
  const now = serverNow()
  const today = startOfParisDay(now)
  const range = monthRangeFromParams(params.du, params.au, now)
  const granularity = granularityFromParam(params.par)
  const r = await readOrNull("rapport", () => financeReport(prisma, companyId, range, granularity, today))
  if (!r) return <Unavailable title="Rapport financier" />
  const accept = acceptanceBp(r.quotes)
  // Factures fournisseurs et comptabilité n'existent que module comptable actif : sans lui, pas de lien vers une page absente.
  const accounting = isAccountingModuleEnabled()
  const splitPie = [
    { name: "Payé", value: centsToDisplayNumber(r.split.paid), color: FINANCE_COLORS.paid },
    { name: "À venir", value: centsToDisplayNumber(r.split.upcoming), color: FINANCE_COLORS.upcoming },
    { name: "En retard", value: centsToDisplayNumber(r.split.overdue), color: FINANCE_COLORS.overdue },
    { name: "À vérifier", value: centsToDisplayNumber(r.split.unknown), color: FINANCE_COLORS.unknown },
  ]
  const quotePie = [
    { name: "Acceptés", value: r.quotes.accepted, color: FINANCE_COLORS.accepted },
    { name: "Refusés", value: r.quotes.refused, color: FINANCE_COLORS.refused },
    { name: "Expirés", value: r.quotes.expired, color: FINANCE_COLORS.expired },
    { name: "En attente", value: r.quotes.pending, color: FINANCE_COLORS.pending },
  ]
  const input = "h-9 rounded-lg border border-pf-line bg-pf-card px-2.5 text-sm text-pf-ink " + focus

  return (
    <div className="space-y-5">
      <form method="get" action="/dashboard" className="flex flex-wrap items-end justify-end gap-2.5" aria-label="Filtres du rapport financier">
        <input type="hidden" name="vue" value="finances" />
        <label className="flex flex-col gap-1 text-xs font-semibold text-pf-muted">Du
          <input type="month" name="du" defaultValue={range.firstMonth} className={input} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-pf-muted">Au
          <input type="month" name="au" defaultValue={range.lastMonth} className={input} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-pf-muted">Regroupement
          <select name="par" defaultValue={granularity} className={input}>
            {GRANULARITIES.map((g) => <option key={g.v} value={g.v}>{g.l}</option>)}
          </select>
        </label>
        <button type="submit" className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg bg-pf-primary px-3.5 text-sm font-bold text-white hover:bg-pf-primary/90", focus)}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualiser
        </button>
      </form>
      <p className="-mt-2 text-right text-[11px] text-pf-muted">36 mois au plus · montants TTC sauf mention HT · factures natives et importées</p>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className={cn(PANEL, "px-5 pb-4 pt-[18px]")}>
          <h3><TitleLink href={invoicesHref("all", range)}>Répartition du facturé</TitleLink></h3>
          <p className="text-xs text-pf-muted">Factures émises sur la période, selon leur état à ce jour</p>
          <SharePie data={splitPie} unit="euro" emptyLabel="Aucune facture sur la période." />
        </section>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BigTile label="Facturé" cents={r.billedTTC} color="text-pf-ink" sub="TTC, net d'avoirs" href={invoicesHref("all", range)} />
          <BigTile label="Payé" cents={r.split.paid} color="text-emerald-600" sub={`${pctLabel(shareBp(r.split.paid, r.billedTTC))} du facturé`} href={invoicesHref("paid", range)} />
          <BigTile label="À venir" cents={r.split.upcoming} color="text-amber-600" sub={`${pctLabel(shareBp(r.split.upcoming, r.billedTTC))} du facturé`} href={invoicesHref("upcoming", range)} />
          <BigTile label="En retard de paiement" cents={r.split.overdue} color="text-red-600" sub={`${pctLabel(shareBp(r.split.overdue, r.billedTTC))} du facturé`} href={invoicesHref("overdue", range)} />
        </div>
      </div>
      <UnknownNote split={r.split} />

      <section className={cn(PANEL, "px-5 pb-4 pt-[18px]")}>
        <div className="flex items-start gap-2.5">
          <BarChart3 className="mt-0.5 h-5 w-5 text-pf-primary" aria-hidden="true" />
          <div>
            <h3><TitleLink href={invoicesHref("all", range)}>Revenus par {granularity === "mois" ? "mois" : granularity === "trimestre" ? "trimestre" : "période"}</TitleLink></h3>
            <p className="text-xs text-pf-muted">Par date de facture</p>
          </div>
        </div>
        <RevenueBars data={revenueBars(r)} />
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className={cn(PANEL, "overflow-hidden pt-[18px]")}>
          <h3 className="px-5 pb-2"><TitleLink href={invoicesHref("all", range)}>Bilan de la période</TitleLink></h3>
          <SummaryRow label="Facturé (TTC)" cents={r.billedTTC} color={FINANCE_COLORS.pending} href={invoicesHref("all", range)} />
          <SummaryRow label="Payé" cents={r.split.paid} color={FINANCE_COLORS.paid} href={invoicesHref("paid", range)} />
          <SummaryRow label="En retard de paiement" cents={r.split.overdue} color={FINANCE_COLORS.overdue} href={invoicesHref("overdue", range)} />
          <SummaryRow label="À venir" cents={r.split.upcoming} color={FINANCE_COLORS.upcoming} href={invoicesHref("upcoming", range)} />
          <SummaryRow label="Devisé (devis émis)" cents={r.quotedTTC} color={FINANCE_COLORS.quoted} href={quotesHref(undefined, range)} />
          <SummaryRow label="Avoirs déduits" cents={r.creditsTTC + r.unlinkedCreditsTTC} color={FINANCE_COLORS.unknown} href={invoicesHref("all", range)} />
          <div className="mt-1 border-t border-pf-line" />
          <SummaryRow label="Facturé HT" cents={r.revenueHT} href={invoicesHref("all", range)} />
          <SummaryRow label="Dépenses HT (factures fournisseurs validées)" cents={r.expensesHT} href={accounting ? "/factures-fournisseurs" : undefined} />
          <SummaryRow label="Marge HT" cents={r.marginHT} strong href={accounting ? "/comptabilite" : undefined} />
        </section>
        <UnpaidPanel companyId={companyId} today={today} />
      </div>

      <h2 className="px-1 pt-2 text-lg font-bold text-pf-ink">
        <Link href={quotesHref(undefined, range)} className={cn("rounded-sm hover:text-pf-primary-ink hover:underline", focus)}>Rapports sur vos devis</Link>
      </h2>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className={cn(PANEL, "px-5 pb-4 pt-[18px]")}>
          <h3><TitleLink href={quotesHref(undefined, range)}>Devis acceptés et refusés</TitleLink></h3>
          <p className="text-xs text-pf-muted">{r.quotes.total} devis émis sur la période (hors brouillons)</p>
          <QuoteBars data={r.quoteSeries.map((s) => ({ label: s.label, total: s.total, pending: s.pending, accepted: s.accepted, refused: s.refused, expired: s.expired }))} />
        </section>
        <section className={cn(PANEL, "px-5 pb-4 pt-[18px]")}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3><TitleLink href={quotesHref("ACCEPTED", range)}>Taux d&apos;acceptation</TitleLink></h3>
              <p className="text-xs text-pf-muted">Acceptés ÷ (acceptés + refusés + expirés)</p>
            </div>
            <p className="flex items-center gap-1.5 font-display text-2xl font-extrabold tabular-nums text-pf-ink">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />{pctLabel(accept)}
            </p>
          </div>
          <SharePie data={quotePie} unit="count" emptyLabel="Aucun devis sur la période." />
        </section>
      </div>
    </div>
  )
}
