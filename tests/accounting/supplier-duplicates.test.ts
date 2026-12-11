import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { euroInputToCentsOrNull, findValidatedDuplicates, isCancelledSupplierInvoice, isSameInvoice, type ValidatedCandidate } from "../../src/lib/accounting/c5/supplier-invoice.service"
import { listSupplierInvoices } from "../../src/lib/accounting/c5/supplier-invoice.service"

// Données synthétiques. Retour 18/11/2026 : même facture fournisseur importée deux fois (une validée, une rejetée).
const validated = (o: Partial<ValidatedCandidate> = {}): ValidatedCandidate =>
  ({ id: "v1", number: "36077", supplierName: "CALI GAME", siret: "98182357800019", supplier: { name: "CALI GAME", siret: "98182357800019" }, ...o })

describe("doublons de factures fournisseurs", () => {
  it("même numéro et même SIRET : doublon, quel que soit le nom saisi", () => {
    assert.equal(isSameInvoice({ number: " 36077 ", supplierName: "Cali Game SAS", siret: "98182357800019" }, validated()), true)
  })
  it("même numéro, SIRET différent : pas un doublon (deux fournisseurs distincts)", () => {
    assert.equal(isSameInvoice({ number: "36077", supplierName: "CALI GAME", siret: "11111111111111" }, validated()), false)
  })
  it("sans SIRET : même nom, casse ignorée", () => {
    assert.equal(isSameInvoice({ number: "36077", supplierName: "cali game", siret: null }, validated({ siret: null, supplier: { name: "CALI GAME", siret: null } })), true)
    assert.equal(isSameInvoice({ number: "36077", supplierName: "Autre", siret: null }, validated({ siret: null, supplier: null })), false)
  })
  it("numéro différent : jamais un doublon", () => {
    assert.equal(isSameInvoice({ number: "36078", supplierName: "CALI GAME", siret: "98182357800019" }, validated()), false)
  })
  it("requête : factures VALIDÉES de la société, numéros demandés, sonde elle-même exclue", async () => {
    let where: Record<string, unknown> = {}
    const db = { supplierInvoice: { findMany: async (a: { where?: Record<string, unknown> }) => { where = a.where ?? {}; return [validated()] } } }
    const hits = await findValidatedDuplicates(db as never, { companyId: "co" }, [{ number: "36077", supplierName: "CALI GAME", siret: null }, { number: "1", supplierName: "X", siret: null }], ["r1"])
    assert.deepEqual(hits, ["v1", null])
    assert.equal(where.companyId, "co"); assert.equal(where.status, "VALIDATED")
    assert.deepEqual(where.OR, [{ number: { in: ["36077", "1"] } }]); assert.deepEqual(where.id, { notIn: ["r1"] })
  })
  // Retour 04/12/2026 : même ticket de péage validé deux fois, l'OCR ayant lu deux libellés de fournisseur différents.
  const toll = (o: Partial<ValidatedCandidate> = {}): ValidatedCandidate =>
    ({ id: "v2", number: "12342687312 - 274", supplierName: "VINCI Autoroutes (Réseau Escota)", siret: null, totalTTCCents: BigInt(520), supplier: { name: "VINCI Autoroutes (Réseau Escota)", siret: null }, ...o })
  it("même numéro et même TTC : doublon même si le libellé du fournisseur diffère", () => {
    assert.equal(isSameInvoice({ number: "12342687312 - 274", supplierName: "VINCI Autoroutes", siret: null, totalTTCCents: BigInt(520) }, toll()), true)
    assert.equal(isSameInvoice({ number: "12342687312-274", supplierName: "Vinci", siret: "55211589100426", totalTTCCents: BigInt(520) }, toll()), true)
  })
  it("même numéro, libellé différent : pas un doublon si le TTC diffère, est inconnu, ou si deux SIRET connus diffèrent", () => {
    assert.equal(isSameInvoice({ number: "12342687312 - 274", supplierName: "VINCI Autoroutes", siret: null, totalTTCCents: BigInt(530) }, toll()), false)
    assert.equal(isSameInvoice({ number: "12342687312 - 274", supplierName: "VINCI Autoroutes", siret: null }, toll()), false)
    assert.equal(isSameInvoice({ number: "12342687312 - 274", supplierName: "Autre", siret: "11111111111111", totalTTCCents: BigInt(520) }, toll({ siret: "55211589100426" })), false)
  })
  it("même TTC mais numéro différent : jamais un doublon", () => {
    assert.equal(isSameInvoice({ number: "12342687312 - 275", supplierName: "VINCI Autoroutes", siret: null, totalTTCCents: BigInt(520) }, toll()), false)
  })
  it("requête : les montants TTC des sondes élargissent les candidats", async () => {
    let where: Record<string, unknown> = {}
    const db = { supplierInvoice: { findMany: async (a: { where?: Record<string, unknown> }) => { where = a.where ?? {}; return [toll()] } } }
    const hits = await findValidatedDuplicates(db as never, { companyId: "co" }, [{ number: "12342687312-274", supplierName: "VINCI Autoroutes", siret: null, totalTTCCents: BigInt(520) }])
    assert.deepEqual(hits, ["v2"])
    assert.deepEqual(where.OR, [{ number: { in: ["12342687312-274"] } }, { totalTTCCents: { in: [BigInt(520)] } }])
  })
  it("montant saisi : centimes, ou null si vide ou invalide", () => {
    assert.equal(euroInputToCentsOrNull("5,20"), BigInt(520)); assert.equal(euroInputToCentsOrNull(""), null); assert.equal(euroInputToCentsOrNull("abc"), null); assert.equal(euroInputToCentsOrNull(undefined), null)
  })
  it("aucun numéro : aucune requête", async () => {
    let calls = 0
    const db = { supplierInvoice: { findMany: async () => { calls++; return [] } } }
    assert.deepEqual(await findValidatedDuplicates(db as never, { companyId: "co" }, [{ number: " ", supplierName: "X", siret: null }]), [null]); assert.equal(calls, 0)
  })
})

describe("liste des factures fournisseurs : rejetées masquées par défaut", () => {
  const capture = async (status?: "ALL" | "REJECTED") => {
    let where: Record<string, unknown> = {}
    const db = { supplierInvoice: { count: async (a: { where: Record<string, unknown> }) => { where = a.where; return 0 }, findMany: async () => [] } }
    await listSupplierInvoices(db as never, { companyId: "co" }, { status })
    return where
  }
  it("sans filtre : factures rejetées exclues", async () => { assert.deepEqual((await capture()).status, { not: "REJECTED" }) })
  it("« Toutes » : aucune restriction de statut", async () => { assert.equal("status" in (await capture("ALL")), false) })
  it("filtre « Rejetées » : toujours accessibles", async () => { assert.equal((await capture("REJECTED")).status, "REJECTED") })
  it("tri : date de facture par défaut, derniers dépôts sur demande", async () => {
    const order = async (sort?: "DEPOSIT") => {
      let orderBy: unknown
      const db = { supplierInvoice: { count: async () => 0, findMany: async (a: { orderBy: unknown }) => { orderBy = a.orderBy; return [] } } }
      await listSupplierInvoices(db as never, { companyId: "co" }, { sort })
      return orderBy
    }
    assert.deepEqual(await order(), [{ date: "desc" }, { createdAt: "desc" }])
    assert.deepEqual(await order("DEPOSIT"), [{ createdAt: "desc" }, { id: "desc" }])
  })
  it("la page signale les doublons et propose « Toutes, rejetées et annulées comprises »", () => {
    const page = readFileSync("src/app/(dashboard)/comptabilite/fournisseurs/page.tsx", "utf8")
    assert.match(page, /findValidatedDuplicates\(prisma, ctx,/)
    assert.match(page, /<option value="ALL">Toutes, rejetées et annulées comprises<\/option>/)
    assert.match(page, /Doublon de la facture validée/)
  })
})

describe("facture annulée après validation", () => {
  it("REJECTED avec date de validation = annulée ; rejet avant validation ou autre statut = non", () => {
    const at = new Date("2026-12-04T10:00:00Z")
    assert.equal(isCancelledSupplierInvoice({ status: "REJECTED", validatedAt: at }), true)
    assert.equal(isCancelledSupplierInvoice({ status: "REJECTED", validatedAt: null }), false)
    assert.equal(isCancelledSupplierInvoice({ status: "VALIDATED", validatedAt: at }), false)
    assert.equal(isCancelledSupplierInvoice({ status: "PENDING", validatedAt: null }), false)
  })
})
