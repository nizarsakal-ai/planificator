/**
 * Suppression d'un chantier refusée par la base : motif à afficher.
 *
 * Les pièces rattachées à un chantier (factures, photos de camion, bons, réserves…) sont conservées : leurs clés
 * étrangères vers `worksites` sont en ON DELETE RESTRICT, et la base refuse la suppression (Prisma P2003).
 * Avant ce module, tout refus était présenté comme « Ce chantier a des factures », même sans facture.
 * Le motif est déduit du nom de la contrainte que Prisma rapporte ; une contrainte inconnue (nouvelle table,
 * ligne enfant d'une suppression en cascade) reçoit un motif générique, jamais un motif faux.
 */

/** Contrainte ON DELETE RESTRICT vers `worksites` → ce que le chantier « a ». Tenue à jour par le test de garde. */
export const WORKSITE_RESTRICT_LABELS: Readonly<Record<string, string>> = {
  invoices_worksiteId_fkey: "des factures",
  pilot_subscriptions_worksiteId_billingCompanyId_fkey: "un abonnement Planificator Pilote",
  imported_invoices_worksiteId_fkey: "des factures importées",
  supplier_invoice_allocations_worksiteId_companyId_fkey: "des factures fournisseurs affectées",
  worksite_truck_photos_worksiteId_companyId_fkey: "des photos de camion",
  client_orders_worksiteId_companyId_fkey: "des commandes client",
  purchase_orders_worksiteId_companyId_fkey: "des bons de commande",
  delivery_notes_worksiteId_companyId_fkey: "des bons de livraison",
  reception_reports_worksiteId_companyId_fkey: "des procès-verbaux de réception",
  worksite_reserves_worksiteId_companyId_fkey: "des réserves",
  generated_documents_worksiteId_companyId_fkey: "des documents générés",
  equipment_bookings_worksiteId_companyId_fkey: "des réservations de matériel",
  equipment_rental_contracts_worksiteId_companyId_fkey: "des contrats de location de matériel",
  stock_movements_worksiteId_companyId_fkey: "des mouvements de stock",
  mileage_trips_worksiteId_companyId_fkey: "des trajets de véhicule",
  opportunities_worksiteId_companyId_fkey: "des opportunités commerciales",
  worksite_budgets_worksiteId_companyId_fkey: "un budget",
}

const GENERIC_LABEL = "des pièces conservées"

export function worksiteDeletionRefusedMessage(label: string): string {
  return `Ce chantier a ${label} : il ne peut pas être supprimé. Archivez-le plutôt.`
}

export const WORKSITE_HAS_INVOICES_MESSAGE = worksiteDeletionRefusedMessage(WORKSITE_RESTRICT_LABELS.invoices_worksiteId_fkey)

/**
 * Message de refus pour une erreur levée par `prisma.worksite.delete`, ou `null` si ce n'est pas une violation
 * de clé étrangère (l'appelant relance alors l'erreur).
 * Prisma (PostgreSQL) rapporte la contrainte dans `meta.field_name`, sous la forme « <contrainte> (index) ».
 */
export function worksiteDeletionRefusal(err: unknown): string | null {
  if (!err || typeof err !== "object") return null
  const { code, meta } = err as { code?: unknown; meta?: { field_name?: unknown; constraint?: unknown } }
  if (code !== "P2003") return null
  const named = [meta?.field_name, meta?.constraint]
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.replace(/\s*\(index\)\s*$/, "").trim())
  const label = named.map((n) => WORKSITE_RESTRICT_LABELS[n]).find((l): l is string => l !== undefined)
  return worksiteDeletionRefusedMessage(label ?? GENERIC_LABEL)
}
