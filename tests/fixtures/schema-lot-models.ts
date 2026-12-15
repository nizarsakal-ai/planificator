/**
 * Contrôles statiques du schéma Prisma bornés aux modèles POSSÉDÉS par un lot (tests uniquement, aucun code produit).
 *
 * Avant : chaque test de lot lisait le schéma du marqueur de son lot jusqu'à la fin du fichier et y refusait toute
 * `onDelete: Cascade`. Les modèles ajoutés ensuite par d'autres évolutions (lignes de commande client et de bon de
 * livraison, en cascade conformément à la migration 20261121100000_billing_documents) tombaient donc dans la lecture.
 *
 * Désormais : liste FERMÉE et explicite « modèle Prisma → table » par lot. Aucune coupure sur un commentaire ou un
 * marqueur : chaque modèle est retrouvé par sa déclaration `model X { … }`. Le contrôle échoue si un modèle attendu est
 * absent, déclaré plusieurs fois, associé à une autre table, ou si une table du lot est déclarée par un modèle hors
 * liste. La liste est en outre comparée aux tables réellement créées par la migration du lot (lotTablesCreatedBy).
 *
 * Ce fichier ne dit rien de la politique des modèles HORS lot : leurs cascades ne sont ni contrôlées ni validées ici.
 */
import assert from "node:assert/strict"

/** Modèle Prisma → nom de table (`@@map`). */
export type LotModels = Readonly<Record<string, string>>

/** Lot B (matériel et location) : migration 20261110130000_v2_lot_b_equipment_rental. */
export const LOT_B_MODELS: LotModels = {
  Equipment: "equipment",
  EquipmentBooking: "equipment_bookings",
  EquipmentRentalContract: "equipment_rental_contracts",
  EquipmentMaintenance: "equipment_maintenances",
}

export const LOT_C_MODELS: LotModels = {
  WorksiteBudget: "worksite_budgets",
  WorksiteBudgetRevision: "worksite_budget_revisions",
  WorksiteBudgetLine: "worksite_budget_lines",
  SupplierInvoiceAllocation: "supplier_invoice_allocations",
}

export const LOT_D_MODELS: LotModels = {
  WorksiteReserve: "worksite_reserves",
  WorksiteReserveFile: "worksite_reserve_files",
  ReceptionReport: "reception_reports",
  ReceptionReportReserve: "reception_report_reserves",
}

/** Lot E (opportunités et automatisations) : migration 20261115120000_v2_lot_e_crm_automations. */
export const LOT_E_MODELS: LotModels = {
  Opportunity: "opportunities",
  OpportunityEvent: "opportunity_events",
  AutomationRule: "automation_rules",
  AutomationRun: "automation_runs",
}

/** Lot H (pré-paie) : migration 20261119140000_v2_lot_h_payroll_prep. */
export const LOT_H_MODELS: LotModels = {
  PayrollPeriod: "payroll_periods",
  PayrollManualVariable: "payroll_manual_variables",
}

/** Lot I (marketing et boutique) : migration 20261119150000_v2_lot_i_marketing_shop. */
export const LOT_I_MODELS: LotModels = {
  MarketingSource: "marketing_sources",
  MarketingCampaign: "marketing_campaigns",
  MarketingConsent: "marketing_consents",
  ShopPromotion: "shop_promotions",
  ShopOrder: "shop_orders",
  ShopOrderLine: "shop_order_lines",
  MarketingConversion: "marketing_conversions",
}

const MODEL_OPEN = /^model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*$/
const MODEL_CLOSE = /^\}\s*$/
const CASCADE = /onDelete\s*:\s*Cascade/

/**
 * Corps de chaque déclaration `model X { … }` du schéma. Un nom déclaré deux fois donne deux corps (le doublon est
 * refusé par l'appelant). Une ligne commençant par `model` mais illisible fait échouer la lecture : rien n'est ignoré.
 */
export function modelDeclarations(schema: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let name: string | null = null
  let body: string[] = []
  for (const raw of schema.split("\n")) {
    const line = raw.replace(/\r$/, "")
    const open = MODEL_OPEN.exec(line)
    if (open) {
      assert.equal(name, null, `schéma : modèle ${String(name)} non fermé avant ${String(open[1])}`)
      name = open[1] ?? ""
      body = []
      continue
    }
    assert.ok(!/^model\b/.test(line), `schéma : déclaration de modèle illisible : ${line}`)
    if (name === null) continue
    if (MODEL_CLOSE.test(line)) {
      out.set(name, [...(out.get(name) ?? []), body.join("\n")])
      name = null
      continue
    }
    body.push(line)
  }
  assert.equal(name, null, `schéma : modèle ${String(name)} non fermé en fin de fichier`)
  return out
}

const mappedTables = (body: string): string[] => [...body.matchAll(/^\s*@@map\("([^"]+)"\)\s*$/gm)].map((m) => m[1] ?? "")

/**
 * Corps des modèles du lot, dans l'ordre de la liste. Échoue si un modèle est absent ou dupliqué, s'il n'est pas associé
 * à exactement la table attendue, ou si une table du lot est déclarée par un modèle qui n'est pas dans la liste.
 */
export function lotModelBodies(schema: string, lot: LotModels): Map<string, string> {
  const expected = Object.entries(lot)
  assert.ok(expected.length > 0, "liste de modèles du lot vide")
  const declarations = modelDeclarations(schema)
  const out = new Map<string, string>()
  for (const [model, table] of expected) {
    const found = declarations.get(model) ?? []
    assert.equal(found.length, 1, `modèle ${model} : ${found.length} déclaration(s) dans le schéma, exactement 1 attendue`)
    const body = found[0] ?? ""
    assert.deepEqual(mappedTables(body), [table], `modèle ${model} : table attendue « ${table} »`)
    out.set(model, body)
  }
  const tables = new Set(Object.values(lot))
  assert.equal(tables.size, expected.length, "liste du lot : une table par modèle")
  for (const [model, bodies] of declarations) {
    for (const body of bodies) {
      for (const table of mappedTables(body)) {
        if (tables.has(table)) assert.equal(lot[model], table, `table « ${table} » du lot déclarée par le modèle ${model}, absent de la liste`)
      }
    }
  }
  return out
}

/** Aucune relation en cascade de suppression dans AUCUN modèle du lot (corps complet, commentaires compris). */
export function assertNoCascadeInLot(schema: string, lot: LotModels): void {
  for (const [model, body] of lotModelBodies(schema, lot)) assert.doesNotMatch(body, CASCADE, `modèle ${model} : cascade de suppression interdite dans ce lot`)
}

/** Tables créées par la migration du lot, triées : à comparer à la liste fermée. */
export function lotTablesCreatedBy(sql: string): string[] {
  const statements = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "")
  const declarations = [...statements.matchAll(/\bCREATE\s+(?:(?:UNLOGGED|TEMP(?:ORARY)?)\s+)?TABLE\b/gi)]
  return declarations.map(({ index }) => {
    const table = /^CREATE\s+TABLE\s+"([a-z_][a-z0-9_]*)"\s*\(/i.exec(statements.slice(index))
    assert.ok(table, "CREATE TABLE non reconnu dans la migration du lot")
    return table[1]!
  }).sort()
}

/** Liste fermée = tables créées par la migration du lot = tables attendues par le test, sans manque ni surplus. */
export function assertLotMatchesMigration(lot: LotModels, sql: string, newTables: readonly string[]): void {
  const listed = Object.values(lot).sort()
  assert.deepEqual(listed, [...newTables].sort(), "liste du lot alignée sur les tables attendues par le test")
  assert.deepEqual(listed, lotTablesCreatedBy(sql), "liste du lot alignée sur les tables créées par la migration")
}

// ── Contre-exemples : variantes du schéma construites en mémoire (le fichier du dépôt n'est jamais modifié) ──────────

function replaceModelLine(schema: string, model: string, replace: (line: string) => string[]): string {
  const lines = schema.split("\n")
  const at = lines.findIndex((l) => MODEL_OPEN.exec(l)?.[1] === model)
  assert.ok(at >= 0, `contre-exemple : modèle ${model} introuvable`)
  return [...lines.slice(0, at), ...replace(lines[at] ?? ""), ...lines.slice(at + 1)].join("\n")
}

function modelSpan(schema: string, model: string): { lines: string[]; start: number; end: number } {
  const lines = schema.split("\n")
  const start = lines.findIndex((l) => MODEL_OPEN.exec(l)?.[1] === model)
  assert.ok(start >= 0, `contre-exemple : modèle ${model} introuvable`)
  const end = lines.findIndex((l, i) => i > start && MODEL_CLOSE.test(l))
  assert.ok(end > start, `contre-exemple : modèle ${model} non fermé`)
  return { lines, start, end }
}

/** Schéma où le modèle reçoit une relation en cascade (première ligne de son corps). */
export function withCascadeIn(schema: string, model: string): string {
  return replaceModelLine(schema, model, (line) => [line, "  contreExemple Company @relation(fields: [contreExempleId], references: [id], onDelete: Cascade)"])
}

/** Schéma privé de la déclaration du modèle. */
export function withoutModel(schema: string, model: string): string {
  const { lines, start, end } = modelSpan(schema, model)
  return [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n")
}

/** Schéma où la déclaration du modèle figure deux fois. */
export function withDuplicatedModel(schema: string, model: string): string {
  const { lines, start, end } = modelSpan(schema, model)
  return [...lines, ...lines.slice(start, end + 1)].join("\n")
}

const refuses = (fn: () => void, needle: string, label: string): void => {
  assert.throws(fn, (e: unknown) => e instanceof assert.AssertionError && e.message.includes(needle), label)
}

/**
 * Démontre, sur le schéma réel, que le contrôle du lot :
 *  - passe sur le schéma tel quel ;
 *  - refuse une cascade ajoutée à CHACUN des modèles du lot, en nommant le modèle ;
 *  - refuse l'absence et le doublon de CHACUN des modèles du lot ;
 *  - ignore une cascade située dans un modèle hors lot (`outsideModel`, qui ne doit pas appartenir à la liste).
 */
export function assertLotGuardDetects(schema: string, lot: LotModels, outsideModel: string): void {
  assert.equal(lot[outsideModel], undefined, `${outsideModel} doit être hors de la liste du lot`)
  assertNoCascadeInLot(schema, lot)
  for (const model of Object.keys(lot)) {
    const cascade = withCascadeIn(schema, model)
    assert.notEqual(cascade, schema, `${model} : variante avec cascade distincte du schéma`)
    refuses(() => assertNoCascadeInLot(cascade, lot), `modèle ${model} : cascade de suppression interdite`, `${model} : cascade détectée`)
    const absent = withoutModel(schema, model)
    assert.notEqual(absent, schema, `${model} : variante sans le modèle distincte du schéma`)
    refuses(() => assertNoCascadeInLot(absent, lot), `modèle ${model} : 0 déclaration(s)`, `${model} : absence refusée`)
    refuses(() => assertNoCascadeInLot(withDuplicatedModel(schema, model), lot), `modèle ${model} : 2 déclaration(s)`, `${model} : doublon refusé`)
  }
  const outside = withCascadeIn(schema, outsideModel)
  assert.match(modelDeclarations(outside).get(outsideModel)?.[0] ?? "", CASCADE, `${outsideModel} : la variante porte bien une cascade`)
  assertNoCascadeInLot(outside, lot)
}
