import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import Link from "next/link"
import { ArrowRight, BedDouble, CalendarCheck, FileText, Truck, Users } from "@/components/icons/icones"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"
import { FadeUp, InView } from "@/components/landing/LandingMotion"
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/seo/site"

// SEO : titre et description de la page d'accueil publique (le gabarit « %s | Planificator » ne s'applique pas ici).
export const metadata: Metadata = {
  title: { absolute: SITE_TITLE },
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: "/", siteName: SITE_NAME, title: SITE_TITLE, description: SITE_DESCRIPTION, locale: "fr_FR" },
  twitter: { card: "summary", title: SITE_TITLE, description: SITE_DESCRIPTION },
}

/** Données structurées : décrit le logiciel, sans note ni prix (aucune donnée non vérifiable). */
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: SITE_NAME,
  alternateName: "Planificator",
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  inLanguage: "fr",
}

/** Modules mis en avant (icônes en feuille, teintes adoucies des jetons `pf`). */
const MODULES = [
  { icon: CalendarCheck, label: "Planning",     tint: "bg-pf-plan-soft text-pf-plan" },
  { icon: Users,         label: "Équipes",      tint: "bg-pf-team-soft text-pf-team" },
  { icon: BedDouble,     label: "Hébergements", tint: "bg-pf-hotel-soft text-pf-hotel" },
  { icon: Truck,         label: "Véhicules",    tint: "bg-pf-truck-soft text-pf-truck" },
  { icon: FileText,      label: "Documents",    tint: "bg-pf-doc-soft text-pf-doc" },
]

const PILLARS = [
  { icon: CalendarCheck, title: "Anticiper",   desc: "Planifiez vos interventions et vos ressources avec sérénité.",              tint: "bg-pf-team-soft text-pf-team" },
  { icon: Users,         title: "Coordonner",  desc: "Alignez équipes, hébergements et véhicules au même endroit.",               tint: "bg-pf-plan-soft text-pf-plan" },
  { icon: FileText,      title: "Retrouver",   desc: "Centralisez vos documents et accédez vite aux informations clés.",          tint: "bg-pf-doc-soft text-pf-doc" },
]

/** Exemple de semaine (aperçu illustratif, données fictives). */
const WEEK = [
  { day: "Lun. 16", slots: [{ t: "08 h · Installation Atlas", tone: "p" }, { t: "14 h · Repérage Boréal", tone: "g" }] },
  { day: "Mar. 17", slots: [{ t: "09 h · Montage Boréal", tone: "p" }, { t: "14 h · Coordination Atlas", tone: "p" }] },
  { day: "Mer. 18", slots: [{ t: "10 h · Contrôle Atlas", tone: "g" }] },
] as const

const LEAF = "rounded-lg"

export default async function HomePage() {
  const session = await auth()

  // Utilisateur connecté → redirection immédiate
  if (session?.user) {
    const { role } = session.user
    if (role === "SUPER_ADMIN") redirect("/super-admin/entreprises")
    if (role === "CLIENT")      redirect("/mes-chantiers")
    redirect("/dashboard")
  }

  // Visiteur non connecté → page d'accueil
  return (
    <div className="min-h-screen bg-pf-bg text-pf-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }} />
      <div className="mx-auto max-w-[1360px] px-6 lg:px-10">
        {/* Barre du site */}
        <header className="flex items-center justify-between gap-3 border-b border-pf-line py-5 sm:gap-6">
          <Link href="/" className="flex items-center gap-2 text-[20px] font-bold tracking-[-0.02em] sm:gap-2.5 sm:text-[24px]">
            <PlanificatorMark className="h-7 w-7 sm:h-9 sm:w-9" />
            Planificator
          </Link>
          <nav className="hidden items-center gap-9 text-[15px] font-semibold text-pf-ink/80 md:flex" aria-label="Sections">
            <a href="#modules" className="hover:text-pf-ink">Modules</a>
            <a href="#fonctionnement" className="hover:text-pf-ink">Fonctionnement</a>
            <Link href="/pilote" className="hover:text-pf-ink">Offre Pilote</Link>
          </nav>
          <Link
            href="/login"
            className="group inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-pf-primary px-3 py-2.5 text-[14px] font-semibold text-white min-[360px]:px-3.5 sm:gap-2 sm:px-5 sm:py-3 sm:text-[15px] transition-[filter] hover:brightness-110 motion-reduce:transition-none"
          >
            Se connecter <ArrowRight className="hidden h-4 w-4 transition-transform min-[360px]:block group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
          </Link>
        </header>

        {/* Hero */}
        <section className="grid items-center gap-12 py-14 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:py-16">
          <div>
            <FadeUp>
              <h1 className="text-[38px] font-bold leading-[1.08] tracking-[-0.025em] sm:text-[48px] lg:text-[56px]">
                Le planning de vos équipes, de vos chantiers et de vos véhicules.
              </h1>
            </FadeUp>
            <FadeUp delay={0.15} className="mt-6">
              <p className="max-w-[30em] text-[19px] leading-relaxed text-pf-muted">
                Planning, équipes, hébergements, véhicules et documents réunis dans un seul espace de travail clair.
              </p>
            </FadeUp>
            <FadeUp delay={0.25} className="mt-9 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="group inline-flex items-center gap-2.5 rounded-md bg-pf-primary px-6 py-3.5 text-base font-semibold text-white transition-[filter] hover:brightness-110 motion-reduce:transition-none"
              >
                Accéder à l&apos;application <ArrowRight className="h-[18px] w-[18px] transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
              </Link>
              <a href="#modules" className="inline-flex items-center rounded-md border border-pf-line bg-pf-card px-6 py-3.5 text-base font-medium text-pf-ink transition-colors hover:bg-pf-bg2">
                Découvrir les modules
              </a>
            </FadeUp>
            <p className="mt-4 text-xs text-pf-muted">Accès sur invitation — sécurisé par entreprise</p>
          </div>

          {/* Aperçu de l'application (illustration, données fictives) */}
          <div className="relative">
            <FadeUp delay={0.2}>
              <AppPreview />
            </FadeUp>
            <p className="relative mt-3.5 text-right text-sm italic text-pf-muted">Interface illustrative — données de démonstration</p>
          </div>
        </section>

        {/* Modules */}
        <section id="modules" className="grid grid-cols-2 gap-4 pb-16 md:grid-cols-3 lg:grid-cols-5">
          {MODULES.map((module, index) => (
            <InView key={module.label} delay={index * 0.08}>
              <div className="flex items-center gap-3 rounded-[12px] border border-pf-line bg-pf-card p-4 text-[16px] font-semibold">
                <span className={`grid h-10 w-10 shrink-0 place-items-center ${LEAF} ${module.tint}`}>
                  <module.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                {module.label}
              </div>
            </InView>
          ))}
        </section>
      </div>

      {/* Organisation */}
      <section id="fonctionnement" className="bg-pf-bg2 py-16">
        <div className="mx-auto max-w-[1360px] px-6 lg:px-10">
          <h2 className="mb-8 text-[34px] font-bold leading-tight tracking-[-0.025em] md:text-[46px]">Ce que Planificator change au quotidien</h2>
          <div className="grid gap-5 md:grid-cols-3">
            {PILLARS.map((pillar, index) => (
              <InView key={pillar.title} delay={index * 0.1}>
                <div className="flex h-full gap-4 rounded-[12px] border border-pf-line bg-pf-card p-6">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center ${LEAF} ${pillar.tint}`}>
                    <pillar.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="mb-2 text-[24px] font-bold tracking-[-0.02em]">{pillar.title}</h3>
                    <p className="text-[16px] leading-relaxed text-pf-muted">{pillar.desc}</p>
                  </div>
                </div>
              </InView>
            ))}
          </div>
        </div>
      </section>

      {/* Semaine */}
      <section className="py-20">
        <div className="mx-auto grid max-w-[1360px] items-center gap-12 px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-10">
          <InView>
            <h2 className="mb-5 text-[34px] font-bold leading-tight tracking-[-0.025em] md:text-[46px]">Toute la semaine des équipes, sur un seul écran.</h2>
            <p className="max-w-[30em] text-[19px] leading-relaxed text-pf-muted">
              Repérez les créneaux libres, attribuez une mission à la bonne équipe et retrouvez les documents de l&apos;intervention.
            </p>
            <Link href="/login" className="group mt-8 inline-flex items-center gap-2.5 rounded-md bg-pf-primary px-6 py-3.5 text-base font-semibold text-white transition-[filter] hover:brightness-110 motion-reduce:transition-none">
              Se connecter <ArrowRight className="h-[18px] w-[18px] transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
            </Link>
          </InView>
          <InView delay={0.1}>
            <div>
              <div className="rounded-lg border border-pf-line bg-pf-card p-6">
                <p className="flex items-center gap-2.5 text-pf-muted"><CalendarCheck className="h-5 w-5" aria-hidden="true" /> Semaine du 16 au 20 juin</p>
                <p className="my-4 text-[22px] font-bold">Planning des équipes</p>
                <div className="grid grid-cols-3 gap-2.5">
                  {WEEK.map((column) => (
                    <div key={column.day} className="min-h-[170px] rounded-xl bg-pf-bg2 p-3">
                      <p className="mb-2.5 text-sm font-semibold">{column.day}</p>
                      {column.slots.map((slot) => (
                        <p key={slot.t} className={`mb-2 rounded-[9px] p-2.5 text-sm leading-snug ${slot.tone === "p" ? "bg-pf-primary-soft text-pf-primary-ink" : "bg-pf-accent-soft text-pf-accent-ink"}`}>{slot.t}</p>
                      ))}
                    </div>
                  ))}
                </div>
                <p className="mt-3.5 flex items-center gap-2.5 rounded-xl bg-pf-bg2 p-3.5 text-sm font-semibold"><FileText className="h-5 w-5" aria-hidden="true" /> 5 interventions sur la semaine</p>
              </div>
            </div>
          </InView>
        </div>
      </section>

      <footer className="border-t border-pf-line py-8 text-center text-xs text-pf-muted">
        © {new Date().getFullYear()} Planificator · Planning d&apos;équipes et d&apos;interventions
      </footer>
    </div>
  )
}

/** Aperçu statique de l'application pour la page d'accueil (aucune donnée réelle). */
function AppPreview() {
  const bars = [
    { team: "Équipe A", items: [{ left: "1%", width: "36%", label: "Intervention – Lyon", tone: "p" }, { left: "61%", width: "38%", label: "Intervention – Annecy", tone: "g" }] },
    { team: "Équipe B", items: [{ left: "21%", width: "42%", label: "Intervention – Grenoble", tone: "g" }] },
    { team: "Équipe C", items: [{ left: "17%", width: "58%", label: "Intervention – Chambéry", tone: "p" }] },
  ]
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] overflow-hidden rounded-lg border border-pf-line bg-pf-card text-[12.5px] sm:grid-cols-[170px_minmax(0,1fr)]" aria-hidden="true">
      <div className="flex flex-col gap-1 border-r border-pf-line p-4">
        <p className="mb-4 flex items-center gap-2 px-1 text-[16px] font-bold tracking-[-0.02em]"><PlanificatorMark className="h-6 w-6" />Planificator</p>
        {["Vue d'ensemble", "Planning", "Équipes", "Hébergements", "Véhicules", "Documents"].map((label, index) => (
          <p key={label} className={`rounded-[10px] px-2.5 py-2 font-semibold ${index === 0 ? "bg-pf-primary-soft text-pf-primary-ink" : "text-pf-ink/75"}`}>{label}</p>
        ))}
      </div>
      <div className="min-w-0 p-4">
        <p className="mb-4 text-[20px] font-bold tracking-[-0.02em]">Vue d&apos;ensemble</p>
        <div className="mb-3.5 grid grid-cols-3 gap-2.5">
          {[{ l: "Interventions", n: 8, t: "bg-pf-plan-soft text-pf-plan" }, { l: "Équipes", n: 3, t: "bg-pf-team-soft text-pf-team" }, { l: "Hébergements", n: 2, t: "bg-pf-hotel-soft text-pf-hotel" }].map((kpi) => (
            <div key={kpi.l} className="flex items-center gap-2 rounded-lg border border-pf-line p-2.5">
              <span className={`h-7 w-7 shrink-0 ${LEAF} ${kpi.t}`} />
              <span className="min-w-0 flex-1 truncate font-bold">{kpi.l}</span>
              <span className="text-[18px] font-bold">{kpi.n}</span>
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-pf-line p-3">
          <p className="mb-2.5 font-bold">Calendrier des interventions</p>
          <div className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] text-[11px]">
            <span />
            {["Lun 10", "Mar 11", "Mer 12", "Jeu 13", "Ven 14"].map((d) => <span key={d} className="border-b border-pf-line py-1.5 text-center font-semibold text-pf-muted">{d}</span>)}
            {bars.map((row) => (
              <div key={row.team} className="contents">
                <span className="border-b border-pf-line py-2.5 font-semibold">{row.team}</span>
                <div className="relative col-span-5 h-[38px] border-b border-pf-line">
                  {row.items.map((item) => (
                    <span key={item.label} className={`absolute top-[7px] flex h-6 items-center overflow-hidden whitespace-nowrap rounded-[7px] border-l-[3px] px-2 font-semibold ${item.tone === "p" ? "border-pf-primary bg-pf-primary-soft text-pf-primary-ink" : "border-pf-accent bg-pf-accent-soft text-pf-accent-ink"}`} style={{ left: item.left, width: item.width }}>
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
