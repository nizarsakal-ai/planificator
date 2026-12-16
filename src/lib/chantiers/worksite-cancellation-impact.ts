/**
 * Tout ce qui suit l'annulation d'un chantier : équipes, logements, tournées, matériel, commandes.
 * Même lecture pour l'aperçu (avant de confirmer) et pour l'annulation elle-même : ce qui est annoncé est ce qui est fait.
 *
 * Deux familles :
 * - ce que Planificator maîtrise (tournées prévues uniquement pour ce chantier, matériel réservé) est annulé d'office ;
 * - ce qui engage quelqu'un d'autre (logement, location, fournisseur) ou a déjà commencé (tournée en route, matériel sorti)
 *   devient une tâche urgente : Planificator ne peut pas l'annuler à la place du gestionnaire, et ne fait jamais croire que c'est fait.
 */
import type { Prisma } from "@prisma/client"

export type ImpactTx = Pick<Prisma.TransactionClient,
  "assignment" | "timeclock" | "accommodation" | "vehicleTour" | "equipmentBooking" | "equipmentRentalContract" | "purchaseOrder" | "clientOrder" | "deliveryNote">

export interface FollowUp { title: string; description: string; dueDate: Date }
export interface CancellationImpact {
  assignments: { id: string; teamId: string; date: Date }[]
  tours: { id: string; title: string; truckId: string; revision: number; chauffeurId: string | null }[]
  equipment: { id: string; label: string }[]
  followUps: FollowUp[]
}
/** Aperçu lisible, envoyé à l'écran. */
export interface CancellationPreview { days: number; tours: string[]; equipment: string[]; followUps: string[] }

const DAY_MS = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const fr = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/")
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

export interface StayForTask { startDate: Date; endDate: Date; address: string; city: string | null; team: { name: string } }
/** Titre stable : sert aussi à terminer la tâche quand la réservation est notée annulée dans Logements. */
export function housingTaskTitle(s: StayForTask): string {
  return cut(`Demander l'annulation du logement — ${s.team.name}, ${cut(s.city?.trim() || s.address, 60)}, du ${fr(s.startDate)} au ${fr(s.endDate)}`, 200)
}

type Stay = StayForTask & {
  id: string; teamId: string; bookingReference: string | null; contactName: string | null; contactPhone: string | null
  totalPriceCents: number | null; freeCancellationUntil: Date | null
}

/** Pur : demande d'annulation d'un séjour. `otherWork` : l'équipe a un autre chantier pendant le séjour. */
export function housingFollowUp(s: Stay, today: Date, otherWork: boolean): FollowUp {
  const free = s.freeCancellationUntil
  const lines = [
    `${s.address}${s.city ? `, ${s.city}` : ""}`,
    s.bookingReference ? `Réservation Booking n° ${s.bookingReference}` : null,
    s.contactPhone || s.contactName ? `Contact : ${[s.contactName, s.contactPhone].filter(Boolean).join(" · ")}` : null,
    s.totalPriceCents !== null ? `Prix : ${(s.totalPriceCents / 100).toFixed(2).replace(".", ",")} €` : null,
    free === null ? "Annulation gratuite : date inconnue, à vérifier sur la réservation."
      : free >= today ? `Annulation gratuite jusqu'au ${fr(free)} inclus.` : `Annulation gratuite terminée depuis le ${fr(free)} : demander un geste à l'hébergeur.`,
    s.startDate < today ? "Séjour déjà commencé : demander un départ anticipé." : null,
    otherWork ? "Attention : l'équipe a un autre chantier pendant ce séjour. Vérifier d'abord si le logement sert encore." : null,
    "Rien n'a été annulé auprès de l'hébergeur. Quand il a confirmé, cliquez « Réservation annulée » sur le séjour, page Logements : cette tâche se termine toute seule.",
  ]
  return { title: housingTaskTitle(s), description: lines.filter(Boolean).join("\n"), dueDate: free && free >= today ? free : today }
}

export async function loadCancellationImpact(tx: ImpactTx, input: { worksiteId: string; companyId: string; todayYmd: string }): Promise<CancellationImpact> {
  const { worksiteId, companyId } = input
  const today = new Date(`${input.todayYmd}T00:00:00.000Z`)
  const followUps: FollowUp[] = []
  const todo = (title: string, description: string) => followUps.push({ title: cut(title, 200), description, dueDate: today })

  const workedToday = await tx.timeclock.count({ where: { worksiteId, date: today } })
  const from = workedToday > 0 ? new Date(today.getTime() + DAY_MS) : today
  const assignments = await tx.assignment.findMany({
    where: { worksiteId, date: { gte: from }, signature: null },
    select: { id: true, teamId: true, date: true },
  })

  // Logements : un séjour n'est pas relié à un chantier, seulement à une équipe et à des dates.
  if (assignments.length > 0) {
    const stays = await tx.accommodation.findMany({
      where: { companyId, teamId: { in: [...new Set(assignments.map((a) => a.teamId))] }, status: { not: "CANCELLED" }, endDate: { gt: today } },
      select: {
        id: true, teamId: true, startDate: true, endDate: true, address: true, city: true, bookingReference: true, contactName: true,
        contactPhone: true, totalPriceCents: true, freeCancellationUntil: true, team: { select: { name: true } },
      },
      orderBy: { startDate: "asc" },
    })
    const touched = stays.filter((s) => assignments.some((a) => a.teamId === s.teamId && a.date >= s.startDate && a.date <= s.endDate))
    const others = touched.length === 0 ? [] : await tx.assignment.findMany({
      where: { teamId: { in: [...new Set(touched.map((s) => s.teamId))] }, worksiteId: { not: worksiteId }, date: { gte: today }, status: { not: "REFUSED" } },
      select: { teamId: true, date: true },
    })
    for (const s of touched) followUps.push(housingFollowUp(s, today, others.some((o) => o.teamId === s.teamId && o.date >= s.startDate && o.date <= s.endDate)))
  }

  // Tournées : annulée seulement si toutes ses étapes sont ce chantier ; sinon elle sert aussi ailleurs.
  const tours = await tx.vehicleTour.findMany({
    where: { companyId, status: { in: ["PLANNED", "IN_PROGRESS"] }, endsAt: { gte: today }, stops: { some: { worksiteId } } },
    select: { id: true, title: true, truckId: true, revision: true, status: true, startsAt: true, chauffeurId: true, truck: { select: { matricule: true } }, stops: { select: { worksiteId: true } } },
    orderBy: { startsAt: "asc" },
  })
  const cancelledTours: CancellationImpact["tours"] = []
  for (const t of tours) {
    const label = `${t.title} (${t.truck.matricule}, ${fr(new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(t.startsAt)}T00:00:00Z`))})`
    if (t.status === "IN_PROGRESS") todo(`Arrêter la tournée en cours — ${label}`, "La tournée est déjà partie : prévenir le chauffeur, puis la terminer dans Véhicules avec le kilométrage.")
    else if (t.stops.every((s) => s.worksiteId === worksiteId)) {
      cancelledTours.push({ id: t.id, title: label, truckId: t.truckId, revision: t.revision, chauffeurId: t.chauffeurId })
    } else todo(`Retirer l'étape de la tournée — ${label}`, "La tournée passe aussi ailleurs : elle est conservée. Retirer l'étape du chantier annulé dans Véhicules.")
  }

  const bookings = await tx.equipmentBooking.findMany({
    where: { companyId, worksiteId, status: { in: ["RESERVED", "CHECKED_OUT"] } },
    select: { id: true, status: true, depositReceivedOn: true, depositSettledOn: true, equipment: { select: { number: true, name: true } } },
  })
  const equipment: CancellationImpact["equipment"] = []
  for (const b of bookings) {
    const label = `${b.equipment.name} (${b.equipment.number})`
    if (b.depositReceivedOn && !b.depositSettledOn) todo(`Rendre la caution — ${label}`, "La caution a été reçue pour ce chantier annulé : la rendre, puis le noter dans Matériel, Cautions.")
    if (b.status === "RESERVED") equipment.push({ id: b.id, label })
    else todo(`Faire rentrer le matériel — ${label}`, "Le matériel est déjà sorti pour ce chantier : le récupérer, puis enregistrer son retour dans Matériel.")
  }

  const [rentals, purchases, orders, notes] = [
    await tx.equipmentRentalContract.findMany({ where: { companyId, worksiteId, status: "ACTIVE" }, select: { number: true, supplier: { select: { name: true } } } }),
    await tx.purchaseOrder.findMany({ where: { companyId, worksiteId, status: { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] } }, select: { number: true, supplier: { select: { name: true } } } }),
    await tx.clientOrder.findMany({ where: { companyId, worksiteId, status: "ISSUED" }, select: { number: true } }),
    await tx.deliveryNote.findMany({ where: { companyId, worksiteId, status: "ISSUED" }, select: { number: true } }),
  ]
  for (const r of rentals) todo(`Demander l'annulation de la location ${r.number} — ${r.supplier.name}`, "Appeler le loueur, puis annuler ou clôturer le contrat dans Matériel.")
  for (const p of purchases) todo(`Demander l'annulation de la commande ${p.number} — ${p.supplier.name}`, "Appeler le fournisseur, puis annuler la commande dans Achats si elle ne sert plus.")
  for (const o of orders) todo(`Vérifier la commande client ${o.number}`, "Le chantier est annulé : annuler la commande client si elle n'a plus lieu d'être.")
  for (const n of notes) todo(`Vérifier le bon de livraison ${n.number}`, "Le chantier est annulé : annuler le bon si la livraison n'a pas lieu.")

  return { assignments, tours: cancelledTours, equipment, followUps }
}

export function toPreview(i: CancellationImpact): CancellationPreview {
  return { days: new Set(i.assignments.map((a) => `${a.teamId}|${ymd(a.date)}`)).size, tours: i.tours.map((t) => t.title), equipment: i.equipment.map((e) => e.label), followUps: i.followUps.map((f) => f.title) }
}
