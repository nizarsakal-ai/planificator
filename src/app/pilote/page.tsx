// Planificator Pilote, lot S5 (23/12/2026) : page de vente publique (connecté ou non). Maquette validée par Nizar.
// Rien de promis au-delà du document d'idée : pas de tenue de comptabilité ni de bulletins (réservés aux experts-comptables
// et aux cabinets de paie) ; prix HT indicatifs repris des offres du lot S4.
import type { Metadata } from "next"
import Link from "next/link"
import { ArrowRight, CalendarCheck, FileText, Users } from "@/components/icons/icones"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"
import { FadeUp, InView } from "@/components/landing/LandingMotion"
import { SITE_NAME } from "@/lib/seo/site"

const TITLE = "Planificator Pilote — votre administratif fait chaque mois"
const DESCRIPTION = "Factures émises et relancées, factures fournisseurs vérifiées, pré-paie prête avant le 25 : un forfait mensuel, prêt pour votre expert-comptable."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/pilote" },
  openGraph: { type: "website", url: "/pilote", siteName: SITE_NAME, title: TITLE, description: DESCRIPTION, locale: "fr_FR" },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
}

// Adresse du bouton « Demander un appel » : réglage PILOT_CONTACT_EMAIL (Vercel), choisi par Nizar. Vide ou mal formée :
// les boutons d'appel sont masqués (aucune adresse inventée).
export const dynamic = "force-dynamic"
function contactHref(raw: string | undefined = process.env.PILOT_CONTACT_EMAIL): { email: string; href: string } | null {
  const email = raw?.trim() ?? ""
  if (email.length > 254 || !/^[^\s@<>,;"?&]+@[^\s@<>,;"?&]+\.[a-z]{2,}$/i.test(email)) return null
  return { email, href: `mailto:${email}?subject=${encodeURIComponent("Planificator Pilote — demande d'appel")}` }
}

const OFFERS = [
  { name: "Facturation", price: "190 €", unit: "HT / mois", desc: "Factures émises, transmises par la plateforme agréée, relancées ; encaissements suivis.", main: false },
  { name: "Pré-paie", price: "9 €", unit: "HT / salarié, min.\u00a0150\u00a0€", desc: "Heures contrôlées, variables prêtes pour votre cabinet de paie avant le 25.", main: false },
  { name: "Fournisseurs", price: "140 €", unit: "HT / mois", desc: "Factures reçues lues, vérifiées, classées « à payer » ; anomalies signalées.", main: false },
  { name: "Complet", price: "390 €", unit: "HT / mois", desc: "Les trois, plus un point mensuel de 15 minutes.", main: true },
]

const STEPS = [
  { icon: Users, title: "1. Mise en route, 1 semaine", desc: "Nous branchons votre banque, la plateforme de facturation, vos salariés et vos clients. 290 € HT, une fois." },
  { icon: CalendarCheck, title: "2. Chaque jour, on s'en occupe", desc: "Le travail sûr part seul ; le reste est vérifié par une personne avant d'aller plus loin." },
  { icon: FileText, title: "3. Chaque mois, un rapport", desc: "« Mission accomplie » : ce qui est fait, et ce qui attend votre décision. Jamais de saisie." },
]

export default function PilotePage() {
  const contact = contactHref()
  return (
    <div className="min-h-screen bg-pf-bg text-pf-ink">
      <div className="mx-auto max-w-[1360px] px-6 lg:px-10">
        <header className="flex items-center justify-between gap-3 border-b border-pf-line py-5 sm:gap-6">
          <Link href="/" className="flex items-center gap-2 text-[20px] font-bold tracking-[-0.02em] sm:gap-2.5 sm:text-[24px]">
            <PlanificatorMark className="h-7 w-7 sm:h-9 sm:w-9" />
            Planificator
          </Link>
          <nav className="hidden items-center gap-9 text-[15px] font-semibold text-pf-ink/80 md:flex" aria-label="Sections">
            <a href="#offres" className="hover:text-pf-ink">Offres</a>
            <a href="#fonctionnement" className="hover:text-pf-ink">Fonctionnement</a>
          </nav>
          <Link href="/login" className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-pf-line bg-pf-card px-3.5 py-2.5 text-[14px] font-semibold sm:px-5 sm:py-3 sm:text-[15px] hover:bg-pf-bg2">
            Se connecter
          </Link>
        </header>

        <section className="py-14 lg:py-16">
          <FadeUp>
            <p className="mb-3 text-sm font-semibold text-pf-muted">Planificator Pilote</p>
            <h1 className="max-w-[18em] text-[38px] font-bold leading-[1.08] tracking-[-0.025em] sm:text-[48px] lg:text-[56px]">
              Votre administratif fait chaque mois. Vous ne faites que décider.
            </h1>
          </FadeUp>
          <FadeUp delay={0.15} className="mt-6">
            <p className="max-w-[34em] text-[19px] leading-relaxed text-pf-muted">
              Factures émises et relancées, factures fournisseurs vérifiées, pré-paie prête avant le 25. Un forfait, pas un logiciel de plus.
            </p>
          </FadeUp>
          <FadeUp delay={0.25} className="mt-9 flex flex-wrap gap-3">
            {contact && <a href={contact.href} className="group inline-flex items-center gap-2.5 rounded-md bg-pf-primary px-6 py-3.5 text-base font-semibold text-white transition-[filter] hover:brightness-110 motion-reduce:transition-none">
              Demander un appel <ArrowRight className="h-[18px] w-[18px] transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
            </a>}
            <a href="#offres" className="inline-flex items-center rounded-md border border-pf-line bg-pf-card px-6 py-3.5 text-base font-medium transition-colors hover:bg-pf-bg2">Voir les offres</a>
          </FadeUp>
          {contact && <p className="mt-4 text-xs text-pf-muted">Réponse sous deux jours ouvrés · {contact.email}</p>}
        </section>

        <section id="offres" className="pb-16">
          <h2 className="mb-6 text-[30px] font-bold tracking-[-0.025em] md:text-[40px]">Quatre offres au forfait</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {OFFERS.map((o, i) => (
              <InView key={o.name} delay={i * 0.08}>
                <div className={`flex h-full flex-col rounded-[12px] bg-pf-card p-6 ${o.main ? "border-2 border-pf-primary" : "border border-pf-line"}`}>
                  <h3 className="text-[20px] font-bold">{o.name}</h3>
                  <p className="mt-2 text-[30px] font-bold tracking-[-0.02em]">{o.price} <span className="text-sm font-medium text-pf-muted">{o.unit}</span></p>
                  <p className="mt-3 text-[15px] leading-relaxed text-pf-muted">{o.desc}</p>
                </div>
              </InView>
            ))}
          </div>
        </section>
      </div>

      <section id="fonctionnement" className="bg-pf-bg2 py-16">
        <div className="mx-auto max-w-[1360px] px-6 lg:px-10">
          <h2 className="mb-8 text-[30px] font-bold tracking-[-0.025em] md:text-[40px]">Comment ça marche</h2>
          <div className="grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <InView key={s.title} delay={i * 0.1}>
                <div className="flex h-full gap-4 rounded-[12px] border border-pf-line bg-pf-card p-6">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-pf-primary-soft text-pf-primary-ink"><s.icon className="h-5 w-5" aria-hidden="true" /></span>
                  <div>
                    <h3 className="mb-2 text-[20px] font-bold">{s.title}</h3>
                    <p className="text-[16px] leading-relaxed text-pf-muted">{s.desc}</p>
                  </div>
                </div>
              </InView>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1360px] px-6 py-14 lg:px-10">
        <p className="max-w-[46em] text-[15px] leading-relaxed text-pf-muted">
          Nous ne tenons pas votre comptabilité et ne faisons pas vos bulletins de paie : vos factures, encaissements et pièces sont
          prêts pour votre expert-comptable, et les variables de paie pour votre cabinet de paie. Prix indiqués hors taxes.
          Sans engagement de durée, résiliable chaque mois.
        </p>
        {contact && <a href={contact.href} className="mt-6 inline-flex items-center gap-2.5 rounded-md bg-pf-primary px-6 py-3.5 text-base font-semibold text-white hover:brightness-110">
          Demander un appel <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
        </a>}
      </section>

      <footer className="border-t border-pf-line py-8 text-center text-xs text-pf-muted">
        © {new Date().getFullYear()} Planificator · <Link href="/mentions-legales" className="hover:underline">Mentions légales</Link> · <Link href="/cgu" className="hover:underline">CGU</Link> · <Link href="/confidentialite" className="hover:underline">Confidentialité</Link>
      </footer>
    </div>
  )
}
