/**
 * Planificator Pilote, lot S4 : abonnements des sociétés clientes, facturés par la société opératrice (celle de la session).
 * Les factures sont de simples BROUILLONS créés par le circuit normal (createDraftInvoice) : rien n'est émis ni envoyé ici.
 * Un seul brouillon par abonnement et par mois (pilot_subscription_invoices, clé unique).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { createDraftInvoice, type InvoiceContext } from "@/lib/billing/invoices/invoice.service"
import { getBillingSettings } from "@/lib/billing/settings"
import { billingMonthOf, isBilledMonth, isPilotOffer, monthKey, offerPriceCents, subscriptionDraft, type PilotOffer, type SubscriptionInput } from "@/lib/pilot-mission/subscription.core"

type Db = PrismaClient

export interface SubscriptionRow {
  companyId: string; companyName: string; employees: number
  subscription: { id: string; offer: PilotOffer; worksiteId: string; startMonth: string; active: boolean } | null
  nextMonthCents: number | null; preparedForMonth: boolean
}
export interface SubscriptionsView { month: string; rows: SubscriptionRow[]; worksites: { id: string; name: string; clientName: string }[]; toPrepare: number }

async function employeeCounts(db: Db, companyIds: string[]): Promise<Map<string, number>> {
  if (companyIds.length === 0) return new Map()
  const rows = await db.employee.groupBy({ by: ["companyId"], where: { companyId: { in: companyIds }, active: true }, _count: { _all: true } })
  return new Map(rows.map((r) => [r.companyId, r._count._all]))
}

export async function subscriptionsView(db: Db, billingCompanyId: string, now: Date): Promise<SubscriptionsView> {
  const key = monthKey(billingMonthOf(now))
  const [companies, subs, worksites] = await Promise.all([
    db.company.findMany({ where: { active: true, id: { not: billingCompanyId } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500 }),
    db.pilotSubscription.findMany({ where: { billingCompanyId }, select: { id: true, clientCompanyId: true, offer: true, worksiteId: true, startMonth: true, active: true, invoices: { where: { month: key }, select: { id: true } } } }),
    db.worksite.findMany({ where: { companyId: billingCompanyId, archivedAt: null, status: { notIn: ["ARCHIVED", "CANCELLED"] } }, select: { id: true, name: true, client: { select: { name: true } } }, orderBy: { name: "asc" }, take: 500 }),
  ])
  const counts = await employeeCounts(db, companies.map((c) => c.id))
  const byCompany = new Map(subs.map((s) => [s.clientCompanyId, s]))
  let toPrepare = 0
  const rows = companies.map((c): SubscriptionRow => {
    const s = byCompany.get(c.id)
    const employees = counts.get(c.id) ?? 0
    const offer = s && isPilotOffer(s.offer) ? s.offer : null
    const billed = !!(s && offer && s.active && isBilledMonth(s.startMonth, key))
    const prepared = !!s && s.invoices.length > 0
    if (billed && !prepared) toPrepare++
    return {
      companyId: c.id, companyName: c.name, employees,
      subscription: s && offer ? { id: s.id, offer, worksiteId: s.worksiteId, startMonth: s.startMonth, active: s.active } : null,
      nextMonthCents: billed && offer ? offerPriceCents(offer, employees) : null, preparedForMonth: prepared,
    }
  })
  return { month: key, rows, worksites: worksites.map((w) => ({ id: w.id, name: w.name, clientName: w.client.name })), toPrepare }
}

export async function saveSubscription(db: Db, ctx: InvoiceContext, input: SubscriptionInput, now: Date): Promise<{ ok: true } | { ok: false; error: string }> {
  if (input.clientCompanyId === ctx.companyId) return { ok: false, error: "Votre propre société ne peut pas être cliente du service." }
  const existing = await db.pilotSubscription.findUnique({ where: { billingCompanyId_clientCompanyId: { billingCompanyId: ctx.companyId, clientCompanyId: input.clientCompanyId } }, select: { id: true, active: true } })
  if (input.offer === "NONE") {
    if (existing?.active) await db.pilotSubscription.update({ where: { id: existing.id }, data: { active: false, updatedById: ctx.userId } })
    return { ok: true }
  }
  const [client, worksite] = await Promise.all([
    db.company.findFirst({ where: { id: input.clientCompanyId, active: true }, select: { id: true } }),
    db.worksite.findFirst({ where: { id: input.worksiteId ?? "", companyId: ctx.companyId, archivedAt: null, status: { notIn: ["ARCHIVED", "CANCELLED"] } }, select: { id: true } }),
  ])
  if (!client) return { ok: false, error: "Société introuvable." }
  if (!worksite) return { ok: false, error: "Chantier de facturation introuvable dans votre société." }
  const startMonth = monthKey(billingMonthOf(now))
  if (existing) {
    // Réactivation : la facturation reprend au mois suivant ; changement d'offre d'un abonnement actif : date de début conservée.
    await db.pilotSubscription.update({ where: { id: existing.id }, data: { offer: input.offer, worksiteId: worksite.id, active: true, updatedById: ctx.userId, ...(existing.active ? {} : { startMonth }) } })
  } else {
    await db.pilotSubscription.create({ data: { billingCompanyId: ctx.companyId, clientCompanyId: client.id, worksiteId: worksite.id, offer: input.offer, startMonth, updatedById: ctx.userId } })
  }
  return { ok: true }
}

export interface PrepareSummary { month: string; created: number; already: number; failed: { company: string; error: string }[] }

export async function prepareMonthlyDrafts(db: Db, ctx: InvoiceContext, now: Date, create: typeof createDraftInvoice = createDraftInvoice): Promise<PrepareSummary> {
  const month = billingMonthOf(now)
  const key = monthKey(month)
  const summary: PrepareSummary = { month: key, created: 0, already: 0, failed: [] }
  const subs = await db.pilotSubscription.findMany({
    where: { billingCompanyId: ctx.companyId, active: true, startMonth: { lte: key } },
    select: { id: true, clientCompanyId: true, offer: true, worksiteId: true, clientCompany: { select: { name: true } }, invoices: { select: { month: true } } },
    orderBy: { createdAt: "asc" },
  })
  if (subs.length === 0) return summary
  const [settings, counts] = await Promise.all([getBillingSettings(db, ctx.companyId), employeeCounts(db, subs.map((s) => s.clientCompanyId))])
  for (const s of subs) {
    if (!isPilotOffer(s.offer)) continue
    if (s.invoices.some((i) => i.month === key)) { summary.already++; continue }
    const draft = subscriptionDraft(s.worksiteId, s.offer, month, counts.get(s.clientCompanyId) ?? 0, s.invoices.length === 0, settings.paymentTermsDays)
    const r = await create(db, ctx, draft, now)
    if (!r.ok) { summary.failed.push({ company: s.clientCompany.name, error: r.error }); continue }
    try {
      await db.pilotSubscriptionInvoice.create({ data: { subscriptionId: s.id, month: key, companyId: ctx.companyId, invoiceId: r.value.id } })
      summary.created++
    } catch (e) {
      // Deux préparations simultanées : le second brouillon reste visible dans Factures (à supprimer ou garder) ; le mois est déjà couvert.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") { summary.already++; continue }
      throw e
    }
  }
  return summary
}
