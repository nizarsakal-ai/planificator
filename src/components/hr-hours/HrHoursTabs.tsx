// Heures RH, lot 1 : onglets du module (liens HTML natifs, navigation du document).
const TABS = [
  { key: "planning", label: "Planning", href: "/planning-horaire" },
  { key: "contrats", label: "Contrats", href: "/planning-horaire/contrats" },
  { key: "rapport", label: "Rapport d'heures", href: "/planning-horaire/rapport" },
] as const

export function HrHoursTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Sections du planning horaire" className="flex flex-wrap gap-1 border-b border-slate-200">
      {TABS.map((t) => (
        <a key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${t.key === active ? "border-pf-primary-ink text-pf-primary-ink" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
          {t.label}
        </a>
      ))}
    </nav>
  )
}
