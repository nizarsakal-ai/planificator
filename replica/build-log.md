# Journal de construction

Fonctions de RH Manager ajoutées dans Planificator, lot par lot (voir `architecture.md`). Écrit à neuf : aucun code,
texte, image ni nom de l'original.

## Lot 1 — contrat, planning à l'heure, rapport d'heures (08/12/2026)

Derrière la variable `HR_HOURS_ENABLED` (éteinte par défaut). Réservé aux rôles ADMIN et SUPER_ADMIN.

| Écran | Adresse | État | Ce qui manque |
| --- | --- | --- | --- |
| Planning de la semaine | `/planning-horaire`, `/planning-horaire/semaine/AAAA-MM-JJ` | fait | modifier un créneau (aujourd'hui : supprimer puis recréer), copier la semaine précédente |
| Contrats | `/planning-horaire/contrats` | partiel | le contrat n'apparaît pas encore sur la fiche employé ; pas de modification hors date de fin |
| Rapport d'heures | `/planning-horaire/rapport`, `/planning-horaire/rapport/AAAA-MM` | fait | majorations et montants (lot 4) |
| Export Excel | `/planning-horaire/rapport/AAAA-MM/export` | fait | — |

Vérifié le 08/12/2026 sur une base jetable locale :

- 22 tests unitaires et de câblage, 9 tests sur base réelle (dont deux ajouts simultanés qui se chevauchent : un seul passe) ;
- à l'écran, en 1440 px et 375 px : ajout d'un créneau, refus d'un chevauchement avec message, publication de la
  semaine, enregistrement d'un contrat, rapport de septembre 2026, téléchargement du fichier Excel ;
- corrigé pendant la vérification : les champs des formulaires dépassaient de leur carte sur téléphone.

Plus dur que prévu :

- le menu latéral est verrouillé par des tests qui comparent le texte exact du code ; l'entrée « Planning horaire »
  passe donc par le mécanisme des modules délégués plutôt que par une ligne de plus dans le menu ;
- heures de nuit et changements d'heure : tout est stocké en UTC et recalculé dans le fuseau de la société.

Règles à faire contrôler avant toute paie : heures supplémentaires = heures prévues au-delà de la durée hebdomadaire
du contrat, pour les semaines entières qui se terminent dans le mois ; nuit = 21 h à 6 h, pauses non déduites. Ce sont
les valeurs légales par défaut, pas celles d'une convention collective.

Mise en production : faite le 08/12/2026 (script appliqué sur Neon production et staging, `HR_HOURS_ENABLED=true`
sur Vercel).

## Lot 2 — règles de congés et soldes (08/12/2026)

Derrière `HR_LEAVE_ENABLED` (éteinte par défaut ; demande aussi `HR_HOURS_ENABLED`). Deux onglets de plus dans
« Planning horaire », réservés aux rôles ADMIN et SUPER_ADMIN.

| Écran | Adresse | État | Ce qui manque |
| --- | --- | --- | --- |
| Soldes et ajustements | `/planning-horaire/conges` | partiel | demi-journées, report automatique en fin de période, export |
| Règles de congés | `/planning-horaire/conges/regles` | fait | — |
| Absences (existant) | `/absences` | fait | types RTT et repos compensateur proposés seulement si leur règle est active |
| Mes absences (existant) | `/mes-absences` | fait | carte « Mes soldes de congés » pour le salarié |

Choix :

- un solde n'est jamais stocké : il est recalculé à chaque affichage (règle + contrats + absences + ajustements) ;
- jours comptés en centièmes entiers (2,5 j = 250) ; dimanches et 11 jours fériés non décomptés ;
- un ajustement ne se modifie ni ne se supprime : on saisit l'inverse ; chaque écriture est tracée ;
- la pré-paie range RTT et repos compensateur dans « autres absences ».

Écarts assumés, dits ici plutôt que cachés :

- une demande n'est pas bloquée quand le solde est insuffisant : le solde passe en rouge, le responsable décide ;
- pas de report automatique des jours non pris : il se saisit par un ajustement ;
- le repos compensateur ne s'acquiert pas tout seul à partir des heures supplémentaires : il se crédite par ajustement ;
- valeurs par défaut = droit commun (2,5 jours ouvrables par mois, 30 au plus, période au 1er juin), pas celles d'une
  convention collective. À faire contrôler.

Vérifié le 08/12/2026 sur une base jetable locale :

- 50 tests unitaires et de câblage (lots 1 et 2), 10 tests sur base réelle pour les congés, 9 pour le lot 1, 10 pour
  la pré-paie ;
- à l'écran, en 1440 px et 375 px : activation d'une règle, ajustement de −1,5 jour, refus d'une saisie invalide avec
  message, absence RTT déclarée puis visible « en attente » dans les soldes, carte des soldes côté salarié, refus de
  l'écran des soldes pour un salarié ;
- corrigé pendant la vérification : « 1 juin » s'écrit maintenant « 1er juin ».

Mise en production (non faite) : appliquer `docs/runbooks/neon-20261209090000_hr_leave_policies_adjustments.sql` sur
Neon (production et staging), puis poser `HR_LEAVE_ENABLED=true` sur Vercel.

Fait le 08/12/2026 : script appliqué sur Neon (production et staging), PR #309 fusionnée, `HR_LEAVE_ENABLED=true`
posé sur Vercel en production.

## Lot 3 — pointage étendu, tablette et présences (08/12/2026)

Drapeau : `HR_ATTENDANCE_ENABLED` (éteint par défaut ; exige `HR_HOURS_ENABLED`). Migration
`20261210090000_hr_attendance_punches_kiosks` : quatre tables neuves, rien de modifié dans l'existant.

| Écran | Adresse | État | Reste à faire |
| --- | --- | --- | --- |
| Pointage du salarié (existant, refait si le lot est allumé) | `/pointage` | fait | pas de zone autorisée ni de carte |
| Tablette de pointage (publique, sans compte) | `/tablette` | fait | pas de mode hors connexion |
| Tablettes et codes personnels | `/planning-horaire/tablettes` | fait | — |
| Présences du jour et d'un jour passé | `/planning-horaire/presences`, `/planning-horaire/presences/AAAA-MM-JJ` | partiel | réservé aux administrateurs ; pas d'alerte automatique de retard |
| Rapport d'heures (lot 1) | `/planning-horaire/rapport` | fait | compte les allers-retours, pauses exclues |

Choix :

- un badgeage est un événement daté qui ne se modifie ni ne se supprime : on l'annule avec un motif, et on saisit le bon ;
- le sens (arrivée ou départ) est décidé par le serveur, jamais par l'écran ; deux appuis à moins d'une minute : le second
  est refusé ; une arrivée restée sans départ est abandonnée après 16 heures ;
- le « jour de travail » est celui de l'arrivée, dans le fuseau de la société : un départ après minuit reste sur la veille ;
- la ligne `timeclocks` existante reste le résumé du jour (première arrivée, dernier départ), recalculée après chaque
  écriture ; un pointage fait avant l'activation du lot est repris tel quel le jour même ;
- tablette : l'appareil reçoit un jeton dans un cookie illisible par les scripts quand un administrateur clique
  « Enregistrer cet appareil » sur la tablette elle-même ; seule l'empreinte du jeton est en base ; il n'est jamais affiché ;
- code personnel : 4 à 6 chiffres, ni chiffre répété ni suite, empreinte bcrypt, 5 essais faux = 15 minutes de blocage ;
  la tablette ne montre que le prénom et l'initiale des salariés qui ont un code ;
- la présence est calculée à l'affichage (créneaux publiés, badgeages, absence validée) ; seule la validation est
  stockée, avec les minutes figées à cet instant ; une journée validée bloque toute correction jusqu'à « Annuler la validation » ;
- retard : au-delà de 5 minutes après le début du premier créneau publié. Règle par défaut, à contrôler.

Écarts assumés, dits ici plutôt que cachés :

- validation réservée aux administrateurs : le plan prévoyait aussi les chefs d'équipe, non fait ;
- la pré-paie lit encore le résumé du jour (première arrivée → dernier départ, pauses comprises), pas les
  allers-retours ; à reprendre au lot 4 ;
- pas de zone autorisée (périmètre) ni de carte des positions ; sur tablette, aucune position n'est relevée ;
- la tablette ne fonctionne pas sans connexion ;
- l'ancienne liste « Pointages » de l'administration n'est pas refaite : elle montre le résumé du jour ;
- pas de validation groupée pour la journée en cours (un salarié sans badgeage à 10 heures serait noté absent) ;
- durée de conservation des positions et des badgeages non fixée : à décider avant la mise à jour des mentions RGPD ;
- pointeuses ZKTeco : lot 6.

Vérifié le 08/12/2026 sur une base jetable locale :

- 82 tests unitaires et de câblage (lots 1 à 3), 23 tests sur base réelle pour le lot 3 (dont deux appuis simultanés,
  travail de nuit, reprise de l'existant, isolation entre sociétés, bornes en base), 9 pour le lot 1, 10 pour le lot 2 ;
- script Neon éprouvé sur une base jetable nommée `neondb` : s'applique une fois, refuse un rejeu, une mauvaise base,
  ou l'absence de la migration du lot 2 ;
- à l'écran : pointage au téléphone (refus sans localisation, arrivée, double appui refusé), enregistrement d'une tablette,
  code trop simple refusé, tablette (code faux puis bon code), présences d'hier (retard, absence, absence justifiée,
  départ manquant), validation groupée, badgeage oublié ajouté puis annulé, validation annulée ; 1440 px et 375 px,
  aucun débordement, aucune erreur dans la console ;
- corrigé pendant la vérification : la base acceptait une latitude sans longitude ; message d'erreur affiché deux fois
  sur le pointage ; « À » en majuscule dans la date de la tablette ; validation groupée retirée pour la journée en cours.

Limite de la vérification : la localisation du navigateur de test est refusée ; l'arrivée a été testée avec une position
factice injectée dans la page. À essayer sur un vrai téléphone.

Mise en production (non faite) : appliquer `docs/runbooks/neon-20261210090000_hr_attendance_punches_kiosks.sql` sur Neon
(production et staging) avant la fusion, puis poser `HR_ATTENDANCE_ENABLED=true` sur Vercel.

Suite : lot 4 (paie préparée et export Silae), 5 (confort), 6 (plus tard).
