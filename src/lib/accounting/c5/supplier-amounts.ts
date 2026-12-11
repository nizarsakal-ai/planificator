// Montants d'une facture fournisseur : la pièce est enregistrée TELLE QU'IMPRIMÉE, même quand HT + TVA diffère du TTC de
// quelques centimes (arrondis par taux sur les tickets de caisse). Le TTC imprimé est le montant payé : c'est lui que le
// rapprochement bancaire recherche, il n'est donc jamais recalculé.

/** Écart d'arrondi toléré entre HT + TVA et TTC (même borne que la lecture OCR : ±2 c). */
export const SUPPLIER_ROUNDING_TOLERANCE_CENTS = BigInt(2)

/** Montants positifs, TVA ≤ TTC, et HT + TVA = TTC à l'écart d'arrondi près. */
export function supplierAmountsCoherent(totalHTCents: bigint, vatCents: bigint, totalTTCCents: bigint): boolean {
  if (totalHTCents < BigInt(0) || vatCents < BigInt(0) || totalTTCCents <= BigInt(0) || vatCents > totalTTCCents) return false
  const gap = totalHTCents + vatCents - totalTTCCents
  return gap <= SUPPLIER_ROUNDING_TOLERANCE_CENTS && -gap <= SUPPLIER_ROUNDING_TOLERANCE_CENTS
}

/**
 * Charge comptabilisée = TTC − TVA : la dette fournisseur (TTC) et la TVA déductible restent celles de la pièce, l'écart
 * d'arrondi éventuel est absorbé par la charge, ce qui garde l'écriture équilibrée. Sans écart, c'est exactement le HT.
 */
export function supplierExpenseCents(vatCents: bigint, totalTTCCents: bigint): bigint { return totalTTCCents - vatCents }
