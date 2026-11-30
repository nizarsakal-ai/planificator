import Link from "next/link"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"
import { LoginForm } from "@/components/auth/LoginForm"

// Grille décorative 7 × 6 (une semaine par ligne) : cases mises en avant, couleur principale ou vert d'eau.
const HIGHLIGHTS: Record<number, string> = {
  3: "bg-pf-primary-soft border-pf-primary/30", 9: "bg-pf-accent-soft border-pf-accent/40", 10: "bg-pf-primary-soft border-pf-primary/30",
  16: "bg-pf-accent-soft border-pf-accent/40", 24: "bg-pf-primary-soft border-pf-primary/30", 25: "bg-pf-accent-soft border-pf-accent/40",
  26: "bg-pf-primary-soft border-pf-primary/30", 31: "bg-pf-accent-soft border-pf-accent/40", 38: "bg-pf-primary-soft border-pf-primary/30",
}

/**
 * Page de connexion, design violet bleuté : logo en feuilles, grand titre, grille de semaine décorative sur fond clair,
 * formulaire dans une carte. Seul l'habillage change : formulaire, liens et routes identiques. La carte suit Apparence
 * (`data-appearance-scope`).
 */
export function LoginExperience() {
  return (
    // Pleine page : annule le cadrage centré du layout d'authentification (p-4).
    <div className="pf-backdrop relative -m-4 flex min-h-[100dvh] flex-1 flex-col self-stretch overflow-hidden text-pf-ink md:flex-row">
      <section className="relative flex flex-col px-5 pb-6 pt-5 sm:px-10 sm:pt-8 md:flex-1 md:px-14 md:py-10">
        <div className="flex items-center gap-2.5">
          <PlanificatorMark className="h-10 w-10" />
          <span className="font-display text-[22px] font-extrabold tracking-[-0.03em]">Planificator</span>
        </div>

        <div className="mt-6 md:my-auto md:pt-10">
          <p className="inline-block rounded-full bg-pf-primary-soft px-4 py-2 text-[12px] font-bold uppercase tracking-[0.08em] text-pf-primary-ink">Chantiers &amp; équipes</p>
          <p className="mt-5 max-w-[36rem] font-display text-[40px] font-extrabold leading-[0.98] tracking-[-0.045em] sm:text-[52px] lg:text-[64px]">
            Chaque équipe, <span className="text-pf-primary">au bon endroit,</span> au bon moment.
          </p>
          <div className="mt-11 hidden grid-cols-[repeat(7,46px)] auto-rows-[34px] gap-1.5 md:grid" aria-hidden="true">
            {Array.from({ length: 42 }, (_, i) => (
              <span key={i} className={`rounded-[10px] border ${HIGHLIGHTS[i] ?? "border-pf-line bg-pf-card/60"}`} />
            ))}
          </div>
        </div>
      </section>

      <section
        data-appearance-scope=""
        className="relative mx-3 mb-3 flex flex-col justify-center rounded-[24px] border border-pf-line bg-pf-card px-5 py-7 text-pf-ink shadow-[0_40px_80px_-40px_rgb(var(--pf-primary)/0.45)] sm:mx-8 sm:px-10 md:m-[18px] md:w-[460px] md:shrink-0 md:rounded-[28px] md:px-12 lg:w-[500px] lg:px-14"
      >
        <h1 className="font-display text-[34px] font-extrabold leading-none tracking-[-0.04em] sm:text-[40px]">Connexion</h1>
        <p className="mb-7 mt-2.5 text-[14.5px] text-pf-muted">Retrouvez vos chantiers et vos équipes.</p>

        <LoginForm
          passwordAside={
            <Link href="/mot-de-passe-oublie" className="rounded text-[13px] font-bold text-pf-primary-ink underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60">
              Mot de passe oublié ?
            </Link>
          }
        />

        <div className="my-6 flex items-center gap-3 text-xs text-pf-muted">
          <span className="h-px flex-1 bg-pf-line" />
          Nouvelle entreprise ?
          <span className="h-px flex-1 bg-pf-line" />
        </div>
        <Link
          href="/inscription"
          className="flex h-12 items-center justify-center rounded-[14px] border-2 border-pf-primary/70 text-sm font-bold text-pf-primary-ink outline-none transition-colors hover:bg-pf-primary-soft focus-visible:ring-2 focus-visible:ring-pf-primary/60 motion-reduce:transition-none"
        >
          Créer mon entreprise
        </Link>
      </section>
    </div>
  )
}
