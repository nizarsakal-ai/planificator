/**
 * Planificator Pilote, lot S4 : offres au forfait et brouillons mensuels. Prix (pré-paie au salarié avec minimum), lignes et
 * totaux TTC, mise en route sur la seule première facture, mois facturé (suivant, Paris), saisie, enregistrement des
 * abonnements et préparation sans doublon. Base simulée, createDraftInvoice remplacé. Migration et scripts Neon cohérents.
 * Exécution : `node --import tsx --test tests/pilot-mission/subscription.test.ts`.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { Prisma, type PrismaClient } from "@prisma/client"
import { billingMonthOf, offerPriceCents, parseSubscriptionInput, subscriptionDraft, subscriptionLines } from "@/lib/pilot-mission/subscription.core"
import { prepareMonthlyDrafts, saveSubscription } from "@/lib/pilot-mission/subscription.service"

const JAN = { year: 2027, month: 1 }
const BILLING = "cmbillingco0000000000000a"
const CLIENT = "cmclientco00000000000000a"
const WS = "cmworksite0000000000000aa"

describe("prix et lignes", () => {
  it("forfaits ; pré-paie 9 € par salarié, minimum 150 €", () => {
    assert.deepEqual([offerPriceCents("FACTURATION", 0), offerPriceCents("FOURNISSEURS", 0), offerPriceCents("COMPLET", 99)], [19000, 14000, 39000])
    assert.deepEqual([offerPriceCents("PREPAIE", 24), offerPriceCents("PREPAIE", 16), offerPriceCents("PREPAIE", 17), offerPriceCents("PREPAIE", -3)], [21600, 15000, 15300, 15000])
  })
  it("pré-paie : ligne au salarié, ou minimum mensuel", () => {
    const a = subscriptionLines("PREPAIE", JAN, 24, false)
    assert.deepEqual(a.map((l) => [l.designation, l.description, l.quantityHundredths, l.unitPriceCents, l.unit, l.vatRateBp]), [["Planificator Pilote Pré-paie — janvier 2027", "24 salariés actifs", BigInt(2400), BigInt(900), "salarié", 2000]])
    const b = subscriptionLines("PREPAIE", JAN, 1, false)
    assert.deepEqual(b.map((l) => [l.description, l.quantityHundredths, l.unitPriceCents]), [["Minimum mensuel (1 salarié actif)", BigInt(100), BigInt(15000)]])
  })
  it("brouillon : mise en route en plus, totaux TTC à 20 %, échéance, objet", () => {
    const d = subscriptionDraft(WS, "FACTURATION", JAN, 0, true, 30)
    assert.deepEqual(d.lines.map((l) => l.designation), ["Planificator Pilote Facturation — janvier 2027", "Mise en route Planificator Pilote"])
    assert.deepEqual([d.totals.totalHTCents, d.totals.totalVATCents, d.totals.totalTTCCents], [BigInt(48000), BigInt(9600), BigInt(57600)])
    assert.equal(d.dueDate?.toISOString(), "2027-01-31T00:00:00.000Z")
    assert.equal(d.subject, "Planificator Pilote — janvier 2027")
    assert.equal(d.worksiteId, WS)
    assert.equal(subscriptionDraft(WS, "COMPLET", JAN, 0, false, 1000).dueDate?.toISOString(), "2027-04-01T00:00:00.000Z", "délai plafonné à 90 jours")
  })
  it("mois facturé : le suivant, à l'heure de Paris", () => {
    assert.deepEqual(billingMonthOf(new Date("2026-12-23T10:00:00Z")), JAN)
    assert.deepEqual(billingMonthOf(new Date("2026-12-31T23:30:00Z")), { year: 2027, month: 2 }, "déjà le 1er janvier à Paris")
  })
  it("saisie contrôlée", () => {
    assert.deepEqual(parseSubscriptionInput({ clientCompanyId: CLIENT, offer: "NONE", worksiteId: "x" }), { ok: true, value: { clientCompanyId: CLIENT, offer: "NONE", worksiteId: null } })
    assert.equal(parseSubscriptionInput({ clientCompanyId: CLIENT, offer: "GRATUIT", worksiteId: WS }).ok, false)
    assert.equal(parseSubscriptionInput({ clientCompanyId: CLIENT, offer: "COMPLET", worksiteId: "" }).ok, false)
    assert.equal(parseSubscriptionInput({ clientCompanyId: "x' OR 1", offer: "COMPLET", worksiteId: WS }).ok, false)
  })
})

type Sub = { id: string; billingCompanyId: string; clientCompanyId: string; offer: string; worksiteId: string; startMonth: string; active: boolean; createdAt: Date }
function fakeDb(subs: Sub[], links: { subscriptionId: string; month: string }[] = [], employees = 3) {
  const writes: { op: string; data: Record<string, unknown> }[] = []
  const db = {
    pilotSubscription: {
      findMany: async ({ where }: { where: { billingCompanyId: string; active: boolean; startMonth: { lte: string } } }) =>
        subs.filter((s) => s.billingCompanyId === where.billingCompanyId && s.active === where.active && s.startMonth <= where.startMonth.lte)
          .map((s) => ({ ...s, clientCompany: { name: `Société ${s.id}` }, invoices: links.filter((l) => l.subscriptionId === s.id).map((l) => ({ month: l.month })) })),
      findUnique: async ({ where }: { where: { billingCompanyId_clientCompanyId: { billingCompanyId: string; clientCompanyId: string } } }) =>
        subs.find((s) => s.billingCompanyId === where.billingCompanyId_clientCompanyId.billingCompanyId && s.clientCompanyId === where.billingCompanyId_clientCompanyId.clientCompanyId) ?? null,
      update: async (a: { data: Record<string, unknown> }) => { writes.push({ op: "update", data: a.data }); return {} },
      create: async (a: { data: Record<string, unknown> }) => { writes.push({ op: "create", data: a.data }); return {} },
    },
    pilotSubscriptionInvoice: {
      create: async ({ data }: { data: { subscriptionId: string; month: string } }) => {
        if (links.some((l) => l.subscriptionId === data.subscriptionId && l.month === data.month)) throw new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "5" })
        links.push(data); writes.push({ op: "link", data }); return {}
      },
    },
    company: { findFirst: async ({ where }: { where: { id: string } }) => (where.id === CLIENT ? { id: CLIENT } : null) },
    worksite: { findFirst: async ({ where }: { where: { id: string; companyId: string } }) => (where.id === WS && where.companyId === BILLING ? { id: WS } : null) },
    employee: { groupBy: async ({ where }: { where: { companyId: { in: string[] } } }) => where.companyId.in.map((companyId) => ({ companyId, _count: { _all: employees } })) },
    billingSettings: { findUnique: async () => null },
  }
  return { db: db as unknown as PrismaClient, writes, links }
}
const sub = (id: string, over: Partial<Sub> = {}): Sub => ({ id, billingCompanyId: BILLING, clientCompanyId: `cm${id.padEnd(23, "0")}`, offer: "FACTURATION", worksiteId: WS, startMonth: "2027-01", active: true, createdAt: new Date(0), ...over })
const CTX = { companyId: BILLING, userId: "cmuser000000000000000000a" }
const NOW = new Date("2026-12-23T10:00:00Z")

describe("préparation des brouillons", () => {
  it("un brouillon par abonnement actif et commencé ; mise en route sur la première seulement ; aucun doublon", async () => {
    const { db, links } = fakeDb([sub("a"), sub("b", { offer: "PREPAIE" }), sub("c", { active: false }), sub("d", { startMonth: "2027-02" })], [{ subscriptionId: "b", month: "2026-12" }], 20)
    const drafts: { lines: string[]; ttc: bigint }[] = []
    let n = 0
    const create = (async (_db: unknown, ctx: { companyId: string }, d: { lines: { designation: string }[]; totals: { totalTTCCents: bigint } }) => {
      assert.equal(ctx.companyId, BILLING)
      drafts.push({ lines: d.lines.map((l) => l.designation), ttc: d.totals.totalTTCCents })
      return { ok: true, value: { id: `inv${++n}`, number: `BR-${n}` } }
    }) as unknown as Parameters<typeof prepareMonthlyDrafts>[3]
    const r = await prepareMonthlyDrafts(db, CTX, NOW, create)
    assert.deepEqual([r.month, r.created, r.already, r.failed.length], ["2027-01", 2, 0, 0])
    assert.deepEqual(drafts, [
      { lines: ["Planificator Pilote Facturation — janvier 2027", "Mise en route Planificator Pilote"], ttc: BigInt(57600) },
      { lines: ["Planificator Pilote Pré-paie — janvier 2027"], ttc: BigInt(21600) },
    ])
    assert.deepEqual(links.filter((l) => l.month === "2027-01").map((l) => l.subscriptionId), ["a", "b"])
    const again = await prepareMonthlyDrafts(db, CTX, NOW, create)
    assert.deepEqual([again.created, again.already, drafts.length], [0, 2, 2], "seconde préparation : rien de nouveau")
  })
  it("refus de createDraftInvoice : signalé avec le nom de la société, sans lien enregistré", async () => {
    const { db, links } = fakeDb([sub("a")])
    const create = (async () => ({ ok: false, error: "Chantier introuvable." })) as unknown as Parameters<typeof prepareMonthlyDrafts>[3]
    const r = await prepareMonthlyDrafts(db, CTX, NOW, create)
    assert.deepEqual(r.failed, [{ company: "Société a", error: "Chantier introuvable." }])
    assert.equal(links.length, 0)
  })
})

describe("enregistrement d'un abonnement", () => {
  it("création : premier mois facturé = mois suivant", async () => {
    const { db, writes } = fakeDb([])
    assert.deepEqual(await saveSubscription(db, CTX, { clientCompanyId: CLIENT, offer: "COMPLET", worksiteId: WS }, NOW), { ok: true })
    assert.deepEqual(writes, [{ op: "create", data: { billingCompanyId: BILLING, clientCompanyId: CLIENT, worksiteId: WS, offer: "COMPLET", startMonth: "2027-01", updatedById: CTX.userId } }])
  })
  it("changement d'offre : début conservé ; réactivation : reprise au mois suivant ; « Aucune » : arrêt", async () => {
    const active = fakeDb([sub("x", { clientCompanyId: CLIENT, startMonth: "2026-06" })])
    await saveSubscription(active.db, CTX, { clientCompanyId: CLIENT, offer: "PREPAIE", worksiteId: WS }, NOW)
    assert.deepEqual(active.writes[0].data, { offer: "PREPAIE", worksiteId: WS, active: true, updatedById: CTX.userId })
    const stopped = fakeDb([sub("x", { clientCompanyId: CLIENT, active: false })])
    await saveSubscription(stopped.db, CTX, { clientCompanyId: CLIENT, offer: "FACTURATION", worksiteId: WS }, NOW)
    assert.equal(stopped.writes[0].data.startMonth, "2027-01")
    await saveSubscription(active.db, CTX, { clientCompanyId: CLIENT, offer: "NONE", worksiteId: null }, NOW)
    assert.deepEqual(active.writes[1], { op: "update", data: { active: false, updatedById: CTX.userId } })
  })
  it("refus : propre société, chantier d'une autre société", async () => {
    const { db, writes } = fakeDb([])
    assert.equal((await saveSubscription(db, CTX, { clientCompanyId: BILLING, offer: "COMPLET", worksiteId: WS }, NOW)).ok, false)
    assert.deepEqual(await saveSubscription(db, CTX, { clientCompanyId: CLIENT, offer: "COMPLET", worksiteId: "cmotherws00000000000000aa" }, NOW), { ok: false, error: "Chantier de facturation introuvable dans votre société." })
    assert.equal(writes.length, 0)
  })
})

describe("accès et migration", () => {
  it("page et actions réservées au super-administrateur", () => {
    const page = readFileSync("src/app/(dashboard)/abonnements-pilote/page.tsx", "utf8")
    assert.match(page, /session\.user\.role !== "SUPER_ADMIN"/)
    const actions = readFileSync("src/lib/actions/pilot-subscription.actions.ts", "utf8")
    assert.match(actions, /u\.role !== "SUPER_ADMIN"/)
    assert.equal(actions.split("await superAdminContext()").length - 1, 2, "les deux actions vérifient le rôle")
  })
  it("scripts Neon : bonne base, empreinte du fichier de migration", () => {
    const M = "20270106120000_pilot_subscriptions"
    const sum = createHash("sha256").update(readFileSync(`prisma/migrations/${M}/migration.sql`)).digest("hex")
    for (const [file, db] of [[`docs/runbooks/neon-${M}.sql`, "neondb"], [`docs/runbooks/neon-${M}.staging.sql`, "planificator_staging"]]) {
      const s = readFileSync(file, "utf8")
      assert.ok(s.includes(`current_database() <> '${db}'`), file)
      assert.ok(s.includes(`'${sum}'`), `${file} : empreinte`)
      assert.ok(s.includes("CREATE TABLE \"pilot_subscriptions\"") && s.includes("CREATE TABLE \"pilot_subscription_invoices\""), file)
    }
  })
})
