import Link from "next/link"
import { PageBanner } from "@/components/layout/PageBanner"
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

/** Ancienne pastille en forme de feuille : simple coin de 6 px (charte graphique). */
export const LEAF = "rounded-md"

/** Surface de carte du tableau de bord (remplace la carte partagée : vrai thème sombre via les jetons). */
export const PANEL = "rounded-lg border border-pf-line bg-pf-card text-pf-ink"

export interface HeroProps {
  greeting: string
  firstName: string
  dateLabel: string
  /** Logo de la société active (adresse courte d'affichage) ; absent si la société n'en a pas. */
  logo: { src: string; companyName: string } | null
}

/** En-tête d'accueil : logo de la société, date, salutation en grand (sans emoji), résumé ; actions dans le bandeau, dessous sur mobile. */
export function DashboardHero({
  greeting, firstName, dateLabel, logo, lead, actions,
}: HeroProps & { lead?: string; actions?: React.ReactNode }) {
  return (
    <section className="relative">
      <PageBanner
        theme="dashboard"
        eyebrow={dateLabel}
        leading={logo && (
          // Fichier PNG validé et enregistré par le serveur, sans chargement externe.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo.src} alt={`Logo ${logo.companyName}`} className="h-12 w-[88px] rounded-md object-contain p-1 sm:h-[72px] sm:w-36 sm:p-1.5" style={{ backgroundColor: "#ffffff" }} />
        )}
        title={<span className="[overflow-wrap:anywhere]">{firstName ? `${greeting} ${firstName}` : greeting}</span>}
        subtitle={lead}
      />
      {actions && (
        <div className="mt-3 [&_button]:w-full md:absolute md:right-6 md:top-1/2 md:mt-0 md:-translate-y-1/2 md:[&_button]:w-auto md:[&_button]:bg-pf-card md:[&_button]:text-pf-primary-ink md:[&_button:hover]:bg-pf-primary-soft">
          {actions}
        </div>
      )}
    </section>
  )
}

/** Effet commun des blocs cliquables du tableau de bord (survol discret, anneau de focus clavier). */
export const CLICKABLE = "outline-none transition-colors hover:border-pf-primary/50 hover:bg-pf-primary-soft/40 focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none"

/** Bloc qui devient un lien quand `href` est fourni (sinon simple conteneur) : tout chiffre du tableau de bord mène à sa page. */
export function MaybeLink({ href, className, label, children }: { href?: string; className?: string; label?: string; children: React.ReactNode }) {
  if (!href) return <div className={className}>{children}</div>
  return <Link href={href} aria-label={label} className={cn(className, CLICKABLE)}>{children}</Link>
}

export function SectionHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3 px-1">
      <h2 className="text-[13px] font-semibold text-pf-muted">{title}</h2>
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
  href,
}: {
  title: string
  value: number | string
  icon: React.ElementType
  description?: string
  color?: Tint
  /** Page ouverte au clic (liste correspondante). */
  href?: string
}) {
  return (
    <MaybeLink href={href} label={href ? `${title} : ${value}${description ? ` (${description})` : ""}` : undefined} className={cn(PANEL, "flex items-center gap-3 p-3.5")}>
      <Icon className="h-5 w-5 shrink-0 text-pf-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold text-pf-ink">{title}</p>
        {description && <p className="truncate text-xs text-pf-muted">{description}</p>}
      </div>
      <div className={cn("shrink-0 font-display font-extrabold leading-none tracking-[-0.03em] text-pf-ink tabular-nums", typeof value === "number" ? "text-[26px]" : "max-w-[45%] truncate text-lg")}>
        {typeof value === "number" ? <CountUp value={value} /> : value}
      </div>
    </MaybeLink>
  )
}

/** Case de la bande « Ce mois-ci » ; les séparateurs suivent la grille 2 × 2 (mobile) puis 4 colonnes. */
export const MONTH_CELL_BORDERS = ["", "border-l", "border-t lg:border-l lg:border-t-0", "border-l border-t lg:border-t-0"]

export function MonthCell({
  index, title, value, unit, icon: Icon, description, color, warn = false, href,
}: {
  index: number
  title: string
  value: number
  unit?: string
  icon: React.ElementType
  description: string
  color: Tint
  warn?: boolean
  href?: string
}) {
  return (
    <MaybeLink
      href={href}
      label={href ? `${title} : ${value}${unit ? ` ${unit}` : ""} (${description})` : undefined}
      className={`flex flex-col gap-2 border-pf-line p-4 md:px-5 md:py-[18px] ${MONTH_CELL_BORDERS[index]}`}
    >
      <p className="flex items-center gap-2 text-[12.5px] font-bold text-pf-ink">
        <Icon className="h-4 w-4 shrink-0 text-pf-muted" aria-hidden="true" />
        {title}
      </p>
      <p className={cn("font-display text-[28px] font-extrabold leading-none tracking-[-0.03em] tabular-nums md:text-[32px]", warn ? "text-pf-hotel" : "text-pf-ink")}>
        <CountUp value={value} />
        {unit && <span className="ml-0.5 text-base font-bold text-pf-muted">{unit}</span>}
      </p>
      <p className="text-xs text-pf-muted">{description}</p>
    </MaybeLink>
  )
}

export function DateTile({ date }: { date: Date }) {
  return (
    <div className={cn("flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-pf-primary-soft")}>
      <span className="font-display text-lg font-extrabold leading-none text-pf-primary-ink">
        {new Intl.DateTimeFormat("fr-FR", { day: "2-digit" }).format(date)}
      </span>
      <span className="mt-1 text-[10px] font-bold text-pf-muted">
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

export function AgendaRow({ date, title, href, children }: { date: Date; title: string; href?: string; children: React.ReactNode }) {
  return (
    <MaybeLink href={href} className="flex items-center gap-3.5 rounded-md border-pf-line px-3 py-2.5 [&+&]:border-t">
      <DateTile date={date} />
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-pf-ink">{title}</p>
        <p className="text-xs text-pf-muted">{formatDate(date)}</p>
      </div>
      {children}
    </MaybeLink>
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
