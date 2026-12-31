/**
 * Accueil « la journée d'abord » : chantiers du jour et liste « À régler ». Lecture seule, toujours filtrée par société.
 * Les affectations sont des journées entières (`Assignment.date` sans heure) : aucune heure n'est affichée.
 */
import type { AssignmentStatus, PrismaClient } from "@prisma/client"
import type { HousingDashboardSummary } from "@/lib/housing/housing-dashboard"
import type { HrTodo } from "@/lib/hr-hours/hr-todo.service"

export interface TodayRow {
  id: string
  worksiteId: string
  worksiteName: string
  address: string | null
  teamName: string
  people: number
  status: AssignmentStatus
  /** « Volkswagen Crafter · EY-615-EY » ; null si l'équipe n'a pas de véhicule en service. */
  vehicle: string | null
}

export type TodoKind = "absences" | "logements" | "sejours" | "vehicules" | "presences" | "echeances" | "remplacements"

export interface TodoItem {
  kind: TodoKind
  text: string
  hint: string
  action: string
  href: string
}

/** Affectations du jour métier `day` (minuit UTC, voir `businessDay`), hors chantiers annulés. */
export async function loadTodayRows(db: PrismaClient, companyId: string, day: Date): Promise<TodayRow[]> {
  const rows = await db.assignment.findMany({
    where: { date: day, worksite: { companyId, status: { not: "CANCELLED" } } },
    orderBy: [{ worksite: { name: "asc" } }, { team: { name: "asc" } }],
    select: {
      id: true, status: true,
      worksite: { select: { id: true, name: true, address: true } },
      team: {
        select: {
          name: true,
          truck: { select: { matricule: true, marque: true, modele: true, active: true, archivedAt: true } },
          _count: { select: { members: { where: { leftAt: null } } } },
        },
      },
      _count: { select: { employeeAssignments: true } },
    },
  })
  return rows.map(({ id, status, worksite, team, _count }) => {
    const truck = team.truck?.active && !team.truck.archivedAt ? team.truck : null
    return {
      id, status,
      worksiteId: worksite.id, worksiteName: worksite.name, address: worksite.address,
      teamName: team.name,
      people: _count.employeeAssignments || team._count.members,
      vehicle: truck ? [[truck.marque, truck.modele].filter(Boolean).join(" "), truck.matricule].filter(Boolean).join(" · ") : null,
    }
  })
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** Tout ce qui attend une décision, en une seule liste ; une ligne absente n'a rien à signaler. */
export function buildTodoItems({ today, pendingAbsences, housing, hr }: {
  today: readonly TodayRow[]
  pendingAbsences: number
  housing: HousingDashboardSummary | null
  hr: HrTodo | null
}): TodoItem[] {
  const items: TodoItem[] = []
  // Une affectation refusée n'attend pas de véhicule.
  const teamsWithoutVehicle = new Set(today.filter((r) => !r.vehicle && r.status !== "REFUSED").map((r) => r.teamName))
  if (teamsWithoutVehicle.size > 0) items.push({
    kind: "vehicules", text: plural(teamsWithoutVehicle.size, "équipe sans véhicule", "équipes sans véhicule"),
    hint: `Aujourd'hui : ${[...teamsWithoutVehicle].join(", ")}`, action: "Affecter", href: "/vehicules",
  })
  if (hr?.replacements) items.push({
    kind: "remplacements", text: plural(hr.replacements, "créneau à remplacer", "créneaux à remplacer"),
    hint: "Remplaçants suggérés", action: "Remplacer", href: "/planning-horaire/remplacements",
  })
  if (housing && housing.teamsWithoutHousing > 0) items.push({
    kind: "logements", text: plural(housing.teamsWithoutHousing, "équipe sans logement", "équipes sans logement"),
    hint: `Dans les ${housing.horizonDays} prochains jours`, action: "Loger", href: "/logements",
  })
  if (housing && housing.staysToCheck > 0) items.push({
    kind: "sejours", text: plural(housing.staysToCheck, "séjour à vérifier", "séjours à vérifier"),
    hint: "Logements réservés", action: "Vérifier", href: "/logements",
  })
  if (pendingAbsences > 0) items.push({
    kind: "absences", text: plural(pendingAbsences, "absence à valider", "absences à valider"),
    hint: "En attente de votre réponse", action: "Valider", href: "/absences",
  })
  if (hr?.attendance) items.push({
    kind: "presences", text: plural(hr.attendance, "présence à valider", "présences à valider"),
    hint: "Sur les 7 derniers jours", action: "Valider", href: `/planning-horaire/presences${hr.attendanceDay ? `/${hr.attendanceDay}` : ""}`,
  })
  if (hr?.deadlines) items.push({
    kind: "echeances", text: plural(hr.deadlines, "échéance proche", "échéances proches"),
    hint: "Dépassées ou à moins de 30 jours", action: "Voir", href: "/planning-horaire/echeances",
  })
  return items
}

/** Phrase du bandeau, ex. « 3 chantiers aujourd'hui · 2 points à régler ». */
export function todayLead(today: readonly TodayRow[], todoCount: number): string {
  const worksites = new Set(today.filter((r) => r.status !== "REFUSED").map((r) => r.worksiteId)).size
  return [
    worksites === 0 ? "Aucun chantier aujourd'hui" : `${plural(worksites, "chantier", "chantiers")} aujourd'hui`,
    todoCount === 0 ? "rien à régler" : plural(todoCount, "point à régler", "points à régler"),
  ].join(" · ")
}
