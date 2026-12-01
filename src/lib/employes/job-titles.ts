/**
 * Postes proposés dans les formulaires employé (création et modification).
 *
 * Ce sont des SUGGESTIONS de saisie (datalist) : le champ reste libre, aucune valeur n'est imposée
 * ni validée contre cette liste. Source unique pour les deux formulaires, afin qu'ils ne divergent pas.
 * La fonction d'affichage (chef, conducteur de travaux, technicien, autre) reste déduite du texte
 * par `classifyEmployeeFunction` ; l'ordre ci-dessous est celui présenté à l'utilisateur.
 */
export const JOB_TITLE_SUGGESTIONS: readonly string[] = [
  // Encadrement de chantier
  "Chef d'équipe",
  "Chef(fe) de chantier",
  "Conducteur de travaux",
  // Terrain
  "Technicien monteur",
  "Chauffeur-monteur",
  "Cariste",
  "Nacelliste",
  "Conducteur d'engins",
  "Électricien",
  "Plombier chauffagiste",
  "Peintre",
  "Plaquiste",
  "Gros œuvre",
  "Soudeur",
  "Employé polyvalent",
  // Bureau
  "Responsable RH",
  "Assistant responsable",
  "Assistant(e) de direction",
  "Secrétaire",
] as const
