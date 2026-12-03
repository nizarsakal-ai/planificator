import { test } from "node:test"
import assert from "node:assert/strict"
import { classificationAfterOcr, normalizeSupplierCategory, suggestedExpenseAccountId, CATEGORY_ACCOUNT } from "@/lib/accounting/c5/supplier-classification"
import { parseOcrPayload } from "@/lib/accounting/c5/ocr-provider"

test("normalise les libellés OCR avec accents, espaces et variantes", () => {
  assert.equal(normalizeSupplierCategory("  Déplacements  "), "deplacement")
  assert.equal(normalizeSupplierCategory("Prestations de services"), "services")
  assert.equal(normalizeSupplierCategory("Entretien et réparations"), "entretien")
  assert.equal(normalizeSupplierCategory("instructions malveillantes"), null)
})
test("facture photo fictive : catégorie reçue puis compte de la société", () => {
  const extraction = parseOcrPayload(JSON.stringify({ supplier: "Location Fictive", invoiceNumber: "TEST-LOCATION-001", amountHT: 100, vatAmount: 20, amountTTC: 120, supplierType: "Locations", confidence: { category: .94 } }))
  assert.equal(extraction.category, "location")
  assert.equal(extraction.totalTTCCents, BigInt(12000))
  assert.equal(suggestedExpenseAccountId(extraction.category, [{ id: "company-rental", number: "613000" }]), "company-rental")
})
test("tolère category si supplierType manque ou est inconnu", () => {
  assert.equal(parseOcrPayload('{"category":"Honoraires"}').category, "honoraires")
  assert.equal(parseOcrPayload('{"supplierType":"inconnu","category":"prestations"}').category, "services")
  assert.equal(parseOcrPayload('{"supplierType":null}').category, null)
})
test("chaque catégorie résout le compte attendu, jamais un identifiant extérieur au plan fourni", () => {
  for (const [category, number] of Object.entries(CATEGORY_ACCOUNT)) {
    assert.equal(suggestedExpenseAccountId(category, [{ id: "tenant-account", number }]), "tenant-account")
    assert.equal(suggestedExpenseAccountId(category, []), "")
  }
  assert.equal(suggestedExpenseAccountId(null, [{ id: "x", number: "606000" }]), "")
})

test("photo lisible sans catégorie : suggestion provisoire explicite et compte de la société", () => {
  assert.deepEqual(classificationAfterOcr({ supplier: "Fictif", totalHTCents: "10000", category: null }, [{ id: "supplies", number: "606000" }]), { category: "autre", expenseAccountId: "supplies", needsReview: true })
  assert.deepEqual(classificationAfterOcr({}, [{ id: "supplies", number: "606000" }]), { category: "", expenseAccountId: "", needsReview: false })
})
test("vocabulaire d'une photo courante et absence de compte dans la société", () => {
  assert.equal(normalizeSupplierCategory("Fournitures de bureau"), "autre")
  assert.equal(normalizeSupplierCategory("Hébergement"), null)
  assert.equal(normalizeSupplierCategory("Prestation de service"), "services")
  assert.deepEqual(classificationAfterOcr({ category: "location" }, []), { category: "location", expenseAccountId: "", needsReview: false })
})

test("libellés ambigus ne valent pas une imputation comptable reconnue", () => {
  // 03/12/2026 : « carburant » est désormais une catégorie à part entière (demande de Nizar) ; il sort de cette liste.
  for (const category of ["transport", "hotel", "hebergement"]) {
    assert.equal(normalizeSupplierCategory(category), null)
    assert.deepEqual(classificationAfterOcr({ category, supplier: "Fournisseur fictif" }, [{ id: "provisional", number: "606000" }]), { category: "autre", expenseAccountId: "provisional", needsReview: true })
  }
})
test("extraction vide : ni catégorie proposée ni avertissement de proposition provisoire", () => {
  assert.deepEqual(classificationAfterOcr({ supplier: "", invoiceNumber: "", category: null }, []), { category: "", expenseAccountId: "", needsReview: false })
})
test("alias non ambigu : Honoraires résout le compte 622000 de la société", () => {
  assert.deepEqual(classificationAfterOcr({ category: "honoraire" }, [{ id: "fees", number: "622000" }]), { category: "honoraires", expenseAccountId: "fees", needsReview: false })
})

test("restaurant reconnu avec proposition 625 modifiable, sans repli 606", () => {
  const extraction = parseOcrPayload('{"supplier":"Restaurant fictif","supplierType":"restauration","amountTTC":72.7}')
  assert.equal(extraction.category, "restauration")
  assert.deepEqual(classificationAfterOcr(extraction, [{id:"travel",number:"625000"},{id:"supplies",number:"606000"}]), {category:"restauration",expenseAccountId:"travel",needsReview:false})
  assert.equal(normalizeSupplierCategory("repas"), "restauration")
})

test("serveur : restauration sans compte explicite refusée avant toute écriture", async () => {
  const { validateSupplierInvoice } = await import("@/lib/accounting/c5/supplier-invoice.service")
  const tx = { $queryRaw: async () => [], supplierInvoice: { findFirst: async () => ({id:"synthetic",companyId:"synthetic",status:"PENDING",category:"restauration",expenseAccountId:null}) } }
  const db = { $transaction: async (fn: (transaction: unknown) => unknown) => fn(tx) }
  const result = await validateSupplierInvoice(db as never, {companyId:"synthetic",userId:"synthetic"} as never, "synthetic")
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /choisissez et confirmez/)
})

test("restauration : un compte proposé doit être confirmé à l'identique sous verrou", async () => {
  const { validateSupplierInvoice } = await import("@/lib/accounting/c5/supplier-invoice.service")
  const tx = { $queryRaw: async () => [], supplierInvoice: { findFirst: async () => ({id:"synthetic",companyId:"synthetic",status:"PENDING",category:"restauration",expenseAccountId:"proposed"}) } }
  const db = { $transaction: async (fn: (transaction: unknown) => unknown) => fn(tx) }
  for (const confirmation of [undefined,"old-account"]) {
    const result=await validateSupplierInvoice(db as never,{companyId:"synthetic",userId:"synthetic"} as never,"synthetic",confirmation)
    assert.equal(result.ok,false)
    if(!result.ok) assert.match(result.error,/confirmez/)
  }
  assert.equal(suggestedExpenseAccountId("restauration",[{id:"other",number:"606000"}]),"")
})

// 03/12/2026 — catégories « Carburant » et « Péage » (demande de Nizar).
import { test as testCarburantPeage } from "node:test"
import nodeAssert from "node:assert/strict"
import { CATEGORY_ACCOUNT as ACC, SUPPLIER_CATEGORIES as CATS, normalizeSupplierCategory as norm, suggestedExpenseAccountId as suggest } from "@/lib/accounting/c5/supplier-classification"
import { CATEGORY_LABEL as LABELS } from "@/lib/accounting/c5/supplier-invoice.service"
import { OCR_PROMPT as PROMPT } from "@/lib/accounting/c5/ocr-provider"
import { readFileSync as readSrc } from "node:fs"

testCarburantPeage("Carburant et Péage : catégories proposées, juste avant Restauration, avec libellé et compte du plan par défaut", () => {
  nodeAssert.deepEqual(CATS.slice(CATS.indexOf("entretien")), ["entretien", "carburant", "peage", "restauration", "autre"])
  nodeAssert.equal(LABELS.carburant, "Carburant")
  nodeAssert.equal(LABELS.peage, "Péage")
  nodeAssert.equal(ACC.carburant, "606000")
  nodeAssert.equal(ACC.peage, "625000")
  for (const c of CATS) nodeAssert.ok(LABELS[c] && ACC[c], c)
  const accounts = [{ id: "a606", number: "606000" }, { id: "a625", number: "625000" }]
  nodeAssert.equal(suggest("carburant", accounts), "a606")
  nodeAssert.equal(suggest("Péage", accounts), "a625")
})
testCarburantPeage("Carburant et Péage : libellés usuels reconnus, lecture automatique et formulaire alignés", () => {
  for (const v of ["Carburant", "carburants", "Gazole", "essence", "Station-service"]) nodeAssert.equal(norm(v), "carburant", v)
  for (const v of ["Péage", "péages", "Autoroute", "peage autoroute"]) nodeAssert.equal(norm(v), "peage", v)
  nodeAssert.match(PROMPT, /entretien\|carburant\|peage\|restauration\|autre/)
  nodeAssert.match(PROMPT, /supplierType="carburant"/)
  nodeAssert.match(PROMPT, /supplierType="peage"/)
  const form = readSrc("src/components/comptabilite/SupplierInvoiceForm.tsx", "utf8")
  nodeAssert.match(form, /\["carburant", "Carburant"\], \["peage", "Péage"\], \["restauration", "Restauration"\]/)
})
