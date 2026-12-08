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

Mise en production (non faite) : appliquer `docs/runbooks/neon-20261208090000_hr_hours_contracts_shifts.sql` sur
Neon, puis poser `HR_HOURS_ENABLED=true` sur Vercel.

Suite : lot 2 (congés), 3 (pointage étendu et présences), 4 (paie préparée et export Silae), 5 (confort), 6 (plus tard).
