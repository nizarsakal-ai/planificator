// Heures RH, lot 1 : onglets du module (liens HTML natifs, navigation du document).
// Lot 2 : onglets « Congés » et « Règles de congés », affichés seulement si HR_LEAVE_ENABLED est allumé.
// Lot 3 : onglets « Présences » et « Tablettes », affichés seulement si HR_ATTENDANCE_ENABLED est allumé.
// Lot 4 : onglet « Acomptes », affiché seulement si HR_PAYROLL_ENABLED est allumé.
// Lot 6 : onglet « Pointeuses » si HR_BADGE_READER_ENABLED est allumé ; lien « Messagerie » (page hors module) si HR_MESSAGING_ENABLED l'est.
// Lot 8 : onglet « Journal » (journal d'activité du module), toujours affiché.
// Lot 10 : onglet « Services » (services de l'entreprise), toujours affiché.
// Lot 28 : onglet « Signatures » (toutes les demandes de signature de la société), toujours affiché.
// Lot 5 : onglets « Disponibilités », « Remplacements », « Échéances » et « Import », affichés seulement si HR_COMFORT_ENABLED est allumé.
import { isHrLeaveEnabled } from "@/lib/hr-hours/hr-leave-feature-flag"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { isHrPayrollEnabled } from "@/lib/hr-hours/hr-payroll-feature-flag"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { isHrBadgeReaderEnabled } from "@/lib/hr-hours/hr-badge-reader-feature-flag"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"

const TABS = [
  { key: "planning", label: "Planning", href: "/planning-horaire" },
  { key: "contrats", label: "Contrats", href: "/planning-horaire/contrats" },
  { key: "services", label: "Services", href: "/planning-horaire/services" },
  { key: "signatures", label: "Signatures", href: "/planning-horaire/signatures" },
  { key: "rapport", label: "Rapport d'heures", href: "/planning-horaire/rapport" },
  { key: "conges", label: "Congés", href: "/planning-horaire/conges" },
  { key: "regles", label: "Règles de congés", href: "/planning-horaire/conges/regles" },
  { key: "presences", label: "Présences", href: "/planning-horaire/presences" },
  { key: "tablettes", label: "Tablettes", href: "/planning-horaire/tablettes" },
  { key: "pointeuses", label: "Pointeuses", href: "/planning-horaire/pointeuses" },
  { key: "acomptes", label: "Acomptes", href: "/planning-horaire/acomptes" },
  { key: "disponibilites", label: "Disponibilités", href: "/planning-horaire/disponibilites" },
  { key: "remplacements", label: "Remplacements", href: "/planning-horaire/remplacements" },
  { key: "echeances", label: "Échéances", href: "/planning-horaire/echeances" },
  { key: "import", label: "Import", href: "/planning-horaire/import" },
  { key: "messagerie", label: "Messagerie", href: "/messagerie" },
  { key: "journal", label: "Journal", href: "/planning-horaire/journal" },
] as const
const LEAVE_TABS: readonly string[] = ["conges", "regles"]
const ATTENDANCE_TABS: readonly string[] = ["presences", "tablettes"]
const PAYROLL_TABS: readonly string[] = ["acomptes"]
const COMFORT_TABS: readonly string[] = ["disponibilites", "remplacements", "echeances", "import"]
const BADGE_READER_TABS: readonly string[] = ["pointeuses"]
const MESSAGING_TABS: readonly string[] = ["messagerie"]

export function HrHoursTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Sections du planning horaire" className="flex flex-wrap gap-1 border-b border-slate-200">
      {TABS.filter((t) => (!LEAVE_TABS.includes(t.key) || isHrLeaveEnabled()) && (!ATTENDANCE_TABS.includes(t.key) || isHrAttendanceEnabled()) && (!PAYROLL_TABS.includes(t.key) || isHrPayrollEnabled()) && (!COMFORT_TABS.includes(t.key) || isHrComfortEnabled()) && (!BADGE_READER_TABS.includes(t.key) || isHrBadgeReaderEnabled()) && (!MESSAGING_TABS.includes(t.key) || isHrMessagingEnabled())).map((t) => (
        <a key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${t.key === active ? "border-pf-primary-ink text-pf-primary-ink" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
          {t.label}
        </a>
      ))}
    </nav>
  )
}
