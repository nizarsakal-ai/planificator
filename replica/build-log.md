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

Suite : lot 3 (pointage étendu et présences), 4 (paie préparée et export Silae), 5 (confort), 6 (plus tard).
