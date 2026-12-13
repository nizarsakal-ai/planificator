# Plan de test : fonctions RH répliquées dans Planificator (lots 1 à 6)

Version : branche `claude/heures-rh-recette` (à partir de `cdfd359`) · Date : 08/12/2026 · Environnement : local, base
PostgreSQL jetable, jeu d'essai synthétique, tous les drapeaux `HR_*` allumés.

Règle suivie : on teste Planificator, jamais l'application d'origine.

Colonne « auto » : `u` = test unitaire ou de câblage (`npm run test:hr-hours`), `pg` = test sur base réelle jetable
(`npm run test:hr-*:pg`), `écran` = parcouru à la main dans le navigateur, `—` = non testé. Aucun test Playwright : le
dépôt n'en a pas et je n'ai pas ajouté cette dépendance ; les parcours ci-dessous marqués « écran » ont été faits à la
main le 08/12/2026.

| cas | parcours | type | étapes | attendu | auto | résultat |
| --- | --- | --- | --- | --- | --- | --- |
| F01-H1 | créer son espace | nominal | inscription d'une société | — | — | hors chantier : inscription existante de Planificator, ni essai ni forfait |
| F02-H1 | ajouter des salariés | nominal | Import → modèle → fichier → aperçu → confirmer | salariés créés, compte rendu ligne par ligne | pg + écran (lot 5) | réussi |
| F02-E1 | | fichier mal formé | fichier illisible, colonnes absentes | refus avec message, rien de créé | u + pg | réussi |
| F02-E2 | | doublon | même e-mail deux fois, salarié déjà présent | ligne ignorée, les autres passent | pg + écran | réussi |
| F02-E3 | | plafond du forfait | — | — | — | hors chantier (pas de forfait) |
| F03-H1 | planifier une semaine | nominal | contrat → créneau → publier | créneau publié, total sur la durée du contrat | pg + écran | réussi |
| F03-H2 | | le salarié voit son horaire | salarié → Mon planning | créneau publié affiché | pg + u + écran | **échec puis corrigé (BUG-001)** |
| F03-E1 | | salarié en congé | créneau sur un jour d'absence approuvée | refus « absence validée ce jour-là » | pg + écran | réussi |
| F03-E2 | | chevauchement, deux onglets | deux créations simultanées | une seule passe | pg | réussi |
| F03-E3 | | dépassement d'heures | total au-delà du contrat | total signalé, pas de blocage (voulu) | u | réussi |
| F03-E4 | | créneau à remplacer | marquer, suggestions, confier | créneau confié, contrôles refaits | pg + écran (lot 5) | réussi |
| F03-E5 | | nuit et changement d'heure | 22 h – 6 h, dernier dimanche d'octobre et de mars | durée exacte, jour local | u | réussi |
| F03-N1 | | autre société | créer ou supprimer chez un autre | refus | pg | réussi |
| F03-N2 | | salarié non administrateur | ouvrir /planning-horaire | « réservé aux administrateurs » | u + écran | réussi |
| F04-H1 | pointer | nominal | arrivée puis départ au téléphone | deux badgeages, temps du jour | pg + écran (lot 3) | réussi |
| F04-H2 | | tablette partagée | code du salarié sur la tablette | badgeage source « Tablette » | pg + écran (lot 3) | réussi |
| F04-H3 | | relevé de pointeuse | fichier → aperçu → enregistrer | badgeages source « Pointeuse » | pg + écran (lot 6) | réussi |
| F04-E1 | | localisation refusée | refuser la position | message clair, rien d'enregistré | écran | réussi |
| F04-E2 | | oubli de départ | arrivée sans départ | « départ manquant », validation bloquée | pg + écran | réussi |
| F04-E3 | | pas de créneau prévu | badger sans créneau | « hors planning », validable | pg + écran | réussi |
| F04-E4 | | double clic, rejeu | deux envois rapprochés, fichier réimporté | un seul badgeage | pg | réussi |
| F04-E5 | | hors zone | — | — | — | non construit : la position est enregistrée, aucune zone n'est contrôlée |
| F04-E6 | | hors connexion | — | — | — | non construit |
| F05-H1 | demander et valider un congé | nominal | salarié : demande → responsable : approuver | demande approuvée, solde mis à jour | pg + écran | réussi |
| F05-E1 | | solde insuffisant | 2 jours demandés, 0 acquis | accepté, solde signalé (voulu, voir journal du lot 2) | pg + écran | réussi |
| F05-E2 | | chevauchement | deux demandes sur les mêmes jours | refus | tests existants des absences | réussi |
| F05-E3 | | congé anticipé la première année | réglage de la règle | suit la règle de la société | u + pg | réussi |
| F06-H1 | valider les présences | nominal | Présences → contrôler → Valider | journée validée, badgeages figés | pg + écran | réussi |
| F06-E1 | | retard, départ anticipé | arrivée 18 h 10 pour 18 h, départ 21 h 30 pour 22 h | retard 0 h 10, départ anticipé 0 h 30 | u + pg + écran | réussi |
| F06-E2 | | pointage manquant | ajout d'un badgeage oublié avec motif | ajout tracé au nom du responsable | pg + écran (lot 3) | réussi |
| F06-N1 | | journée validée | import ou annulation après validation | refus | pg | réussi |
| F07-H1 | clôturer le mois | nominal | Pré-paie → ouvrir la période → export | heures, congés et nuit repris ; export | pg + écran | réussi (ouverture et variables ; export vérifié au lot 4) |
| F07-E1 | | présences incomplètes | pointage sans départ dans le mois | contrôle bloquant, clôture refusée | pg + écran | réussi |
| F07-E2 | | période verrouillée | modifier après clôture | refus | pg (lot 4) | réussi |
| F07-E3 | | réglages d'export incomplets | codes ou matricules absents | avertissement, lignes non exportées | pg + écran | réussi |
| F08-H1 | faire signer un document | — | — | — | — | hors chantier : coffre des documents RH existant, signature non construite |
| F09-H1 | demander un acompte | nominal | salarié : demande → responsable : décision → pré-paie | acompte repris dans la période | pg + écran (lot 4) | réussi |
| F09-H2 | note de frais | nominal | module existant de Planificator | — | tests existants | non retesté ici |
| MSG-H1 | messagerie (lot 6) | nominal | écrire à un collègue, réponse | message reçu sans recharger | pg + écran | réussi |
| MSG-H2 | | groupe | administrateur crée un groupe | groupe visible par ses membres | pg + écran | réussi |
| MSG-N1 | | salarié | créer un groupe, lire une conversation d'autrui | pas de formulaire ; page introuvable | u + pg + écran | réussi |
| MSG-E1 | | balises, texte long, débit | `<b>`, 2000 caractères, 21 messages en une minute | texte brut ; refus au-delà | u + pg + écran | réussi |
| TR-1 | transversal | autre société | toute lecture ou écriture d'une autre société | invisible, refusée | pg (tous les lots) | réussi |
| TR-2 | | drapeau éteint | page, action, export, tâche planifiée | 404 ou refus | u (tous les lots) | réussi |
| TR-3 | | largeur téléphone | 375 px sur chaque écran | pas de débordement | écran (par lot) | réussi |
| TR-4 | | clavier seul, lecteur d'écran | — | — | — | non testé |
| TR-5 | | session expirée, retour arrière | page rouverte depuis l'historique | formulaires désactivés, bandeau | mécanisme existant, vu à l'écran | non testé en détail |
| TR-6 | | réseau lent | — | — | — | non testé |

## Bilan

- Cas : 48. Réussis : 38. Échec corrigé : 1. Hors chantier ou non construits : 5. Non testés : 4.
- Automatisés : 185 tests unitaires et de câblage, 103 tests sur base réelle (10 + 10 + 23 + 14 + 20 + 26).
- Anomalies : voir `bugs.md`.
