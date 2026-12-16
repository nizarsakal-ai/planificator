// Lot PA6 — motifs de refus (sans dépendance serveur : utilisé aussi par l'écran).
/** Motifs de refus admis pour le statut « refusée » (norme AFNOR XP Z12-012). */
export const REFUSAL_REASONS = [
  { code: "TX_TVA_ERR", label: "Taux de TVA erroné" },
  { code: "MONTANTTOTAL_ERR", label: "Montant total erroné" },
  { code: "CALCUL_ERR", label: "Erreur de calcul de la facture" },
  { code: "NON_CONFORME", label: "Mention légale manquante" },
  { code: "DOUBLON", label: "Facture en doublon (déjà reçue)" },
  { code: "DEST_ERR", label: "Erreur de destinataire (autre société)" },
  { code: "TRANSAC_INC", label: "Transaction inconnue (ni livraison ni prestation)" },
  { code: "EMMET_INC", label: "Émetteur inconnu" },
  { code: "CONTRAT_TERM", label: "Contrat terminé" },
  { code: "DOUBLE_FACT", label: "Prestation ou livraison déjà facturée" },
  { code: "CMD_ERR", label: "N° de commande incorrect ou manquant" },
  { code: "ADR_ERR", label: "Adresse de facturation électronique erronée" },
  { code: "REF_CT_ABSENT", label: "Référence contractuelle manquante" },
] as const

export type RefusalCode = (typeof REFUSAL_REASONS)[number]["code"]
export const isRefusalCode = (v: unknown): v is RefusalCode => typeof v === "string" && REFUSAL_REASONS.some((r) => r.code === v)
