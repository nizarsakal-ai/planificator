import { cn, formatDate, getInitials } from "@/lib/utils"
import { travelLabel, type InterventionExtras } from "@/lib/dashboard/next-intervention-extras"
import { CountUp } from "@/components/dashboard/DashboardMotion"
import type { NextIntervention } from "@/components/dashboard/NextInterventionCard"

/**
 * Briques du tableau de bord (design violet bleuté) : en-tête d'accueil, cartes de chiffres, cases du mois, agenda,
 * pastilles d'état et préparation des données de la fiche « Prochaine intervention ». Rendu serveur ; seules les
 * animations (CountUp) sont côté navigateur.
 */

// ─── Briques visuelles (design violet bleuté) ──────────────────────────────────

/** Teintes adoucies des icônes, une par famille (jetons `pf`, suivent l'Apparence). */
export const TINTS = {
  blue: "bg-pf-plan-soft text-pf-plan",
  green: "bg-pf-team-soft text-pf-team",
  orange: "bg-pf-hotel-soft text-pf-hotel",
  purple: "bg-pf-primary-soft text-pf-primary",
  slate: "bg-pf-truck-soft text-pf-truck",
  amber: "bg-pf-hotel-soft text-pf-hotel",
} as const

export type Tint = keyof typeof TINTS

/** Pastille d'icône en forme de feuille (rappel du logo). */
export const LEAF = "rounded-[58%_16%_58%_16%]"

/** Surface de carte du tableau de bord (remplace la carte partagée : vrai thème sombre via les jetons). */
export const PANEL = "rounded-[20px] border border-pf-line bg-pf-card text-pf-ink shadow-[0_1px_2px_rgb(var(--pf-ink)/0.04),0_18px_36px_-26px_rgb(var(--pf-primary)/0.35)]"

export interface HeroProps {
  greeting: string
  firstName: string
  dateLabel: string
  roleLabel: string
}

/** En-tête d'accueil : date, salutation en grand (sans emoji), rôle, résumé ; actions à droite. */
export function DashboardHero({
  greeting, firstName, dateLabel, roleLabel, lead, actions,
}: HeroProps & { lead?: string; actions?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="text-[11.5px] font-bold uppercase tracking-[0.12em] text-pf-muted">{dateLabel}</p>
        <h1 className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-display text-[28px] font-extrabold leading-tight tracking-[-0.035em] text-pf-ink [overflow-wrap:anywhere] md:text-[32px]">
          {firstName ? `${greeting} ${firstName}` : greeting}
          <span className="rounded-full bg-pf-primary-soft px-3 py-1 text-[11.5px] font-bold tracking-normal text-pf-primary-ink">
            {roleLabel}
          </span>
        </h1>
        {lead && <p className="mt-1 text-[14.5px] text-pf-muted">{lead}</p>}
      </div>
      {actions && <div className="shrink-0 [&_button]:w-full md:[&_button]:w-auto">{actions}</div>}
    </section>
  )
}

export function SectionHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3 px-1">
      <h2 className="text-[11.5px] font-bold uppercase tracking-[0.09em] text-pf-muted">{title}</h2>
      {children}
    </div>
  )
}

export function StatCard({
  title,
  value,
  icon: Icon,
  description,
  color = "blue",
}: {
  title: string
  value: number | string
  icon: React.ElementType
  description?: string
  color?: Tint
}) {
  return (
    <div className={cn(PANEL, "group flex items-center gap-3 p-3.5 transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none")}>
      <div className={cn("grid h-11 w-11 shrink-0 place-items-center transition-[border-radius,transform] duration-500 group-hover:rounded-[16%_58%_16%_58%] motion-reduce:transition-none", LEAF, TINTS[color])}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold text-pf-ink">{title}</p>
        {description && <p className="truncate text-xs text-pf-muted">{description}</p>}
      </div>
      <div className={cn("shrink-0 font-display font-extrabold leading-none tracking-[-0.03em] text-pf-ink tabular-nums", typeof value === "number" ? "text-[26px]" : "max-w-[45%] truncate text-lg")}>
        {typeof value === "number" ? <CountUp value={value} /> : value}
      </div>
    </div>
  )
}

/** Case de la bande « Ce mois-ci » ; les séparateurs suivent la grille 2 × 2 (mobile) puis 4 colonnes. */
export const MONTH_CELL_BORDERS = ["", "border-l", "border-t lg:border-l lg:border-t-0", "border-l border-t lg:border-t-0"]

export function MonthCell({
  index, title, value, unit, icon: Icon, description, color, warn = false,
}: {
  index: number
  title: string
  value: number
  unit?: string
  icon: React.ElementType
  description: string
  color: Tint
  warn?: boolean
}) {
  return (
    <div className={`flex flex-col gap-2 border-pf-line p-4 md:px-5 md:py-[18px] ${MONTH_CELL_BORDERS[index]}`}>
      <p className="flex items-center gap-2 text-[12.5px] font-bold text-pf-ink">
        <span className={cn("grid h-7 w-7 shrink-0 place-items-center", LEAF, TINTS[color])}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        {title}
      </p>
      <p className={cn("font-display text-[28px] font-extrabold leading-none tracking-[-0.03em] tabular-nums md:text-[32px]", warn ? "text-pf-hotel" : "text-pf-ink")}>
        <CountUp value={value} />
        {unit && <span className="ml-0.5 text-base font-bold text-pf-muted">{unit}</span>}
      </p>
      <p className="text-xs text-pf-muted">{description}</p>
    </div>
  )
}

export function DateTile({ date }: { date: Date }) {
  return (
    <div className={cn("flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-[14px] bg-pf-primary-soft")}>
      <span className="font-display text-lg font-extrabold leading-none text-pf-primary-ink">
        {new Intl.DateTimeFormat("fr-FR", { day: "2-digit" }).format(date)}
      </span>
      <span className="mt-1 text-[10px] font-bold uppercase tracking-wider text-pf-muted">
        {new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(date)}
      </span>
    </div>
  )
}

export const PILL = {
  ok: "bg-pf-accent-soft text-pf-accent-ink",
  wait: "bg-pf-hotel-soft text-pf-hotel",
  ko: "bg-pf-doc-soft text-pf-doc",
  plan: "bg-pf-primary-soft text-pf-primary-ink",
} as const

export function Pill({ tone, children }: { tone: keyof typeof PILL; children: React.ReactNode }) {
  return (
    <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${PILL[tone]}`}>{children}</span>
  )
}

export function AgendaRow({ date, title, children }: { date: Date; title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5 border-pf-line px-3 py-2.5 [&+&]:border-t">
      <DateTile date={date} />
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-pf-ink">{title}</p>
        <p className="text-xs text-pf-muted">{formatDate(date)}</p>
      </div>
      {children}
    </div>
  )
}

// ─── Prochaine intervention (données pour la fiche trajet) ───────────────────

/** Jour civil UTC d'une date @db.Date (journée complète, sans heure). */
export function dayNumber(date: Date): number {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86_400_000)
}

/** « Aujourd'hui », « Demain », « Dans 3 jours » — calculé sur le serveur, en jours civils. */
export function relativeDayLabel(date: Date, now: Date = new Date()): string {
  const diff = dayNumber(date) - Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000)
  if (diff <= 0) return "Aujourd'hui"
  if (diff === 1) return "Demain"
  return `Dans ${diff} jours`
}

export function shortDateLabel(date: Date): string {
  const label = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }).format(date)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function toNextIntervention(input: {
  date: Date
  status: string
  worksite: { id: string; name: string; address: string | null }
  team?: { name: string; members: { employee: { firstName: string; lastName: string } }[] } | null
}, extras?: InterventionExtras): NextIntervention {
  const members = input.team?.members ?? []
  return {
    href: `/chantiers/${input.worksite.id}`,
    worksiteName: input.worksite.name,
    address: input.worksite.address,
    whenLabel: relativeDayLabel(input.date),
    dateLabel: shortDateLabel(input.date),
    status: input.status === "CONFIRMED" ? "CONFIRMED" : "PENDING",
    teamName: input.team?.name ?? null,
    initials: members.slice(0, 3).map((m) => getInitials(`${m.employee.firstName} ${m.employee.lastName}`)),
    memberCount: members.length,
    travelLabel: extras?.travel ? travelLabel(extras.travel) : null,
    preparation: extras?.preparation ?? null,
  }
}

/** Début du jour courant (UTC) : une affectation datée d'aujourd'hui reste « à venir » toute la journée. */
export function startOfTodayUtc(): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
}


/** Prénom de l'accueil : premier mot du nom ; rien si le compte n'a pas de nom (nom vide ou adresse e-mail). */
export function greetingFirstName(name: string | null | undefined): string {
  const first = name?.trim().split(/\s+/)[0] ?? ""
  return first.includes("@") ? "" : first
}
