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

// Lot PA8 — motifs du statut « en litige » : ceux du refus, plus les écarts qui se règlent sans nouvelle facture.
// « Autre » (qui exige une note libre) n'est pas proposé : seul le motif normalisé est transmis.
export const DISPUTE_REASONS = [
  ...REFUSAL_REASONS,
  { code: "COORD_BANC_ERR", label: "Coordonnées bancaires erronées" },
  { code: "SIRET_ERR", label: "SIRET erroné ou absent" },
  { code: "CODE_ROUTAGE_ERR", label: "Code de routage absent ou erroné" },
  { code: "REF_ERR", label: "Référence incorrecte" },
  { code: "PU_ERR", label: "Prix unitaire incorrect" },
  { code: "REM_ERR", label: "Remise erronée ou absente" },
  { code: "QTE_ERR", label: "Quantité facturée incorrecte" },
  { code: "ART_ERR", label: "Article facturé incorrect" },
  { code: "MODPAI_ERR", label: "Modalités de paiement incorrectes (échéance…)" },
  { code: "QUALITE_ERR", label: "Article livré défectueux" },
  { code: "LIVR_INCOMP", label: "Livraison incomplète ou non conforme" },
] as const

export type DisputeCode = (typeof DISPUTE_REASONS)[number]["code"]
export const isDisputeCode = (v: unknown): v is DisputeCode => typeof v === "string" && DISPUTE_REASONS.some((r) => r.code === v)
