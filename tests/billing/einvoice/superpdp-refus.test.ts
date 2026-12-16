/** Lot PA6 — refus d'une facture fournisseur reçue par Super PDP, transmis au fournisseur (fr:210) avec un motif normalisé. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { declareRefused, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { isRefusalCode, receivedRemoteId, refusalView, refuseReceivedInvoice, REFUSAL_REASONS } from "@/lib/billing/einvoice/refusal.service"
import { NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const session = async () => SESSION
const CTX = { companyId: "co1", userId: "u1" }

function fakeDb(o: { status?: string; validatedAt?: Date | null; name?: string | null; history?: boolean } = {}) {
  const logs: unknown[] = []
  const db = {
    supplierInvoice: { findFirst: async ({ where }: { where: { companyId: string } }) => (where.companyId === "co1" ? { id: "si1", status: o.status ?? "REJECTED", validatedAt: o.validatedAt ?? null, file: o.name === null ? null : { originalName: o.name ?? "superpdp-42.pdf" } } : null) },
    historyLog: { create: async (q: unknown) => { logs.push(q); return {} }, findFirst: async () => (o.history ? { id: "h1" } : null) },
    integrationConnection: { findFirst: async () => null },
  } as never
  return { db, logs }
}

/** Super PDP simulé : facture reçue 42 (événements donnés), enregistre les statuts envoyés. */
function platform(events: { status_code: string; created_at: string }[], posted: unknown[] = []): Fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith("/v1.beta/invoice_events") && init?.method === "POST") { posted.push(JSON.parse(String(init.body))); return Response.json({ id: 2, invoice_id: 42, status_code: "fr:210", created_at: "2026-12-17T09:00:00Z" }) }
    if (u.endsWith("/v1.beta/invoices/42")) return Response.json({ id: 42, direction: "in", events })
    return new Response(null, { status: 404 })
  }) as Fetch
}
const RECEIVED = [{ status_code: "fr:203", created_at: "2026-12-16T12:00:00Z" }]

test("client : fr:210 envoyé avec le motif, refus de la plateforme traduit", async () => {
  const posted: unknown[] = []
  const e = await declareRefused(SESSION, 42, "DOUBLON", platform(RECEIVED, posted))
  assert.equal(e?.statusCode, "fr:210")
  assert.deepEqual(posted, [{ invoice_id: 42, status_code: "fr:210", details: [{ reason: "DOUBLON" }] }])
  const refused = (async () => Response.json({ message: "motif invalide" }, { status: 422 })) as Fetch
  await assert.rejects(declareRefused(SESSION, 42, "DOUBLON", refused), (x) => x instanceof SuperPdpError && x.code === "REJECTED" && x.detail === "motif invalide")
})

test("motifs : liste normalisée du statut « refusée », pièce Super PDP reconnue par son nom", () => {
  assert.equal(REFUSAL_REASONS.length, 13)
  assert.ok(isRefusalCode("TRANSAC_INC"))
  assert.ok(!isRefusalCode("AUTRE"), "« Autre » n'est admis que pour « en litige »")
  assert.equal(receivedRemoteId("superpdp-42.pdf"), 42)
  assert.equal(receivedRemoteId("facture.pdf"), null)
  assert.equal(receivedRemoteId("superpdp-42.pdf.exe"), null)
  assert.equal(receivedRemoteId(null), null)
})

test("refus : envoyé une seule fois et tracé ; jamais pour une facture non rejetée, annulée ou déposée à la main", async () => {
  const posted: unknown[] = []
  const { db, logs } = fakeDb()
  assert.deepEqual(await refuseReceivedInvoice(db, CTX, "si1", "DOUBLON", { session, fetch: platform(RECEIVED, posted) }), { ok: true, already: false })
  assert.equal(posted.length, 1)
  assert.equal(logs.length, 1)
  assert.match(JSON.stringify(logs[0]), /Refus transmis au fournisseur par Super PDP — motif DOUBLON/)

  const again: unknown[] = []
  assert.deepEqual(await refuseReceivedInvoice(fakeDb().db, CTX, "si1", "DOUBLON", { session, fetch: platform([...RECEIVED, { status_code: "fr:210", created_at: "t" }], again) }), { ok: true, already: true })
  assert.equal(again.length, 0)

  const err = async (o: Parameters<typeof fakeDb>[0], reason: unknown = "DOUBLON") => {
    const r = await refuseReceivedInvoice(fakeDb(o).db, CTX, "si1", reason, { session, fetch: platform(RECEIVED) })
    assert.equal(r.ok, false)
    return (r as { error: string }).error
  }
  assert.match(await err({}, "AUTRE"), /motif/)
  assert.match(await err({ status: "PENDING" }), /Rejetez d'abord/)
  assert.match(await err({ validatedAt: new Date() }), /validée puis annulée/)
  assert.match(await err({ name: "scan.pdf" }), /pas été reçue par la plateforme/)
  assert.match((await refuseReceivedInvoice(fakeDb().db, { companyId: "co2", userId: "u1" }, "si1", "DOUBLON", { session, fetch: platform(RECEIVED) }) as { error: string }).error, /introuvable/)
})

test("sans compte connecté : refus impossible et carte cachée", async () => {
  assert.deepEqual(await refuseReceivedInvoice(fakeDb().db, CTX, "si1", "DOUBLON", { env: {} }), { ok: false, error: NOT_CONNECTED_MESSAGE })
  assert.deepEqual(await refusalView(fakeDb().db, CTX, { id: "si1", status: "REJECTED", cancelled: false, fileName: "superpdp-42.pdf" }), { state: "NONE" })
  assert.deepEqual(await refusalView(fakeDb().db, CTX, { id: "si1", status: "PENDING", cancelled: false, fileName: "superpdp-42.pdf" }), { state: "NONE" })
})

test("câblage : carte sur la facture rejetée, motif obligatoire, confirmation, administrateur comptable", () => {
  const page = readFileSync("src/app/(dashboard)/comptabilite/fournisseurs/[id]/page.tsx", "utf8")
  assert.match(page, /refusalView\(prisma, ctx, \{ id: s\.id, status: s\.status, cancelled,/)
  assert.match(page, /refusal\.state !== "NONE" && <SuperPdpRefuseCard/)
  const card = readFileSync("src/components/comptabilite/SuperPdpRefuseCard.tsx", "utf8")
  assert.match(card, /window\.confirm\(/)
  assert.match(card, /Choisissez le motif du refus/)
  assert.doesNotMatch(card, /refusal\.service/, "l'écran n'importe pas le service serveur")
  const actions = readFileSync("src/lib/actions/accounting-c5.actions.ts", "utf8")
  assert.match(actions, /export async function refuseSuperPdpInvoiceAction[\s\S]*?run\(async \(ctx\) => \{\s*const done = await refuseReceivedInvoice\(prisma, ctx, i\.data, reason\)/)
})
