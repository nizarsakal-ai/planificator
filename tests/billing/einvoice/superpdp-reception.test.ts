/** Lot PA3 — réception des factures fournisseurs par Super PDP : liste, téléchargement Factur-X, lecture, enregistrement « À valider ». */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { PDFDocument } from "pdf-lib"
import type { PrismaClient } from "@prisma/client"
import { buildFacturXml, type EInvoiceInput } from "@/lib/billing/einvoice/facturx.core"
import { attachFacturX } from "@/lib/billing/einvoice/facturx-pdf"
import { downloadFacturX, listIncoming, SuperPdpError, type Fetch } from "@/lib/billing/einvoice/superpdp.client"
import { importReceivedInvoices, importSummary, incomingFileName, inputFromEInvoice, planImport } from "@/lib/billing/einvoice/reception.service"
import { NOT_CONNECTED_MESSAGE } from "@/lib/billing/einvoice/transmission.service"
import type { SupplierInvoiceInput } from "@/lib/accounting/c5/supplier-invoice.service"

const SESSION = { apiUrl: "https://api.superpdp.tech", accessToken: "tok-societe" }
const CTX = { companyId: "co-1", userId: "u-1" }

const input = (number: string): EInvoiceInput => ({
  number, kind: "INVOICE", issueDate: new Date("2026-12-02T00:00:00Z"), dueDate: null,
  seller: { name: "Négoce Matériaux", address: "3 quai Ouest, 69002 Lyon", siret: "55210055400013", siren: "552100554", vatNumber: "FR12552100554", email: null },
  buyer: { name: "GALYA EVENTS", address: "17 place du Général de Gaulle, 93100 Montreuil", siret: null, siren: "992885251", vatNumber: "FR38992885251", email: null },
  lines: [{ designation: "Plaques BA13", description: null, unit: "u", input: { quantityHundredths: BigInt(1000), unitPriceCents: BigInt(1000), discountBp: 0, vatRateBp: 2000 } }],
  globalDiscountBp: 0, vatReverseCharge: false, vatExempt: false, paymentTerms: null, iban: null, bic: null, purchaseOrderRef: null, precedingInvoice: null, notes: [],
})
async function facturX(number: string) {
  const d = await PDFDocument.create(); d.addPage()
  return attachFacturX(await d.save(), buildFacturXml(input(number)).xml, { title: "Facture", issueDate: new Date("2026-12-02T00:00:00Z") })
}
async function plainPdf() { const d = await PDFDocument.create(); d.addPage(); return d.save() }

/** Super PDP simulé : liste des factures reçues et téléchargement Factur-X. */
function fakePlatform(files: Record<number, Uint8Array | "500">, calls: string[] = []): Fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url); calls.push(`${init?.method ?? "GET"} ${u.replace(SESSION.apiUrl, "")}`)
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer tok-societe")
    if (u.includes("/v1.beta/invoices?")) return Response.json({ data: Object.keys(files).map((id) => ({ id: Number(id), direction: "in", company_id: 1, created_at: "2026-12-16T10:00:00Z" })), count: 3, has_after: false, has_before: false })
    const m = /\/v1\.beta\/invoices\/(\d+)\?format=factur-x$/.exec(u)
    const f = m ? files[Number(m[1])] : undefined
    if (!f || f === "500") return new Response("x", { status: 500 })
    return new Response(f as BlobPart, { status: 200, headers: { "content-type": "application/pdf" } })
  }) as Fetch
}

test("client : factures reçues seulement (direction=in), téléchargement au format Factur-X, erreurs traduites", async () => {
  const calls: string[] = []
  const pdf = await facturX("A-1")
  const f = fakePlatform({ 7: pdf }, calls)
  assert.deepEqual(await listIncoming(SESSION, 100, f), [{ id: 7, createdAt: "2026-12-16T10:00:00Z" }])
  assert.match(calls[0], /direction=in/)
  assert.equal((await downloadFacturX(SESSION, 7, f)).length, pdf.length)
  assert.match(calls[1], /\/v1\.beta\/invoices\/7\?format=factur-x$/)
  await assert.rejects(downloadFacturX(SESSION, 8, f), (e) => e instanceof SuperPdpError && e.code === "HTTP")
  const denied = (async () => new Response("", { status: 401 })) as Fetch
  await assert.rejects(listIncoming(SESSION, 100, denied), (e) => e instanceof SuperPdpError && e.code === "AUTH")
})

test("plan : seulement les nouvelles, les plus anciennes d'abord, plafond par clic", () => {
  const inc = [5, 3, 9, 1].map((id) => ({ id, createdAt: "" }))
  const p = planImport(inc, new Set([incomingFileName(3)]), 2)
  assert.deepEqual(p.todo.map((i) => i.id), [1, 5])
  assert.equal(p.remaining, 1)
})

test("champs : facture complète reprise, SIRET non conforme écarté, pièce incomplète refusée", () => {
  const base = { supplier: "Négoce", siret: "123", invoiceNumber: "A-1", date: "2026-12-02", totalHTCents: BigInt(100), vatCents: BigInt(20), totalTTCCents: BigInt(120), vatRateBp: 2000, category: null, confidence: {}, amountsAdjusted: false, rawText: "" }
  const i = inputFromEInvoice(base, 42)
  assert.equal(i?.siret, null); assert.equal(i?.number, "A-1"); assert.match(i?.notes ?? "", /Super PDP \(n° 42\)/)
  assert.equal(inputFromEInvoice({ ...base, invoiceNumber: null }, 1), null)
  assert.equal(inputFromEInvoice({ ...base, totalTTCCents: null }, 1), null)
})

test("import : nouvelles factures enregistrées « À valider », déjà importée ignorée, illisible et panne comptées", async () => {
  const stored: string[] = []; const created: SupplierInvoiceInput[] = []
  const r = await importReceivedInvoices({} as PrismaClient, CTX, {
    session: async () => SESSION,
    fetch: fakePlatform({ 1: await facturX("A-1"), 2: await facturX("A-2"), 3: await plainPdf(), 4: "500" }),
    knownNames: async () => new Set([incomingFileName(2)]),
    store: async (_d, name) => { stored.push(name); return { ok: true, value: { fileId: `f-${name}`, mime: "application/pdf", size: 1, sha256: "x", duplicate: false } } },
    create: async (inp, fileId, ocr) => { assert.equal(ocr.source, "EINVOICE"); assert.equal(fileId, "f-superpdp-1.pdf"); created.push(inp); return { ok: true, value: { id: "si-1" } } },
  })
  assert.ok(r.ok)
  assert.deepEqual(stored, ["superpdp-1.pdf"])
  assert.equal(created.length, 1); assert.equal(created[0].supplierName, "Négoce Matériaux"); assert.equal(created[0].siret, "55210055400013"); assert.equal(created[0].expenseAccountId, null)
  assert.deepEqual({ imported: r.value.imported, unreadable: r.value.unreadable, failed: r.value.failed }, { imported: 1, unreadable: 1, failed: 1 })
  assert.match(importSummary(r.value), /1 facture reçue ajoutée « À valider »\. 1 illisible.*1 en échec/)
})

test("import : refus d'enregistrement remonté ; société non connectée = invitation à connecter", async () => {
  const r = await importReceivedInvoices({} as PrismaClient, CTX, {
    session: async () => SESSION, fetch: fakePlatform({ 1: await facturX("A-1") }), knownNames: async () => new Set(),
    store: async () => ({ ok: true, value: { fileId: "f", mime: "application/pdf", size: 1, sha256: "x", duplicate: false } }),
    create: async () => ({ ok: false, error: "Montants incohérents" }),
  })
  assert.ok(r.ok); assert.equal(r.value.failed, 1); assert.match(r.value.errors[0], /A-1 : Montants incohérents/)
  const db = { integrationConnection: { findFirst: async () => null } } as unknown as PrismaClient
  const off = await importReceivedInvoices(db, CTX, { env: { SUPERPDP_CLIENT_ID: "id", SUPERPDP_CLIENT_SECRET: "s", NEXTAUTH_URL: "https://www.planificatorpro.fr" } })
  assert.deepEqual(off, { ok: false, error: NOT_CONNECTED_MESSAGE })
  assert.equal(importSummary({ imported: 0, unreadable: 0, failed: 0, remaining: 0, errors: [] }), "Aucune nouvelle facture reçue.")
})

test("câblage : bouton réservé aux sociétés connectées, action sous garde comptable, aucun jeton journalisé", () => {
  const page = readFileSync("src/app/(dashboard)/comptabilite/fournisseurs/page.tsx", "utf8")
  assert.match(page, /superPdpConnected && <SuperPdpImportButton \/>/)
  const actions = readFileSync("src/lib/actions/accounting-c5.actions.ts", "utf8")
  assert.match(actions, /importSuperPdpInvoicesAction[\s\S]*?run\(async \(ctx\)/)
  const svc = readFileSync("src/lib/billing/einvoice/reception.service.ts", "utf8")
  assert.doesNotMatch(svc, /console\.[a-z]+\([^)]*(accessToken|session)/)
})
