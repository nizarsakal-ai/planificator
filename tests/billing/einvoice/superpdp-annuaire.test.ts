/** Lot PA10 — client vérifié dans l'annuaire national de la facturation électronique avant la transmission. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { lookupDirectory, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { buyerSiren } from "@/lib/billing/einvoice/facturx.service"
import { getTransmission } from "@/lib/billing/einvoice/transmission.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const session = async () => SESSION

/** Super PDP simulé : aucune facture déposée ; annuaire selon `entries` (par SIREN). */
function platform(entries: Record<string, { identifier: string; is_active: boolean }[]>, asked: string[] = [], directoryStatus = 200): Fetch {
  return (async (url: string | URL | Request) => {
    const u = new URL(String(url))
    if (u.pathname === "/v1.beta/french_directory/entries") {
      asked.push(u.searchParams.get("number") ?? "")
      return directoryStatus === 200 ? Response.json({ data: entries[u.searchParams.get("number") ?? ""] ?? [] }) : new Response(null, { status: directoryStatus })
    }
    if (u.pathname === "/v1.beta/invoices") return Response.json({ data: [], has_before: false })
    return new Response(null, { status: 404 })
  }) as Fetch
}

function fakeDb(o: { siret?: string | null; snapshotBuyer?: string[] } = {}) {
  return {
    invoice: { findFirst: async ({ where }: { where: { companyId: string } }) => (where.companyId === "co1" ? { id: "inv-1", status: "SENT", client: { siret: o.siret ?? null } } : null) },
    invoiceDocumentSnapshot: { findFirst: async () => (o.snapshotBuyer ? { schemaVersion: 1, seller: { name: "Vendeur", lines: [] }, buyer: { name: "Client", lines: o.snapshotBuyer }, document: {}, createdAt: new Date() } : null) },
    integrationConnection: { findFirst: async () => null },
  } as never
}

test("client : adresse active retenue, entrée inactive ignorée, erreur traduite", async () => {
  const asked: string[] = []
  assert.deepEqual(await lookupDirectory(SESSION, "853322915", platform({ "853322915": [{ identifier: "0225:853322915_old", is_active: false }, { identifier: "0225:853322915", is_active: true }] }, asked)), { active: true, identifier: "0225:853322915" })
  assert.deepEqual(asked, ["853322915"])
  assert.deepEqual(await lookupDirectory(SESSION, "111111111", platform({ "111111111": [{ identifier: "0225:111111111", is_active: false }] })), { active: false, identifier: null })
  await assert.rejects(lookupDirectory(SESSION, "1", platform({}, [], 500)), (e) => e instanceof SuperPdpError && e.code === "HTTP")
})

test("SIREN du client : identité figée de la facture d'abord, sinon fiche client", async () => {
  assert.equal(await buyerSiren(fakeDb({ snapshotBuyer: ["12 rue X", "SIRET 85332291500017"], siret: "11111111100011" }), "co1", "inv-1"), "853322915")
  assert.equal(await buyerSiren(fakeDb({ siret: "853 322 915 00017" }), "co1", "inv-1"), "853322915")
  assert.equal(await buyerSiren(fakeDb({ siret: "853322915" }), "co1", "inv-1"), "853322915")
  assert.equal(await buyerSiren(fakeDb({}), "co1", "inv-1"), null)
  assert.equal(await buyerSiren(fakeDb({ siret: "853322915" }), "co2", "inv-1"), null)
})

test("carte avant transmission : client inscrit, absent, sans SIREN, annuaire illisible", async () => {
  const entries = { "853322915": [{ identifier: "0225:853322915", is_active: true }] }
  const view = async (db: never, f: Fetch) => getTransmission(db, "co1", "inv-1", { session, fetch: f })
  assert.deepEqual(await view(fakeDb({ siret: "85332291500017" }), platform(entries)), { state: "NOT_SENT", directory: "LISTED" })
  assert.deepEqual(await view(fakeDb({ siret: "11111111100011" }), platform(entries)), { state: "NOT_SENT", directory: "NOT_LISTED" })
  const asked: string[] = []
  assert.deepEqual(await view(fakeDb({}), platform(entries, asked)), { state: "NOT_SENT", directory: "NO_SIREN" })
  assert.equal(asked.length, 0, "sans SIREN, l'annuaire n'est pas interrogé")
  assert.deepEqual(await view(fakeDb({ siret: "85332291500017" }), platform(entries, [], 503)), { state: "NOT_SENT", directory: "UNKNOWN" }, "annuaire en panne : la transmission reste possible")
})

test("câblage : messages de la carte, rien ne bloque la transmission", () => {
  const card = readFileSync("src/components/factures/EInvoiceTransmissionCard.tsx", "utf8")
  assert.match(card, /view\.directory === "NOT_LISTED"/)
  assert.match(card, /view\.directory === "NO_SIREN"/)
  assert.match(card, /view\?\.state === "NOT_SENT" && <Button/)
})
