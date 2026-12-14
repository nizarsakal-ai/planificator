// 13/12/2026 — facture pro forma : simple présentation d'un devis existant (mêmes lignes, mêmes montants, même client).
// Aucune donnée enregistrée, aucun numéro de facture consommé, aucune écriture comptable : la vraie facture se crée
// ensuite par le parcours habituel. Fonctions pures (testables sans base).
import { QUOTE_ACCEPTANCE_MENTION, type DocumentPdfData } from "./document-data"

export const PROFORMA_TITLE = "FACTURE PRO FORMA"
export const PROFORMA_MENTION = "Facture pro forma : document sans valeur comptable, qui ne constitue pas une facture et n'appelle aucun règlement à ce titre."

export const PROFORMA_HT_MENTION = "Montants exprimés hors taxes ; la TVA applicable s'ajoute au taux en vigueur."

/** Numéro de la pro forma : celui du devis, préfixe remplacé par « PF » (D-2026-0042 → PF-2026-0042). */
export function proformaNumber(quoteNumber: string): string {
  const n = quoteNumber.trim()
  const m = /^[A-Za-zÀ-ÿ]+[-_ ]?(?=\d)/.exec(n)
  return m ? `PF-${n.slice(m[0].length)}` : `PF-${n}`
}

const QUOTE_VALIDITY_PREFIX = "Validité de l'offre"

/** Transforme les données PDF d'un devis en facture pro forma. L'objet d'entrée n'est pas modifié. */
export function toProformaPdfData(quote: DocumentPdfData, opts: { htOnly?: boolean } = {}): DocumentPdfData {
  // L'encadré « Bon pour accord » appartient au devis : il n'apparaît pas sur la pro forma.
  const { signature: _signature, signatureKind: _signatureKind, ...rest } = quote
  void _signature
  void _signatureKind
  return {
    ...rest,
    title: PROFORMA_TITLE,
    hideEmptyDiscountColumn: true,
    number: proformaNumber(quote.number),
    meta: [...quote.meta.filter((m) => m.label !== "Valable jusqu'au"), { label: "Devis", value: quote.number }],
    // La consigne « retourner ce devis signé » et la durée de validité de l'offre ne concernent que le devis
    // (la ligne « Valable jusqu'au » est déjà retirée de l'en-tête).
    mentions: [PROFORMA_MENTION, ...(opts.htOnly ? [PROFORMA_HT_MENTION] : []), ...quote.mentions.filter((m) => m !== QUOTE_ACCEPTANCE_MENTION && !m.startsWith(QUOTE_VALIDITY_PREFIX))],
    ...(opts.htOnly ? { totalsHtOnly: true } : {}),
  }
}
