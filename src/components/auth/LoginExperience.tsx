import Link from "next/link"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"
import { LoginForm } from "@/components/auth/LoginForm"

/**
 * Page de connexion, sobre : logo, une phrase, le formulaire. Pas de décor (ni grille, ni halo, ni pastille) ; couleurs
 * du design violet bleuté. Seul l'habillage change : formulaire, liens et routes identiques. La carte suit Apparence
 * (`data-appearance-scope`).
 */
export function LoginExperience() {
  return (
    // Pleine page : annule le cadrage centré du layout d'authentification (p-4).
    <div className="relative -m-4 flex min-h-[100dvh] flex-1 flex-col self-stretch bg-pf-bg text-pf-ink md:flex-row">
      <section className="flex flex-col px-6 pb-6 pt-6 sm:px-10 md:flex-1 md:px-16 md:py-12">
        <div className="flex items-center gap-2.5">
          <PlanificatorMark className="h-8 w-8" />
          <span className="text-[17px] font-bold tracking-[-0.02em]">Planificator</span>
        </div>

        <div className="mt-8 max-w-[30rem] md:my-auto">
          <p className="font-display text-[34px] font-bold leading-[1.08] tracking-[-0.03em] sm:text-[42px]">
            Chaque équipe au bon endroit, au bon moment.
          </p>
          <p className="mt-4 text-[15.5px] leading-relaxed text-pf-muted">
            Le planning, les équipes, les véhicules et les documents de votre entreprise, au même endroit.
          </p>
        </div>

        <p className="mt-8 hidden text-[12.5px] text-pf-muted md:block">
          © {new Date().getFullYear()} Planificator ·{" "}
          <Link href="/cgu" className="hover:text-pf-ink hover:underline">Conditions d&apos;utilisation</Link> ·{" "}
          <Link href="/confidentialite" className="hover:text-pf-ink hover:underline">Confidentialité</Link>
        </p>
      </section>

      <section
        data-appearance-scope=""
        className="mx-3 mb-3 flex flex-col justify-center rounded-[16px] border border-pf-line bg-pf-card px-6 py-8 text-pf-ink sm:mx-8 sm:px-10 md:m-4 md:w-[440px] md:shrink-0 md:px-12 lg:w-[480px]"
      >
        <h1 className="text-[28px] font-bold leading-none tracking-[-0.02em]">Connexion</h1>
        <p className="mb-7 mt-2.5 text-[14.5px] text-pf-muted">Retrouvez vos chantiers et vos équipes.</p>

        <LoginForm
          passwordAside={
            <Link href="/mot-de-passe-oublie" className="rounded text-[13px] font-semibold text-pf-primary-ink underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">
              Mot de passe oublié ?
            </Link>
          }
        />

        <p className="mt-6 text-center text-[13.5px] text-pf-muted">
          Nouvelle entreprise ?{" "}
          <Link href="/inscription" className="rounded font-semibold text-pf-primary-ink underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">
            Créer mon entreprise
          </Link>
        </p>
      </section>
    </div>
  )
}
