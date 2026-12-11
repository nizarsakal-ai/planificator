// Référentiel partagé navigateur/serveur : suggestions modifiables, jamais une validation comptable.
export const SUPPLIER_CATEGORIES = ["marchandises", "services", "location", "deplacement", "honoraires", "entretien", "carburant", "peage", "restauration", "autre"] as const
export type SupplierCategory = typeof SUPPLIER_CATEGORIES[number]
export const CATEGORY_ACCOUNT: Record<string, string> = { marchandises: "607000", services: "604000", location: "613000", deplacement: "625000", honoraires: "622000", entretien: "615000", carburant: "606000", peage: "625000", restauration: "625000", autre: "606000" }

/** Tolère les libellés français usuels ; aucune catégorie devinée à partir d'un texte inconnu. */
export function normalizeSupplierCategory(value: unknown): SupplierCategory | null {
  if (typeof value !== "string") return null
  const key = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ")
  const aliases: Record<string, SupplierCategory> = {
    fournitures: "autre", "fournitures de bureau": "autre", consommables: "autre", "frais generaux": "autre",
    restaurant: "restauration", repas: "restauration",
    carburants: "carburant", essence: "carburant", gazole: "carburant", gasoil: "carburant", diesel: "carburant", "station service": "carburant", "station-service": "carburant",
    peages: "peage", autoroute: "peage", "peage autoroute": "peage", "peages autoroute": "peage",
    "prestation de service": "services", "prestations de service": "services", "prestation de services": "services",
    marchandise: "marchandises", achats: "marchandises", service: "services", prestations: "services", "prestations de services": "services",
    locations: "location", deplacements: "deplacement", "frais de deplacement": "deplacement",
    honoraire: "honoraires", "entretien et reparations": "entretien", reparation: "entretien", reparations: "entretien", autres: "autre",
  }
  return (SUPPLIER_CATEGORIES as readonly string[]).includes(key) ? key as SupplierCategory : aliases[key] ?? null
}

/** Ne retourne qu'un compte proposé par le serveur pour cette société (actif, classe 6). */
export function suggestedExpenseAccountId(category: unknown, accounts: readonly { id: string; number: string }[]): string {
  const normalized = normalizeSupplierCategory(category)
  return normalized ? accounts.find((a) => a.number === CATEGORY_ACCOUNT[normalized])?.id ?? "" : ""
}

/** Une extraction lisible doit laisser une proposition éditable, jamais masquer une incertitude. */
export function classificationAfterOcr(extraction: { category?: unknown; supplier?: unknown; invoiceNumber?: unknown; totalHTCents?: unknown }, accounts: readonly { id: string; number: string }[]) {
  const recognized = normalizeSupplierCategory(extraction.category)
  const hasContent = [extraction.supplier, extraction.invoiceNumber, extraction.totalHTCents].some((v) => typeof v === "string" && v.trim() !== "")
  const category = recognized ?? (hasContent ? "autre" : null)
  return { category: category ?? "", expenseAccountId: suggestedExpenseAccountId(category, accounts), needsReview: !recognized && category === "autre" }
}

/** Mention affichée sous la pièce jointe : ce que l'extraction a ajusté ou déduit, pour guider la revue avant validation. */
export function describeOcrAdjustments(ocrRaw: unknown): string {
  const raw = ocrRaw && typeof ocrRaw === "object" ? ocrRaw as { amountsAdjusted?: unknown; estimated?: unknown } : {}
  const estimated = Array.isArray(raw.estimated) ? raw.estimated.filter((f): f is string => typeof f === "string") : []
  const notes: string[] = []
  if (estimated.includes("amounts")) notes.push(estimated.includes("vatRate") ? "HT et TVA estimés depuis le TTC au taux de 10 % (restauration)" : "HT et TVA calculés depuis le TTC au taux imprimé")
  else if (raw.amountsAdjusted === true) notes.push("montants ajustés (HT + TVA ≠ TTC lu)")
  if (estimated.includes("siret")) notes.push("SIRET trouvé dans l’annuaire des entreprises, absent de la pièce")
  return notes.length ? ` — ${notes.join(" ; ")}` : ""
}
