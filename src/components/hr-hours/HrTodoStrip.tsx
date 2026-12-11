// Heures RH, lot 7 : bandeau du tableau de bord, ce qui attend une décision côté RH. Rien n'est rendu si tout est à zéro.
import Link from "next/link"
import type { HrTodo } from "@/lib/hr-hours/hr-todo.service"

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

export function HrTodoStrip({ todo, teamOnly = false }: { todo: HrTodo; teamOnly?: boolean }) {
  const items = [
    todo.attendance ? { key: "presences", href: `/planning-horaire/presences${todo.attendanceDay ? `/${todo.attendanceDay}` : ""}`, text: plural(todo.attendance, "présence à valider", "présences à valider"), hint: teamOnly ? "Dans votre équipe, sur les 7 derniers jours" : "Sur les 7 derniers jours" } : null,
    todo.deadlines ? { key: "echeances", href: "/planning-horaire/echeances", text: plural(todo.deadlines, "échéance proche", "échéances proches"), hint: "Dépassées ou à moins de 30 jours" } : null,
    todo.replacements ? { key: "remplacements", href: "/planning-horaire/remplacements", text: plural(todo.replacements, "créneau à remplacer", "créneaux à remplacer"), hint: "Remplaçants suggérés" } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null)
  // Chef d'équipe : l'entrée vers les présences de son équipe reste affichée même quand tout est validé.
  if (items.length === 0 && teamOnly && todo.attendance !== null) items.push({ key: "presences", href: "/planning-horaire/presences", text: "Présences de mon équipe", hint: "Tout est validé sur les 7 derniers jours" })
  if (items.length === 0) return null
  return (
    <section aria-label="À traiter côté ressources humaines" className="rounded-lg border border-pf-hotel/30 bg-pf-hotel-soft p-3.5">
      <h2 className="mb-2 text-sm font-bold text-pf-ink">{teamOnly ? "Mon équipe" : "À traiter côté RH"}</h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.href} className="block rounded-md border border-pf-hotel/30 bg-pf-card px-3 py-2 outline-none transition-colors hover:bg-pf-card/80 focus-visible:ring-2 focus-visible:ring-pf-primary/60">
              <span className="block text-sm font-bold text-pf-ink">{i.text}</span>
              <span className="block text-xs text-pf-muted">{i.hint}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
