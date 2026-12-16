/** Lot PA8 — litige signalé au fournisseur (fr:207, motif normalisé) sur une facture reçue par Super PDP encore à valider. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { declareDisputed, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { DISPUTE_REASONS, disputeReceivedInvoice, disputeView, isDisputeCode } from "@/lib/billing/einvoice/dispute.service"
import { REFUSAL_REASONS } from "@/lib/billing/einvoice/refusal-reasons"
import { NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const session = async () => SESSION
const CTX = { companyId: "co1", userId: "u1" }

function fakeDb(o: { status?: string; name?: string | null } = {}) {
  const logs: { data: { detail: string } }[] = []
  const db = {
    supplierInvoice: { findFirst: async ({ where }: { where: { companyId: string } }) => (where.companyId === "co1" ? { id: "si1", status: o.status ?? "PENDING", file: o.name === null ? null : { originalName: o.name ?? "superpdp-42.pdf" } } : null) },
    historyLog: { create: async (q: { data: { detail: string } }) => { logs.push(q); return {} }, findFirst: async () => null },
    integrationConnection: { findFirst: async () => null },
  } as never
  return { db, logs }
}

function platform(events: { status_code: string; created_at: string }[], posted: unknown[] = []): Fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith("/v1.beta/invoice_events") && init?.method === "POST") { posted.push(JSON.parse(String(init.body))); return Response.json({ id: 2, invoice_id: 42, status_code: "fr:207", created_at: "2026-12-17T09:00:00Z" }) }
    if (u.endsWith("/v1.beta/invoices/42")) return Response.json({ id: 42, direction: "in", events })
    return new Response(null, { status: 404 })
  }) as Fetch
}
const RECEIVED = [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }]

test("client : fr:207 envoyé avec le motif, refus de la plateforme traduit", async () => {
  const posted: unknown[] = []
  const e = await declareDisputed(SESSION, 42, "QTE_ERR", platform(RECEIVED, posted))
  assert.equal(e?.statusCode, "fr:207")
  assert.deepEqual(posted, [{ invoice_id: 42, status_code: "fr:207", details: [{ reason: "QTE_ERR" }] }])
  const refused = (async () => Response.json({ message: "motif invalide" }, { status: 400 })) as Fetch
  await assert.rejects(declareDisputed(SESSION, 42, "QTE_ERR", refused), (x) => x instanceof SuperPdpError && x.code === "REJECTED" && x.detail === "motif invalide")
})

test("motifs : ceux du refus plus les écarts de prix, quantité, livraison… ; « Autre » non proposé", () => {
  assert.equal(DISPUTE_REASONS.length, REFUSAL_REASONS.length + 11)
  assert.equal(new Set(DISPUTE_REASONS.map((r) => r.code)).size, DISPUTE_REASONS.length)
  for (const c of ["PU_ERR", "QTE_ERR", "LIVR_INCOMP", "DOUBLON"]) assert.ok(isDisputeCode(c), c)
  assert.ok(!isDisputeCode("AUTRE"))
})

test("litige : envoyé une seule fois et tracé ; jamais après un refus ni hors facture à valider reçue par la plateforme", async () => {
  const posted: unknown[] = []
  const { db, logs } = fakeDb()
  assert.deepEqual(await disputeReceivedInvoice(db, CTX, "si1", "PU_ERR", { session, fetch: platform(RECEIVED, posted) }), { ok: true, already: false })
  assert.equal(posted.length, 1)
  assert.match(logs[0].data.detail, /Litige signalé au fournisseur par Super PDP — motif PU_ERR/)

  const again: unknown[] = []
  assert.deepEqual(await disputeReceivedInvoice(fakeDb().db, CTX, "si1", "PU_ERR", { session, fetch: platform([...RECEIVED, { status_code: "fr:207", created_at: "t" }], again) }), { ok: true, already: true })
  assert.equal(again.length, 0)
  const afterRefusal = await disputeReceivedInvoice(fakeDb().db, CTX, "si1", "PU_ERR", { session, fetch: platform([...RECEIVED, { status_code: "fr:210", created_at: "t" }], again) })
  assert.match((afterRefusal as { error: string }).error, /déjà été refusée/)
  assert.equal(again.length, 0)

  const err = async (o: Parameters<typeof fakeDb>[0], reason: unknown = "PU_ERR") => ((await disputeReceivedInvoice(fakeDb(o).db, CTX, "si1", reason, { session, fetch: platform(RECEIVED) })) as { error: string }).error
  assert.match(await err({}, "AUTRE"), /motif/)
  assert.match(await err({ status: "VALIDATED" }), /encore à valider/)
  assert.match(await err({ status: "REJECTED" }), /encore à valider/)
  assert.match(await err({ name: "scan.pdf" }), /pas été reçue par la plateforme/)
  assert.match(((await disputeReceivedInvoice(fakeDb().db, { companyId: "co2", userId: "u1" }, "si1", "PU_ERR", { session })) as { error: string }).error, /introuvable/)
})

test("sans compte connecté : litige impossible et carte cachée", async () => {
  assert.deepEqual(await disputeReceivedInvoice(fakeDb().db, CTX, "si1", "PU_ERR", { env: {} }), { ok: false, error: NOT_CONNECTED_MESSAGE })
  assert.deepEqual(await disputeView(fakeDb().db, CTX, { id: "si1", status: "PENDING", fileName: "superpdp-42.pdf" }), { state: "NONE" })
  assert.deepEqual(await disputeView(fakeDb().db, CTX, { id: "si1", status: "VALIDATED", fileName: "superpdp-42.pdf" }), { state: "NONE" })
})

test("câblage : carte sur la facture à valider, motif obligatoire, confirmation, administrateur comptable", () => {
  const page = readFileSync("src/app/(dashboard)/comptabilite/fournisseurs/[id]/page.tsx", "utf8")
  assert.match(page, /disputeView\(prisma, ctx, \{ id: s\.id, status: s\.status,/)
  assert.match(page, /dispute\.state !== "NONE" && <SuperPdpDisputeCard/)
  const card = readFileSync("src/components/comptabilite/SuperPdpDisputeCard.tsx", "utf8")
  assert.match(card, /window\.confirm\(/)
  assert.match(card, /Choisissez le motif du litige/)
  assert.doesNotMatch(card, /dispute\.service/, "l'écran n'importe pas le service serveur")
  const actions = readFileSync("src/lib/actions/accounting-c5.actions.ts", "utf8")
  assert.match(actions, /export async function disputeSuperPdpInvoiceAction[\s\S]*?run\(async \(ctx\) => \{\s*const done = await disputeReceivedInvoice\(prisma, ctx, i\.data, reason\)/)
})
