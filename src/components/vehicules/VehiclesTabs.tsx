import Link from "next/link"

/** Deux vues de la page Véhicules : le suivi (automatique) et la gestion des camions. */
export function VehiclesTabs({ active }: { active: "suivi" | "camions" }) {
  const tabs = [{ key: "suivi", href: "/vehicules", label: "Suivi" }, { key: "camions", href: "/vehicules?vue=camions", label: "Camions et équipes" }] as const
  return (
    <nav aria-label="Vues des véhicules" className="flex gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={active === t.key ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${active === t.key ? "border-pf-primary text-pf-primary" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  )
}
