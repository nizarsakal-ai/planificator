# Anomalies relevées pendant la recette (08/12/2026)

### BUG-001 : le salarié ne voit nulle part ses créneaux publiés

- Gravité : S2
- Parcours / cas : F03 / F03-H2
- Écran : Mon planning (`/planning/moi`)
- Version : `cdfd359` · Navigateur : volet intégré, 458 px

Étapes
1. En administrateur : enregistrer un contrat pour un salarié, ajouter un créneau (mardi 8 décembre, 18 h – 22 h), publier la semaine.
2. Se connecter avec le compte du salarié.
3. Ouvrir « Mon planning ».

Attendu : le créneau publié apparaît.
Constaté : « 0 affectation à venir » ; la page ne montrait que les affectations de chantier. Aucun autre écran du salarié ne montrait le créneau : publier une semaine n'avait aucun effet visible pour lui.
Preuve : test `le salarié voit ses créneaux publiés à venir, jamais un brouillon ni ceux d'un autre` (`tests/hr-hours/pg/hr-hours.pg.test.ts`), écrit avant la correction.
Cause : le lot 1 n'avait construit que les écrans du responsable.
État : corrigé dans cette branche — section « Mes horaires » dans « Mon planning » (créneaux publiés, non terminés, 28 jours), derrière `HR_HOURS_ENABLED`.

## À vérifier (non reproduit ou non tranché)

- Pré-paie : le contrôle « Pointage incomplet » est apparu deux fois pour le même salarié et le même jour. Le jeu d'essai
  contenait peut-être deux badgeages incomplets ce jour-là ; à regarder avec un cas construit exprès.
- Pointage : après une arrivée et un départ daté dans le futur (artifice de test), l'écran du salarié affichait
  « en cours » et proposait « Pointer mon départ ». Un vrai badgeage ne peut pas être dans le futur ; non retenu comme
  anomalie.
- Pré-paie : l'onglet du navigateur affiche « Planificator » sans le nom de la page (module antérieur à ce chantier).
- Le salarié n'était pas prévenu quand sa semaine était publiée : fait au lot 7 (message dans la cloche, lien vers
  « Mon planning »).
- Lot 8 : la pré-paie compte encore une demi-journée d'absence comme une journée entière (les soldes de congés, eux,
  comptent 0,5 jour). Écart connu, à traiter avec le format de paie du cabinet.
