/** Lot PA4 — statut « encaissée » (fr:212) envoyé à Super PDP pour une facture déposée et payée en totalité. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Prisma } from "@prisma/client"
import { declareCollected, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { declareCollectedAfterPayment, declareInvoiceCollected, getTransmission, NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const session = async () => SESSION

function fakeDb(o: { status?: string; kind?: string; ttc?: string; paidCents?: bigint } = {}) {
  return {
    invoice: { findFirst: async ({ where }: { where: { id: string; companyId: string } }) => (where.companyId === "co1" ? { id: where.id, status: o.status ?? "PAID", kind: o.kind ?? "INVOICE", totalTTC: new Prisma.Decimal(o.ttc ?? "120.00") } : null) },
    invoicePayment: { aggregate: async () => ({ _sum: { amountCents: o.paidCents ?? BigInt(12000) } }) },
    integrationConnection: { findFirst: async () => null },
  } as never
}

/** Super PDP simulé : facture 7 déposée (événements donnés), enregistre les statuts envoyés. */
function platform(events: { status_code: string; created_at: string }[], posted: unknown[] = []): Fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith("/v1.beta/invoice_events") && init?.method === "POST") { posted.push(JSON.parse(String(init.body))); return Response.json({ id: 1, invoice_id: 7, status_code: "fr:212", created_at: "2026-12-16T15:00:00Z", status_text: "Encaissée" }) }
    if (u.endsWith("/v1.beta/invoices/7")) return Response.json({ id: 7, external_id: "inv-1", events })
    return Response.json({ data: [{ id: 7, external_id: "inv-1" }], has_before: false })
  }) as Fetch
}
const ISSUED = [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }]

test("client : fr:212 envoyé pour la facture déposée, refus traduit", async () => {
  const posted: unknown[] = []
  const e = await declareCollected(SESSION, 7, platform(ISSUED, posted))
  assert.equal(e?.statusCode, "fr:212")
  assert.deepEqual(posted, [{ invoice_id: 7, status_code: "fr:212" }])
  const refused = (async () => Response.json({ message: "statut déjà présent" }, { status: 400 })) as Fetch
  await assert.rejects(declareCollected(SESSION, 7, refused), (x) => x instanceof SuperPdpError && x.code === "REJECTED" && x.detail === "statut déjà présent")
})

test("suivi : payée en totalité = à déclarer ; déjà déclarée ; soldée par avoir = à la main ; pas payée", async () => {
  const v = await getTransmission(fakeDb(), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(v.state === "SENT" && v.collection, "TO_DECLARE")
  const done = await getTransmission(fakeDb(), "co1", "inv-1", { session, fetch: platform([...ISSUED, { status_code: "fr:212", created_at: "2026-12-16T13:00:00Z" }]) })
  assert.equal(done.state === "SENT" && done.collection, "DONE")
  const credit = await getTransmission(fakeDb({ paidCents: BigInt(10000) }), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(credit.state === "SENT" && credit.collection, "MANUAL")
  const open = await getTransmission(fakeDb({ status: "PARTIAL" }), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(open.state === "SENT" && open.collection, "NONE")
})

test("déclaration : envoyée une seule fois ; refusée si non payée, non transmise ou soldée par avoir", async () => {
  const posted: unknown[] = []
  assert.deepEqual(await declareInvoiceCollected(fakeDb(), "co1", "inv-1", { session, fetch: platform(ISSUED, posted) }), { ok: true, already: false })
  assert.equal(posted.length, 1)
  const again: unknown[] = []
  assert.deepEqual(await declareInvoiceCollected(fakeDb(), "co1", "inv-1", { session, fetch: platform([{ status_code: "fr:212", created_at: "t" }], again) }), { ok: true, already: true })
  assert.equal(again.length, 0)
  assert.match((await declareInvoiceCollected(fakeDb({ status: "SENT" }), "co1", "inv-1", { session, fetch: platform(ISSUED) }) as { error: string }).error, /pas encore payée/)
  assert.match((await declareInvoiceCollected(fakeDb({ paidCents: BigInt(5000) }), "co1", "inv-1", { session, fetch: platform(ISSUED) }) as { error: string }).error, /espace Super PDP/)
  const notSent = (async () => Response.json({ data: [], has_before: false })) as Fetch
  assert.match((await declareInvoiceCollected(fakeDb(), "co1", "inv-1", { session, fetch: notSent }) as { error: string }).error, /pas été transmise/)
  assert.match((await declareInvoiceCollected(fakeDb(), "co2", "inv-1", { session, fetch: platform(ISSUED) }) as { error: string }).error, /introuvable/)
  const app = { NEXTAUTH_URL: "https://www.planificatorpro.fr", SUPERPDP_CLIENT_ID: "id", SUPERPDP_CLIENT_SECRET: "secret-123" }
  assert.deepEqual(await declareInvoiceCollected(fakeDb(), "co1", "inv-1", { env: app }), { ok: false, error: NOT_CONNECTED_MESSAGE })
})

test("après paiement : déclaration automatique au mieux, jamais d'erreur remontée, rien si non connectée", async () => {
  const posted: unknown[] = []
  await declareCollectedAfterPayment(fakeDb(), "co1", "inv-1", { session, fetch: platform(ISSUED, posted) })
  assert.equal(posted.length, 1)
  const down = (async () => { throw new TypeError("fetch failed") }) as Fetch
  await declareCollectedAfterPayment(fakeDb(), "co1", "inv-1", { session, fetch: down })
  let called = false
  const spy = (async () => { called = true; return Response.json({}) }) as Fetch
  await declareCollectedAfterPayment(fakeDb(), "co1", "inv-1", { env: { NEXTAUTH_URL: "https://www.planificatorpro.fr" }, fetch: spy })
  assert.equal(called, false)
})

test("câblage : paiement soldant la facture ⇒ déclaration après coup ; bouton avec confirmation ; administrateur facturation", () => {
  const pay = readFileSync("src/lib/actions/invoice-c2.actions.ts", "utf8")
  assert.match(pay, /x\.ok && x\.value\.status === "PAID"\) await declareCollectedAfterPayment\(prisma, ctx\.companyId, id\.data\)/)
  const card = readFileSync("src/components/factures/EInvoiceTransmissionCard.tsx", "utf8")
  assert.match(card, /collection === "TO_DECLARE" && <Button/)
  assert.match(card, /Déclarer la facture \$\{number\} encaissée/)
  const actions = readFileSync("src/lib/actions/einvoice-transmission.actions.ts", "utf8")
  assert.match(actions, /declareEInvoiceCollectedAction[\s\S]*?requireBillingAdmin\(\)/)
})

test("lot PA14 : facture d'acompte payée = à déclarer, sans montant (le total) ; un avoir jamais", async () => {
  const dep = await getTransmission(fakeDb({ kind: "DEPOSIT" }), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(dep.state === "SENT" && dep.collection, "TO_DECLARE")
  const posted: unknown[] = []
  assert.deepEqual(await declareInvoiceCollected(fakeDb({ kind: "DEPOSIT" }), "co1", "inv-1", { session, fetch: platform(ISSUED, posted) }), { ok: true, already: false })
  assert.deepEqual(posted, [{ invoice_id: 7, status_code: "fr:212" }], "statut seul : Super PDP retient le total de l'acompte")
  const depOpen = await getTransmission(fakeDb({ kind: "DEPOSIT", status: "PARTIAL" }), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(depOpen.state === "SENT" && depOpen.collection, "NONE")
  const credit = await getTransmission(fakeDb({ kind: "CREDIT_NOTE" }), "co1", "inv-1", { session, fetch: platform(ISSUED) })
  assert.equal(credit.state === "SENT" && credit.collection, "NONE")
  const none: unknown[] = []
  assert.match((await declareInvoiceCollected(fakeDb({ kind: "CREDIT_NOTE" }), "co1", "inv-1", { session, fetch: platform(ISSUED, none) }) as { error: string }).error, /avoir/)
  assert.equal(none.length, 0)
})
