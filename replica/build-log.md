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

Fait depuis : script appliqué sur Neon (production et staging), PR fusionnée, `HR_ATTENDANCE_ENABLED=true` posé en production.

## Lot 4 — paie préparée, acomptes et export pour le logiciel de paie (08/12/2026)

Écrans S19 (acomptes) et S22 (paie : collecter, contrôler, verrouiller). Le lot s'appuie sur la pré-paie existante de
Planificator (périodes mensuelles, contrôles, clôture figée et empreinte), qui reste réservée à la société pilote.
Drapeau `HR_PAYROLL_ENABLED` (éteint par défaut, exige `HR_HOURS_ENABLED`). Éteint : la pré-paie calcule exactement
comme avant.

| Écran | État | Ce qui est fait |
| --- | --- | --- |
| S19 Acomptes (`/planning-horaire/acomptes`) | partiel | le responsable enregistre la demande d'un salarié (mois de paie, montant, note), l'accorde ou la refuse, peut la supprimer ; état visible ; figé dès que la pré-paie du mois est clôturée |
| S22 Pré-paie d'un mois (`/pre-paie/…`) | fait pour le périmètre | détail des heures pointées par salarié (normales, supplémentaires à 25 % et à 50 %, nuit) et acomptes accordés ; contrôle bloquant « acompte en attente » ; le tout figé à la clôture |
| Export pour le logiciel de paie | partiel | fichier « matricule ; code ; valeur ; début ; fin », une ligne par salarié et par élément non nul ; ce qui n'est pas réglé est signalé à l'écran et n'est pas exporté |
| Réglages de l'export (`/pre-paie/reglages`) | fait | un code par élément (12 éléments) et un matricule par salarié, uniques par société |

Tables neuves : `salary_advances`, `payroll_export_codes`, `employee_payroll_numbers` (migration en ajout seul, aucune
table existante modifiée).

Promesse du lot 3 tenue : avec ce lot, la pré-paie compte les allers-retours du pointage (pauses exclues) pour les jours
badgés, et non plus le résumé « première arrivée → dernier départ ».

Règle de calcul retenue, à faire contrôler par le cabinet comptable : heures supplémentaires par semaine civile entière
terminée dans le mois, au-delà de la durée hebdomadaire du contrat ; les 8 premières à 25 %, les suivantes à 50 % ; nuit de
21 h à 6 h. Une semaine à cheval sur deux mois est comptée dans le mois où elle se termine. Sans contrat, aucune heure
supplémentaire.

Écarts connus, dits franchement :

- le vrai modèle d'import Silae du cabinet n'a pas été fourni : le fichier est un format générique plausible, jamais
  essayé dans Silae ; les codes de rubriques sont à demander au cabinet ;
- temps partiel (heures complémentaires), conventions collectives, modulation, repos compensateur de remplacement et
  jours fériés : non traités ; les majorations sont des quantités d'heures, jamais des euros ;
- RTT et repos compensateur restent comptés avec les « autres absences » dans la pré-paie ;
- le salarié ne demande pas son acompte lui-même depuis son espace : c'est le responsable qui saisit ; pas de
  justificatif joint ; aucun versement n'est fait par l'application ;
- la suppression d'un acompte est immédiate, sans demande de confirmation ;
- une période clôturée avant ce lot n'a pas le détail des heures : son export pour le logiciel de paie ne contient que
  les absences, primes et frais ;
- la pré-paie reste réservée à la société pilote ; l'ouvrir aux autres sociétés est une décision à part ;
- aucun bulletin, salaire ni cotisation n'est calculé (hors périmètre, voulu).

Vérifié le 08/12/2026 sur une base jetable locale :

- 111 tests unitaires et de câblage (lots 1 à 4), 14 tests sur base réelle pour le lot 4 (semaine à cheval, nuit,
  allers-retours, acomptes figés par la clôture, lot éteint = calcul d'origine, isolation entre sociétés, bornes en base),
  10 pour la pré-paie d'origine, 9, 10 et 23 pour les lots 1 à 3 ; compilation de production réussie ;
- script Neon éprouvé sur une base jetable nommée `neondb` : s'applique une fois, refuse un rejeu, une mauvaise base, ou
  l'absence de la migration du lot 3 ;
- à l'écran : acompte demandé, accordé, refusé ; pré-paie de novembre ouverte (170 h pointées dont 23 h à 25 % et 7 h à
  50 % pour un salarié à 35 h, 8 h de nuit pour une autre) ; codes et matricules réglés, doublon de matricule refusé ;
  fichier d'export relu ligne à ligne ; clôture refusée tant qu'un acompte attend, puis faite ; acomptes du mois figés ;
  1440 px et 375 px, aucune erreur dans la console ;
- corrigé pendant la vérification : débordement horizontal sur téléphone (pages Acomptes et Tablettes) ; majuscule du mois.

Constat hors lot : le test `test:lot-h` (hors intégration continue) échoue déjà sur la branche principale, sur une
vérification du schéma sans rapport avec ce lot ; non corrigé ici.

Mise en production (non faite) : appliquer `docs/runbooks/neon-20261211090000_hr_payroll_advances_export.sql` sur Neon
(production et staging) avant la fusion, puis poser `HR_PAYROLL_ENABLED=true` sur Vercel.

## Lot 5 — confort : disponibilités, remplacements, échéances, import Excel (08/12/2026)

Écrans S05 (import Excel des salariés), S09 (disponibilités) et S21 (rappels d'expiration), plus le créneau à remplacer
avec suggestion. Drapeau `HR_COMFORT_ENABLED` (éteint par défaut, exige `HR_HOURS_ENABLED`). Éteint : aucun onglet, aucun
bouton, aucune page du lot ; le planning du lot 1 est inchangé.

| Écran | État | Ce qui est fait |
| --- | --- | --- |
| S09 Disponibilités (`/planning-horaire/disponibilites`, `/mes-disponibilites`) | fait pour le périmètre | plages de la semaine (jour, de, à) saisies par le salarié depuis son espace ou par le responsable ; recoupements refusés ; 28 plages au plus par salarié |
| Créneau à remplacer (`/planning-horaire/remplacements`) | partiel | bouton « À remplacer » sur un créneau du planning ; liste des créneaux à remplacer avec jusqu'à cinq salariés suggérés ; « Confier » refait les contrôles du planning (absence approuvée, chevauchement) |
| S21 Échéances (`/planning-horaire/echeances`) | partiel | échéance d'un salarié (libellé, date, remarque) ; notification dans l'application aux administrateurs à 30 jours, 7 jours et le jour même, une seule fois par seuil ; nouvelle date = nouveaux rappels |
| S05 Import Excel (`/planning-horaire/import`) | partiel | modèle à télécharger ; le fichier est lu, chaque ligne est contrôlée et montrée avant toute création ; la confirmation recontrôle tout côté serveur ; une ligne refusée n'annule pas les autres |

Tables neuves : `employee_availabilities`, `employee_deadlines`, `employee_deadline_reminders` ; une colonne
`toReplace` sur `work_shifts` (fausse par défaut) ; deux types de notification. Migration en ajout seul.
Tâche planifiée `/api/cron/hr-deadline-reminders` chaque jour à 6 h 20 (UTC), protégée par le secret des tâches
planifiées ; elle ne fait rien tant que le drapeau est éteint.

Classement des remplaçants : d'abord ceux dont une disponibilité déclarée couvre le créneau, puis ceux qui n'ont rien
déclaré, puis ceux dont la déclaration ne couvre pas ; à égalité, ceux qui restent dans la durée de leur contrat cette
semaine-là, le plus d'heures restantes en premier. Le titulaire, les absents et ceux qui travaillent déjà sur ces heures
ne sont pas proposés. C'est une suggestion : le responsable décide.

Écart voulu par rapport au plan (`architecture.md` parlait de « rappels d'expiration des documents ») : les échéances
sont saisies à part et ne sont pas reliées aux fichiers du coffre des documents RH. Ce coffre a ses propres règles
d'accès (opérateurs dédiés, fichiers sur Drive) ; y brancher des dates et des rappels aurait demandé de modifier un module
sensible. À reprendre si le besoin se confirme.

Écarts connus, dits franchement :

- aucun e-mail ni SMS : les rappels sont des notifications internes, pour les administrateurs seulement ; le salarié
  concerné n'est pas prévenu ;
- le salarié ne reçoit pas de proposition de remplacement et ne peut ni accepter ni refuser : le responsable confie ;
- la suggestion ignore les compétences, le poste, la distance, le repos entre deux journées et les durées maximales ;
- les disponibilités sont hebdomadaires : pas de date ponctuelle (« libre le 24 »), pas d'indisponibilité ;
- elles n'empêchent jamais de poser un créneau (voulu) ;
- import : salariés seulement (pas les chefs d'équipe, pas les contrats, pas les matricules) ; première feuille du
  classeur ; 200 lignes et 1 Mo au plus ; un salarié déjà présent est ignoré, jamais mis à jour ;
- import : aucun e-mail d'accès n'est envoyé ; le mot de passe initial est un secret aléatoire jamais affiché ; il faut
  ensuite donner l'accès depuis « Employés », fiche par fiche ;
- pas d'entrée dans le menu de gauche (menu figé par des tests) : le salarié arrive à « Mes disponibilités » par un lien
  depuis « Mon planning » et « Mes absences » ;
- la suppression d'une échéance ou d'une plage est immédiate, sans demande de confirmation ;
- au-delà de cinq suggestions, les suivantes ne sont pas affichées.

Vérifié le 08/12/2026 sur une base jetable locale :

- 144 tests unitaires et de câblage (lots 1 à 5, dont 33 pour ce lot), 20 tests sur base réelle pour le lot 5
  (recoupements et ajouts simultanés, classement des suggestions, remplacement refusé puis fait, deux remplacements
  simultanés, rappels rejoués sans doublon, renouvellement, import avec doublons et rejeu, isolation entre sociétés,
  bornes en base), 9, 10, 23 et 14 pour les lots 1 à 4 ; navigation (72) et documents RH (92) inchangés ; compilation de
  production réussie ;
- script Neon essayé sur une base jetable nommée `neondb` : appliqué, refusé au rejeu, refusé hors de `neondb` ; état
  final identique à celui de la migration ;
- à l'écran : plage ajoutée par le responsable et par le salarié ; créneau marqué à remplacer, suggestions classées,
  créneau confié ; échéance créée, délais affichés ; fichier Excel de cinq lignes lu (deux prêtes, un doublon, un déjà
  présent, une ligne en erreur), deux salariés créés ; tâche planifiée refusée sans secret (401) ; 1440 px et 375 px sans
  débordement ;
- corrigé pendant la vérification : adresse e-mail coupée au milieu d'un mot dans l'aperçu de l'import.

Constat hors lot : trois tests hors intégration continue échouent déjà sur la branche principale, sans rapport avec ce
lot (`tests/acquisition/acquisition-ops-002-scheduling.test.ts` attend deux tâches planifiées alors que la branche
principale en a neuf ; `tests/automation/migration.test.ts` et `tests/marketing-shop/lot-i-static.test.ts` sur une
vérification du schéma) ; non corrigés ici.

Mise en production (non faite) : appliquer
`docs/runbooks/neon-20261212090000_hr_comfort_availability_replacement_deadlines.sql` sur Neon (production et staging)
avant la fusion, puis poser `HR_COMFORT_ENABLED=true` sur Vercel.

Suite : lot 6 (plus tard).

## Lot 6 — messagerie interne et relevés de pointeuse (08/12/2026)

Dernier lot du plan (`architecture.md`, ligne 6). Deux drapeaux, éteints par défaut : `HR_MESSAGING_ENABLED` (exige
`HR_HOURS_ENABLED`) et `HR_BADGE_READER_ENABLED` (exige `HR_HOURS_ENABLED` et `HR_ATTENDANCE_ENABLED`). Éteints : aucun
onglet, aucun lien, aucune page du lot. L'essai gratuit et les forfaits ne sont pas construits : hors chantier.

| Écran | État | Ce qui est fait |
| --- | --- | --- |
| Messagerie (`/messagerie`, `/messagerie/[id]`) | partiel | conversation à deux avec un collègue actif de la même société (une seule par paire) ; groupes créés par un administrateur ; messages de 1 à 2000 caractères, affichés comme du texte ; compteur de non-lus ; relève des nouveaux messages toutes les 5 secondes tant que l'onglet est visible ; notification interne au premier message non lu, sans le texte du message |
| Pointeuses (`/planning-horaire/pointeuses`) | partiel | numéro de badge par salarié ; fichier exporté par l'appareil (.dat, .txt, .csv) lu et montré ligne par ligne avant tout enregistrement ; la confirmation recontrôle tout côté serveur ; les badgeages rejoignent « Présences » avec la source « Pointeuse » ; un fichier réimporté ne crée aucun doublon |

Tables neuves : `staff_conversations`, `staff_participants`, `staff_messages`, `employee_device_badges` ; une colonne
`deviceKey` sur `timeclock_events` ; une valeur `DEVICE` pour la source d'un badgeage et un type de notification
`STAFF_MESSAGE`. Migration en ajout seul, aucune suppression en cascade.

Choix faits :

- l'identité dans la messagerie est la fiche salarié active du compte connecté ; un compte sans fiche n'y a pas accès ;
- 20 messages par minute au plus par personne ;
- le texte d'un message n'est écrit ni dans l'historique, ni dans une notification, ni dans les journaux techniques ;
- le sens (arrivée, départ) est déduit de l'ordre des badgeages, comme sur la tablette ; la colonne « entrée/sortie » de
  l'appareil est ignorée ;
- une journée déjà validée n'est jamais modifiée par un import.

Écarts connus, dits franchement :

- pas de vrai temps réel : un message arrive avec jusqu'à 5 secondes de retard ; rien n'est poussé vers le téléphone ;
- un message ne se modifie pas et ne se supprime pas ; pas de pièce jointe, pas de recherche, pas d'accusé de lecture ;
- les membres d'un groupe sont fixés à la création ; un groupe ne se renomme pas et ne se ferme pas ;
- un administrateur ne lit que les conversations dont il est membre : pas de modération ;
- aucune liaison directe avec la pointeuse : il faut exporter le fichier de l'appareil puis l'importer à la main ;
- le format lu (numéro de badge, puis date et heure) suit la forme habituelle de ces relevés, mais n'a été éprouvé sur
  aucun appareil réel : à vérifier avec le premier fichier d'un client ;
- l'heure du fichier est prise comme heure de Paris ; 5000 lignes et 1 Mo au plus par fichier ;
- pas d'entrée dans le menu de gauche (menu figé par des tests) : on arrive à la messagerie par l'onglet du planning
  horaire, ou par un lien depuis « Mon planning » et « Mes absences ».

Vérifié le 08/12/2026 sur une base jetable locale :

- 184 tests unitaires et de câblage (lots 1 à 6, dont 40 pour ce lot), 26 tests sur base réelle pour le lot 6
  (conversation unique par paire, groupes, non-lus, notification du premier message, débit, isolation entre sociétés,
  badges, aperçu sans écriture, import rejoué, journée validée, bornes en base), 9, 10, 23, 14 et 20 pour les lots 1 à 5 ;
  navigation (72 et 17) et documents RH (92) inchangés ; compilation de production réussie ;
- script Neon essayé sur une base jetable nommée `neondb` : appliqué, refusé au rejeu, refusé hors de `neondb` ; état
  final identique à celui de la migration ;
- à l'écran, en administrateur : liste des conversations et non-lus ; message envoyé ; réponse d'un collègue apparue sans
  recharger la page ; balises affichées comme du texte ; relevé de six lignes lu (deux à enregistrer, un double, une
  journée validée, un badge inconnu, une ligne illisible), deux badgeages enregistrés puis visibles dans « Présences »
  avec la source « Pointeuse » ; 375 px sans débordement ;
- non vérifié à l'écran : la vue d'un salarié non administrateur et la création d'un groupe (couvertes par les tests
  seulement).

## Recette d'ensemble (08/12/2026)

Plan de test par parcours dans `test-plan.md`, anomalies dans `bugs.md`. Parcours complet refait à l'écran avec deux
comptes (administrateur et salarié) : contrat, créneau publié, demande de congé approuvée, créneau refusé sur le jour
d'absence, pointage, présence validée avec retard et départ anticipé, rapport d'heures, ouverture de la période de paie.

Une anomalie trouvée et corrigée : le salarié ne voyait nulle part ses créneaux publiés (BUG-001). « Mon planning »
affiche maintenant « Mes horaires » (créneaux publiés des 4 semaines à venir), derrière `HR_HOURS_ENABLED`.

Pas de tests Playwright : le dépôt n'en a pas et la dépendance n'a pas été ajoutée. Non testés : clavier seul, lecteur
d'écran, réseau lent.

## Lot 7 : finitions tirées du relevé de parité (08/12/2026)

Cinq points, sans migration (aucun changement de base, donc aucun script Neon) et sans nouveau drapeau : chaque ajout
suit le drapeau du lot dont il dépend.

| Point | Fait | Où |
| --- | --- | --- |
| Modifier un créneau | fait | Planning horaire, lien « Modifier » sous chaque créneau |
| Copier une semaine | fait | Planning horaire, carte « Copier cette semaine » |
| Prévenir le salarié | fait | message dans la cloche à la publication, et quand un créneau publié change |
| Contrat sur la fiche | fait | Employés > fiche, carte « Contrat de travail » (ajout, modification, suppression) |
| Présences par équipe | fait | le chef d'équipe ouvre « Présences » depuis son tableau de bord |
| Tableau de bord | fait | bloc « À traiter côté RH » (administrateur) ou « Mon équipe » (chef d'équipe) |

Choix faits en construisant :

- un créneau modifié garde son statut : un créneau publié reste publié et le salarié est prévenu du nouvel horaire ;
- un créneau ne se modifie plus si la présence du jour est déjà validée (ancien ou nouveau jour) : il faut d'abord
  annuler la validation ;
- la copie de semaine garde les mêmes jours et heures locales (changement d'heure compris), crée des brouillons, et
  laisse de côté les salariés inactifs, les jours d'absence validée et les créneaux qui en chevaucheraient un autre ;
- le message au salarié réutilise un type de notification existant (pas de nouvelle valeur en base) et mène à
  « Mon planning » ; un salarié reçoit un message par publication, pas un par créneau ;
- le chef d'équipe voit et valide les journées des membres actuels des équipes actives qu'il dirige, jamais la sienne ;
  tout salarié hors équipe est traité comme introuvable, à l'affichage comme à l'écriture ; les tablettes, les codes et
  les autres onglets du planning horaire restent réservés aux administrateurs ;
- pas d'entrée de menu pour le chef d'équipe (menu figé par des tests) : il arrive aux présences par son tableau de bord ;
- « présences à valider » compte les journées des 7 derniers jours (aujourd'hui exclu) qui ont un créneau publié et pas
  de validation ; « échéances proches » compte les échéances dépassées ou à moins de 30 jours.

Vérifié le 08/12/2026 sur une base jetable locale :

- 194 tests unitaires et de câblage (dont 9 pour ce lot), 13 tests sur base réelle pour le lot 7 (modification,
  copie, messages, contrat, périmètre du chef d'équipe, compteurs, isolation entre sociétés), 10, 10, 23, 14, 20 et 26
  pour les lots 1 à 6 ; navigation (72 et 17) et documents RH (92) inchangés ; compilation de production réussie ;
- à l'écran, en administrateur : créneau publié modifié ; semaine copiée (3 créneaux copiés, 1 laissé de côté) puis
  publiée (« 2 salariés prévenus ») ; contrat ajouté et modifié depuis la fiche ; bloc « À traiter côté RH » avec ses
  trois lignes à 400 px de large ;
- à l'écran, en chef d'équipe : bloc « Mon équipe », page « Présences de mon équipe » limitée à son seul équipier,
  journée validée ; « Planning horaire » et « Tablettes » refusés ; pas de carte Contrat sur la fiche ;
- non vérifié à l'écran : l'affichage du message dans la cloche du salarié (couvert par les tests seulement).

Deux tests du lot 3 ont été adaptés : ils figeaient « présences réservées aux administrateurs », règle changée exprès.
Un test étranger au chantier échoue déjà sur la branche principale (`tests/marketing-shop/lot-i-static.test.ts`,
cascade de suppression dans le schéma) : non touché.

## Lot 8 : demi-journées, report des congés, remplacement proposé au salarié, journal (08/12/2026)

Trois points du relevé de parité. Une migration en ajout seul (`20261214090000_hr_half_days_carry_over_shift_offers`) :
deux colonnes sur les absences, une sur les règles de congés, une table pour les propositions. Aucun nouveau drapeau :
chaque ajout suit le drapeau du lot dont il dépend (congés, confort, heures RH).

| Point | Fait | Où |
| --- | --- | --- |
| Demi-journées | fait | Absences et Mes absences : deux cases « le premier jour, l'après-midi seulement » et « le dernier jour, le matin seulement » |
| Report des jours non pris | fait | Règles de congés : champ « Report des jours non pris » ; colonne « Report » dans Congés |
| Remplacement proposé au salarié | fait | Remplacements : bouton « Proposer » ; Mon planning : « Accepter » ou « Refuser » |
| Journal d'activité | fait | Planning horaire, onglet « Journal » |

Choix faits en construisant :

- une demi-journée compte 0,5 jour dans le solde, seulement si le jour concerné est lui-même décompté (ni dimanche, ni
  jour férié) ; une absence d'un seul jour ne peut pas être coupée aux deux bouts (refusé à la saisie et en base) ;
- le jour d'une demi-journée, le salarié peut recevoir un créneau ou un remplacement ; le planning de la semaine
  l'affiche « Absent une demi-journée » ; une journée entière d'absence bloque toujours ;
- le report est éteint tant que la règle n'a pas de plafond (comportement d'avant, rien ne change pour une société qui
  ne touche à rien) ; avec un plafond, le reliquat de la période précédente (ce qui y était utilisable moins ce qui y a
  été pris) s'ajoute au solde, entre 0 et le plafond ; un seul niveau : un report plus ancien n'est pas reporté une
  seconde fois ;
- le responsable garde « Confier » (attribution immédiate) et gagne « Proposer » : le salarié reçoit un message dans la
  cloche et répond lui-même ; accepter refait, sous verrou, les mêmes contrôles que « Confier » (pas absent, pas déjà
  pris sur ces heures, créneau pas commencé) ; les autres propositions du créneau tombent ; le responsable est prévenu
  de l'acceptation comme du refus ;
- une proposition sans réponse est retirée d'office quand le créneau est confié, démarqué, modifié ou supprimé ;
- le journal ne montre que les écritures des heures RH de la société (liste fermée d'entités), 50 lignes par page,
  du plus récent au plus ancien ; il ne se modifie pas et n'affiche pas les valeurs avant/après.

Limites connues, dites telles quelles :

- la pré-paie (lot H) compte encore une demi-journée d'absence comme une journée entière ;
- un solde insuffisant est signalé en rouge mais ne bloque pas une demande ;
- les demandes d'absence elles-mêmes ne sont pas tracées dans le journal (elles ne l'étaient pas avant ce lot) ;
- le classement des remplaçants ne tient compte ni des compétences ni de la distance.

Vérifié le 08/12/2026 sur une base jetable locale :

- 219 tests unitaires et de câblage (dont 25 pour ce lot), 13 tests sur base réelle pour le lot 8 (proposer, refuser,
  accepter, retirer, recontrôle à l'acceptation, demi-journées, report, bornes en base, journal, isolation entre
  sociétés) ; 10, 10, 23, 14, 20, 26 et 13 pour les lots 1 à 7 ; navigation (72 et 17) et saisie des absences (16)
  inchangées ; compilation de production réussie ;
- script Neon éprouvé sur une base nommée `neondb` : appliqué, rejeu refusé, autre base refusée, schéma à jour, aucun
  écart sur les tables du lot ;
- à l'écran, en administrateur : proposition envoyée depuis Remplacements (« Proposé, réponse attendue ») ; un salarié
  absent le matin seulement est bien proposé pour un créneau de l'après-midi ; journal avec la ligne de la proposition
  et ses filtres ; report de 5 jours enregistré dans la règle, puis soldes « 30 j acquis, 5 j reportés, 1,5 j pris,
  33,5 j disponibles » ;
- à l'écran, en salarié, à 375 px de large : proposition visible dans « Mon planning », acceptée, créneau passé dans
  « Mes horaires » ; demande d'absence avec demi-journée, affichée « 1,5 j · jusqu'à midi le dernier jour ».

Non vérifié à l'écran : le refus d'une proposition et le message reçu par le responsable (couverts par les tests sur
base) ; les écrans de production connectés.

## Lot 9 : demi-journées en pré-paie, acompte demandé par le salarié, courbe des effectifs (08/12/2026)

Trois points : une limite laissée par le lot 8 et deux lignes du relevé de parité. Aucune migration, aucun nouveau
drapeau : chaque ajout suit le drapeau du lot dont il dépend (paie, heures RH).

| Point | Fait | Où |
| --- | --- | --- |
| Demi-journées dans la pré-paie | fait | Pré-paie : une demi-journée d'absence compte 0,5 jour (écran, fichier CSV, export pour le logiciel de paie) |
| Acompte demandé par le salarié | fait | « Mes acomptes » (lien depuis Mes absences et Mon planning) ; décision dans Planning horaire, onglet « Acomptes » |
| Courbe des effectifs | fait | Page Employés, sous les compteurs (administrateurs) |

Plus dur que prévu : la clôture de la pré-paie refusait tout nombre non entier dans son instantané (règle du lot H, pour
garder une empreinte stable). Le test sur base l'a montré avant toute mise en ligne. La forme canonique admet maintenant
les demis exacts (0,5 ; 2,5), qui s'écrivent d'une seule façon ; tout autre décimal reste refusé, et un instantané sans
demi-journée garde la même empreinte qu'avant.

Limites dites :
- acompte : pas de justificatif joint ; le versement reste hors de l'application ;
- courbe : la date de sortie d'une fiche désactivée est la fin de son dernier contrat, sinon la date de sa dernière
  modification (estimation) ;
- pré-paie : jours fériés toujours non déduits ; un pointage le jour d'une demi-journée n'est plus signalé.

Vérifié : 241 tests unitaires et de câblage ; 10 tests sur base jetable pour ce lot ; suites sur base des lots 1 à 8 et
de la pré-paie d'origine ; `tsc` et `npm run build`. À l'écran en local : demande d'acompte par le salarié à 375 px,
accord par le responsable, reprise dans la pré-paie de décembre (250,00 €), demi-journées de Max comptées 2 jours
(0,5 + 1 + 0,5) sans alerte sur son pointage du matin, courbe sur grand écran et sur téléphone.

## Lot 10 : signature du contrat par le salarié, services de l'entreprise (08/12/2026)

Deux lignes du relevé de parité. Une migration additive (deux types, trois tables neuves, aucune table existante
modifiée). Aucun nouveau drapeau : le lot suit celui des heures RH.

| Point | Fait | Où |
| --- | --- | --- |
| Signature du contrat ou d'un avenant | partiel | Fiche de l'employé, carte « Contrat de travail » : « Demander la signature » ; le salarié répond dans « Mon contrat » (lien depuis Mes absences et Mon planning) ; état visible dans l'onglet « Contrats » |
| Services de l'entreprise | fait | Planning horaire, onglet « Services » ; service rappelé sur la fiche de l'employé |

Comment marche la signature : la demande fige les termes du contrat (type, dates, heures, salaire) et le texte saisi
par le responsable, avec une empreinte montrée aux deux parties. Le salarié coche son accord et retape son prénom et
son nom, qui doivent être ceux de sa fiche. Si le contrat est modifié après la demande, la signature est refusée ; s'il
est modifié après la signature, elle est marquée « à refaire signer ». Un contrat signé ne se supprime plus : on lui
met une date de fin.

Limites dites :
- signature électronique simple (compte connecté, nom retapé, date) : pas de certificat qualifié ;
- le contrat est un texte saisi ou collé, pas un fichier PDF ; pas de page d'attestation à imprimer ;
- services : un seul niveau, un service au plus par salarié ; pas encore de filtre par service dans le planning ni
  dans le rapport d'heures ;
- ni le journal ni les notifications ne portent le nom du salarié, son salaire ou le texte du contrat.

Vérifié : 263 tests unitaires et de câblage ; 15 tests sur base jetable pour ce lot (dont trois demandes simultanées :
une seule passe) ; suites sur base des lots 1, 7, 8 et 9 ; `tsc` et `npm run build`. À l'écran en local : création d'un
service et rangement d'un salarié, demande de signature depuis la fiche, refus d'un mauvais nom, signature à 375 px,
état « Signé » dans l'onglet Contrats, quatre lignes au journal.


## Lot 11 : échéances reliées aux documents RH, heures complémentaires, rapport par service (09/12/2026)

Trois lignes du relevé de parité. Une migration additive (une colonne facultative, une clé, un index ; la liste fermée
des éléments d'export gagne une valeur). Un drapeau neuf, éteint par défaut : `HR_DEADLINE_EMAIL_ENABLED`.

| Point | Fait | Où |
| --- | --- | --- |
| Échéance reliée à une pièce du dossier RH | fait | Planning horaire, onglet « Échéances », colonne « Document » |
| E-mail de rappel d'échéance | fait, éteint par défaut | Tâche planifiée des rappels ; un courrier par nouvelle notification |
| Heures complémentaires (temps partiel) | fait | Rapport d'heures, Excel, pré-paie, export pour le logiciel de paie |
| Rapport d'heures par service | fait | Rapport d'heures : liste « Service », gardée d'un mois à l'autre et à l'export |

Règle des heures complémentaires : pour un contrat sous 35 h, les heures de la semaine entre le contrat et 35 h sont
complémentaires ; au-delà de 35 h elles sont supplémentaires (25 % puis 50 %). Les contrats à 35 h ou plus ne changent
pas. Avant ce lot, la pré-paie comptait ces heures comme supplémentaires à 25 %.

Limites dites :
- le plafond des heures complémentaires (un dixième ou un tiers du contrat) et leur majoration ne sont pas contrôlés ;
- les jours fériés ne sont toujours pas déduits ;
- le filtre par service n'existe pas encore dans le planning ;
- seuls le titre et la période d'une pièce sont lus ; le coffre n'est jamais modifié ; une pièce suivie par une
  échéance ne peut pas être supprimée en base tant que le lien existe ;
- le courrier ne part que si le drapeau est allumé ; un échec d'envoi est compté et n'annule pas la notification ;
- les périodes de paie déjà figées gardent leur ancien détail (sans heures complémentaires).

Vérifié : 294 tests unitaires et de câblage ; 12 tests sur base jetable pour ce lot ; suites sur base des lots 1, 4, 5
et 10 ; `tsc` et `npm run build`. À l'écran en local : échéance créée puis reliée à une pièce, rapport de décembre avec
la colonne « Compl. » (20 h de contrat, 10 h complémentaires), filtre « Atelier ».

## Lot 12 : jours fériés, planning par service, contrats dans l'import Excel (09/12/2026)

Trois lignes du relevé de parité, sans changement de score (elles étaient déjà comptées « fait » ou « partiel »).
Aucune migration, aucun nouveau drapeau.

| Point | Fait | Où |
| --- | --- | --- |
| Jours fériés | fait | Planning : jour nommé dans l'en-tête (« Férié · Noël ») ; rapport d'heures et Excel : colonne « Férié » |
| Planning par service | fait | Planning horaire : liste « Service », gardée d'une semaine à l'autre |
| Contrat dans l'import Excel | fait | Import : colonnes Type de contrat, Heures par semaine, Fin de contrat, Taux horaire |

Limites dites :
- les heures d'un jour férié sont montrées, pas majorées, et ne partent pas dans l'export paie ; seuls les 11 jours
  légaux de métropole sont connus (ni Alsace-Moselle ni outre-mer, ni jours propres à une convention) ;
- un créneau est rattaché au jour où il commence ;
- le filtre par service se perd après un enregistrement dans le planning (la page se rouvre sur toute l'équipe) ;
  publier ou copier la semaine porte toujours sur tous les salariés ;
- import : le contrat commence à la date d'embauche (obligatoire dans ce cas) ; pas de base mensuelle ; les chefs
  d'équipe ne sont toujours pas importés.

Vérifié : 314 tests unitaires et de câblage ; 8 tests sur base jetable pour ce lot ; suites sur base des lots 1, 5 et
11 ; `tsc` et `npm run build` (sans clé d'e-mail, comme le contrôle de la PR). À l'écran en local : semaine du 21
décembre filtrée sur « Atelier » avec « Férié · Noël », rapport de décembre avec 6 h fériées, page d'import à jour.
L'envoi d'un fichier Excel par le navigateur n'a pas été rejoué à la main : il est couvert par les tests.

## Lot 13 : planning par service complété, contrat signé en PDF (09/12/2026)

Deux lignes du relevé de parité, sans changement de score. Aucune migration, aucun nouveau drapeau.

| Point | Fait | Où |
| --- | --- | --- |
| Filtre de service gardé après une action | fait | Planning horaire : ajouter, modifier, supprimer, « à remplacer », publier, copier |
| Publier et copier pour un service | fait | Planning horaire filtré : boutons « Publier pour « … » » et « Copier pour « … » » |
| Contrat signé en PDF | fait | Fiche de l'employé (carte Contrat) et « Mon contrat » : lien « Télécharger le PDF » |

Limites dites :
- le PDF reprend le contenu figé à la demande de signature (termes, texte saisi, nom retapé, date, empreinte) ; il
  n'est produit que si l'empreinte correspond encore au contenu ; ce n'est pas une signature qualifiée ;
- police standard du PDF : les caractères hors alphabet latin (émoticônes, autres écritures) peuvent mal s'afficher ;
- le PDF n'est pas conservé : il est refabriqué à chaque téléchargement ;
- sans filtre, publier et copier portent sur toute la semaine, comme avant ;
- import Excel : les chefs d'équipe restent désignés depuis l'écran Équipes (le rôle suit l'équipe dirigée).

Vérifié : 324 tests unitaires et de câblage ; 8 tests sur base jetable pour ce lot ; suites sur base des lots 1, 5 et
12 ; tests de l'adresse de retour des autres modules ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en local :
planning filtré sur « Atelier », publication limitée au service (le brouillon d'un autre service reste en brouillon),
filtre conservé après l'action, PDF téléchargé depuis la fiche de l'employé et relu. Le lien côté salarié n'a pas été
rejoué avec un compte salarié : il est couvert par les tests.

## Lot 14 : distance du badgeage au chantier (09/12/2026)

Une ligne du relevé de parité et une différence de comportement (« Pointer »), sans changement de score.
Aucune migration, aucun nouveau drapeau.

| Point | Fait | Où |
| --- | --- | --- |
| Distance au chantier | fait | Présences du jour : « à 90 m du chantier » sur chaque badgeage par téléphone |
| Repère « Loin du chantier » | fait | Présences du jour : au-delà de 300 m du chantier choisi à l'arrivée |
| Information du salarié | fait | Écran de pointage : la mention sur la position dit que le responsable voit cette distance |

Limites dites :
- signalement seul : un badgeage loin du chantier n'est ni refusé ni bloqué à la validation (décision à prendre) ;
- il faut que le salarié ait choisi un chantier à l'arrivée, que ce chantier ait des coordonnées et que le téléphone
  ait donné sa position ; sinon aucune distance n'est affichée ;
- seuil fixe de 300 m, non réglable ; distance à vol d'oiseau ; la précision du téléphone n'est pas enregistrée ;
- tablette, pointeuse et saisie manuelle : pas de position, donc pas de distance ;
- pas de carte.

Vérifié : 332 tests unitaires et de câblage ; 5 tests sur base jetable pour ce lot ; suites sur base des lots 3, 4 et
7 ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en local : présences d'un jour avec un badgeage à 90 m, un à
2,6 km (repère « Loin du chantier ») et un sans position.

## Lot 15 : heures travaillées un jour férié dans la pré-paie (09/12/2026)

Deux lignes du relevé de parité complétées (rapport d'activité, export de paie), sans changement de score : elles
restent partielles. Une migration additive, aucun nouveau drapeau (le détail suit `HR_PAYROLL_ENABLED`).

| Point | Fait | Où |
| --- | --- | --- |
| Colonne « Dont férié » | fait | Pré-paie, tableau « Détail des heures et acomptes » |
| Élément d'export | fait | Réglages de l'export : « Heures travaillées un jour férié », avec son code ; fichier d'export |
| Clôture | fait | Les heures d'un jour férié sont figées avec la période |

Migration `20261217090000_hr_payroll_holiday_hours` : la liste fermée des éléments d'export en base accepte une
valeur de plus (`HOLIDAY_HOURS`). Aucune table, colonne ou ligne créée, modifiée ni supprimée.

Limites dites :
- information seule : ces heures sont déjà comptées dans les autres colonnes, aucune majoration n'est calculée
  (elle dépend de la convention collective) ;
- les 11 jours fériés légaux de métropole ; pas l'Alsace-Moselle, pas l'outre-mer, pas de jour ajouté par l'entreprise ;
- un aller-retour compte pour son jour d'arrivée : une nuit commencée la veille d'un jour férié n'est pas comptée ;
- les périodes clôturées avant ce lot restent sans ce détail (zéro affiché, rien exporté) ;
- le rapport d'heures mensuel (lot 1) n'a pas cette colonne ; le dimanche n'est pas distingué.

Vérifié : 343 tests unitaires et de câblage ; 7 tests sur base jetable pour ce lot ; suites sur base de la pré-paie,
de la paie (lot 4) et des lots 9, 11 et 12 ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en local : un mois
de mai avec 12 h et 7 h 30 de jours fériés, et l'élément signalé « sans code » tant que son code n'est pas réglé.

## Lot 16 : modifier ou supprimer son message dans la messagerie (09/12/2026)

Une ligne du relevé de parité complétée (messagerie interne), sans changement de score : elle reste partielle (pas de
vrai temps réel, pas de pièce jointe). Une migration additive, aucun nouveau drapeau (suit `HR_MESSAGING_ENABLED`).

| Point | Fait | Où |
| --- | --- | --- |
| Modifier son message | fait | Conversation : « Modifier » sous ses messages de moins de 15 minutes ; mention « modifié » |
| Supprimer son message | fait | Conversation : « Supprimer », avec confirmation ; le fil garde « Message supprimé » |
| Vu par les autres | fait | À la relève suivante (5 secondes au plus), sans recharger la page |
| Liste des conversations | fait | L'aperçu d'un dernier message supprimé dit « Message supprimé » |

Migration `20261218090000_hr_staff_message_edit_delete` : deux colonnes facultatives sur `staff_messages`
(`editedAt`, `deletedAt`), la borne du texte élargie au texte vide d'un message supprimé, deux bornes de cohérence.
Aucune ligne existante lue ni réécrite.

Limites dites :
- l'auteur seulement, et 15 minutes au plus après l'envoi (durée fixe, non réglable) ; un administrateur ne peut ni
  modifier ni supprimer le message d'un autre ;
- le texte supprimé est effacé de la base : il n'est pas récupérable ; l'ancien texte d'un message modifié non plus ;
- la notification déjà envoyée (« X vous a écrit ») reste, sans texte ; aucune nouvelle notification ;
- pas d'historique des modifications ; toujours pas de pièce jointe ni de vrai temps réel.

Vérifié : 356 tests unitaires et de câblage ; 11 tests sur base jetable pour ce lot ; suites sur base du lot 6 et de la
purge des messages ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en local : un message modifié puis
supprimé, la mention « modifié », la confirmation de suppression et l'aperçu « Message supprimé » dans la liste.

## Lot 17 : équipe et chef d'équipe dans l'import Excel des salariés (09/12/2026)

Une ligne du relevé de parité passe à « fait » (import des salariés par Excel) : 85,9/100 (84,9 avant). Aucune
migration, aucun nouveau drapeau (suit `HR_HOURS_ENABLED` et `HR_COMFORT_ENABLED`).

| Point | Fait | Où |
| --- | --- | --- |
| Colonne « Équipe » | fait | Le salarié rejoint l'équipe de ce nom (casse, accents et espaces ignorés) |
| Colonne « Chef de l'équipe » | fait | « oui » : la ligne crée l'équipe et son salarié la dirige (rôle chef d'équipe) |
| Membres d'une équipe nouvelle | fait | Les autres lignes du même fichier la rejoignent, même placées avant celle du chef |
| Aperçu | fait | Colonne Équipe et note par ligne (« Rejoint… », « Crée… ») ; erreurs nommées |
| Modèle Excel et page d'aide | fait | Deux colonnes ajoutées au modèle ; règle expliquée sur la page |

Règles :
- le chef d'une équipe existante ne change jamais par import (ligne refusée : il se change depuis Équipes) ;
- équipe archivée, nom porté par plusieurs équipes, équipe inconnue sans ligne de chef : ligne refusée, rien créé ;
- deux lignes chefs de la même équipe nouvelle : la seconde est refusée ;
- la règle est appliquée à l'aperçu, recontrôlée à la confirmation sur l'état présent de la société, puis de nouveau
  dans la transaction de chaque ligne (la fiche est annulée si l'équipe ne peut pas être créée ou rejointe) ;
- les chefs sont créés avant leurs membres ; le résultat reste dans l'ordre des lignes du fichier.

Limites dites :
- une seule équipe par ligne ; pas de couleur d'équipe (couleur par défaut, modifiable dans Équipes) ;
- un salarié déjà présent dans l'entreprise reste ignoré : l'import ne l'ajoute pas à une équipe ;
- si la ligne d'un chef échoue, les membres de son équipe nouvelle sont refusés (à refaire après correction).

Vérifié : 369 tests unitaires et de câblage ; sur base jetable, 5 tests pour ce lot, plus les suites de l'import des
lots 5 et 12 ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en local, avec un classeur fictif de 6 lignes :
aperçu (rejoindre, créer, chef d'une équipe existante refusé, équipe inconnue refusée), création de 4 salariés, équipe
nouvelle créée avec son chef et un membre, rôle chef d'équipe vérifié en base.

## Lot 18 : pièce jointe dans la messagerie (10/12/2026)

Le score de parité ne bouge pas (85,9/100) : la ligne « Messagerie interne » reste partielle, faute de vrai temps réel.
Une migration additive (`20261219090000_hr_staff_message_attachments`) ; aucun nouveau drapeau (suit
`HR_HOURS_ENABLED` et `HR_MESSAGING_ENABLED`).

| Point | Fait | Où |
| --- | --- | --- |
| Joindre un fichier | fait | « Joindre un fichier » sous la zone de saisie ; une pièce jointe par message ; texte facultatif avec elle |
| Types acceptés | fait | PDF, JPEG, PNG, WebP, reconnus par les premiers octets du fichier, jamais par son nom ; l'extension suit le type réel |
| Taille | fait | 3 Mo au plus, refusé dans le navigateur avant l'envoi puis contrôlé par le serveur avant lecture et en base ; 500 Mo par société |
| Affichage | fait | Image en vignette, PDF en lien ; nom, taille et « Télécharger » ; aperçu « Pièce jointe » dans la liste |
| Ouverture | fait | Route réservée aux participants (404 sinon), sans cache partagé, `nosniff` et politique de sécurité qui interdit tout script |
| Suppression | fait | Supprimer le message efface le fichier de la base ; la purge d'un an efface aussi les fichiers |

Choix : le fichier est gardé dans la base (table à part, jamais relue en listant les messages), comme le texte des
messages, sans prestataire de stockage supplémentaire. Pas de suppression en cascade : le fichier est effacé
explicitement avant son message, et la base refuse qu'un message disparaisse en laissant son fichier.

Limites dites :
- une seule pièce jointe par message ; pas d'autres formats (Word, Excel, vidéo) ;
- une pièce jointe ne se remplace pas : on supprime le message (dans les 15 minutes) et on le renvoie ;
- pas d'analyse antivirus : seuls des PDF et des images, reconnus par leur contenu, sont acceptés.

Correction trouvée par les tests : la règle de la base sur la description d'une pièce jointe laissait passer une
colonne vide (en SQL, une condition sur une valeur vide n'est ni vraie ni fausse) ; les conditions « non vide » sont
maintenant explicites.

Vérifié : 382 tests unitaires et de câblage ; sur base jetable, 11 tests pour ce lot, plus les suites de la
messagerie (lots 6 et 16) et de la purge des messages ; `tsc` et `npm run build` (sans clé d'e-mail). À l'écran en
local : image et PDF envoyés, vignette et lien affichés, PDF ouvert dans le navigateur, téléchargements avec le bon
type, fichier trop lourd refusé avant l'envoi, faux PDF (page web renommée) refusé, suppression qui efface le fichier
en base.

## Lot 19 : connexion avec Google pour un compte existant (10/12/2026)

Une ligne du relevé de parité passe d'« absente » à « partielle » (inscription et connexion Google) : 87,0/100 (85,9
avant). Aucune migration. Nouveau drapeau `GOOGLE_SIGNIN_ENABLED`, éteint par défaut.

| Point | Fait | Où |
| --- | --- | --- |
| Bouton « Continuer avec Google » | fait | Page de connexion, sous le formulaire ; affiché seulement si la connexion Google est allumée |
| Adresse prouvée par Google | fait | `email_verified` doit valoir exactement vrai ; adresse comparée sans tenir compte des majuscules |
| Compte existant seulement | fait | Google ne crée jamais de compte ; compte actif et accès à une société active exigés, comme avec le mot de passe |
| Refus | fait | Retour sur la page de connexion avec un message générique ; motif précis journalisé côté serveur, sans adresse |
| Rien de Google gardé | fait | Ni jeton, ni photo, ni identifiant Google ; portée « openid email profile » ; choix du compte à chaque fois |

Choix : les contrôles du compte (actif, société active, date de dernière connexion, droits délégués) sont sortis dans
`src/lib/auth/session-user.ts`, partagés par le mot de passe et par Google, pour qu'aucune des deux voies ne puisse
en oublier un. Le client OAuth Google déjà utilisé par l'application (Gmail, Drive) sert aussi à la connexion.

Pour l'allumer (à faire par l'administrateur du projet Google Cloud) :
- ajouter l'adresse de retour `https://www.planificatorpro.fr/api/auth/callback/google` (et celle de la préproduction)
  au client OAuth existant ;
- mettre `GOOGLE_SIGNIN_ENABLED=true` dans Vercel.

Limites dites :
- pas d'inscription d'une société avec Google : on crée d'abord son entreprise par e-mail ;
- une personne dont l'adresse Google diffère de celle de son compte ne peut pas se connecter avec Google ;
- pas de liaison d'un compte à une autre adresse Google.

Vérifié : 391 tests unitaires et de câblage, plus les 28 tests de la connexion et les 7 tests de rendu de la page ; sur
base jetable, 3 tests (compte actif, adresse non vérifiée, compte absent, inactif ou société fermée, aucun compte
créé) ; `tsc` et `npm run build`. En local, avec un client Google fictif : bouton affiché, message de refus, adresse
de redirection vers Google correcte (portée minimale, choix du compte, retour `/api/auth/callback/google`) ;
connexion par mot de passe et son refus inchangés.

## Lot 20 : créer son entreprise avec Google (10/12/2026)

La ligne « Inscription et connexion Google » passe de « partielle » à « faite » : 88,0/100 (87,0 avant). Aucune
migration. Même drapeau que le lot 19 (`GOOGLE_SIGNIN_ENABLED`, éteint par défaut).

| Point | Fait | Où |
| --- | --- | --- |
| Bloc « Ou créer mon entreprise avec Google » | fait | Page d'inscription, sous le formulaire ; affiché seulement si la connexion Google est allumée |
| Nom de l'entreprise et CGU avant Google | fait | Vérifiés par le serveur, puis gardés 10 minutes dans un cookie signé (HMAC, secret de session), lu une seule fois au retour |
| Création | fait | Entreprise, réglages, administrateur et trace d'acceptation des CGU dans la même transaction que l'inscription par e-mail (module `company-signup` partagé) |
| Pas de mot de passe | fait | Mot de passe aléatoire inconnu de tous ; « Mot de passe oublié » permet d'en choisir un |
| Adresse déjà prise | fait | Connexion au compte existant, rien n'est créé |

Choix : le cookie porte la version des CGU acceptée ; s'il a changé de version entre-temps, il est refusé. Sans
cookie valide, la règle du lot 19 tient : Google ne crée jamais de compte.

Limites dites : le nom de l'administrateur vient de Google (modifiable ensuite dans son profil) ; une erreur pendant
la création renvoie sur la page de connexion avec le message générique.

Vérifié : 399 tests (`test:hr-hours`), tests de connexion et juridiques (dont 13 nouveaux) ; sur base jetable, 3 tests
(création complète, adresse déjà prise, sans intention ou adresse non vérifiée) et les 3 du lot 19 ; `tsc` et
`npm run build`. En local avec un client Google fictif : bloc affiché, envoi du formulaire puis départ vers Google.

## Lot 21 : plusieurs entreprises sur un même compte (10/12/2026)

La ligne « Plusieurs organisations sur un même compte » passe de « absente » à « faite » : 89,1/100 (88,0 avant).
Le relevé était en retard : un compte pouvait déjà avoir une fiche dans plusieurs entreprises (invitation d'un compte
existant) et changer d'entreprise active par le sélecteur de la barre du haut. Il manquait la page et la création.
Aucune migration.

| Point | Fait | Où |
| --- | --- | --- |
| Page « Mes entreprises » | fait | Menu du compte (sauf client et super-administrateur) : entreprises du compte, rôle, entreprise active, bouton « Ouvrir » |
| Créer une autre entreprise | fait | Administrateur seulement ; nom et CGU ; il devient administrateur par une fiche dans la nouvelle entreprise ; bascule directe vers elle |
| Entreprise d'origine | fait | Inchangée (le compte garde son entreprise principale et son rôle) |
| Plafond | fait | 10 entreprises au plus par compte |
| CGU | fait | Acceptation tracée dans l'historique de la nouvelle entreprise (`via: account`) |

Choix : la règle du nom et des CGU est partagée avec l'inscription avec Google (`planCompanyForm`).

Vérifié : 406 tests (`test:hr-hours`), tests de navigation, de connexion et juridiques ; sur base jetable, 2 tests
(création complète, accès administrateur aux deux entreprises) et ceux des lots 19 et 20 ; `tsc` et `npm run build`.
En local : création de « Filiale Sud » depuis la page, bascule automatique, les deux entreprises listées et le
sélecteur affiché.

## Lot 22 : majoration et plafond des heures complémentaires (10/12/2026)

Score inchangé (89,1/100) : la ligne « Rapport d'activité » reste « partielle » (conventions collectives non traitées),
mais une de ses limites dites tombe. Une migration additive (liste fermée des éléments d'export élargie de
`COMPLEMENTARY_25`), à appliquer à la main sur Neon avant la fusion.

| Point | Fait | Où |
| --- | --- | --- |
| Majoration | fait | Par semaine : 10 % jusqu'au dixième de la durée du contrat, 25 % au-delà (`splitComplementaryWeek`) |
| Plafond | fait | Semaine au-delà du dixième signalée ; au-delà du tiers en rouge (permis jusqu'au tiers seulement par convention) |
| Rapport d'heures | fait | « dont … à 25 % » et alerte sous la colonne « Compl. » ; deux colonnes de plus dans Excel |
| Pré-paie | fait | Même détail ; périodes d'avant ce lot inchangées (tout sur l'élément « à 10 % ») |
| Export paie | fait | Deux éléments : « Heures complémentaires à 10 % » (code existant) et « … à 25 % » (nouveau code à saisir) |

Règle légale par défaut (Code du travail L3123-20, -21, -28, -29), à faire valider par le cabinet ; une convention
qui prévoit d'autres taux n'est pas prise en compte.

Vérifié : 419 tests (`test:hr-hours`, dont 13 nouveaux ; 7 anciens tests adaptés : libellé de l'élément, rang des
codes, colonnes Excel, liste des migrations) ; base jetable : `test:hr-lot22:pg` (2) ; script Neon essayé sur une
base jetable dans l'état de la production (appliqué une fois, refusé au second passage et sur la mauvaise base) ;
`tsc` et `npm run build`.

## Lot 23 : règles de la convention collective pour les heures (10/12/2026)

Score inchangé (89,1/100) : la ligne « Rapport d'activité » reste « partielle » (plage de nuit et majoration des jours
fériés propres à chaque convention non traitées). Une migration additive (table neuve `hr_hours_rules`, vide au
départ : toutes les sociétés gardent la règle légale), à appliquer à la main sur Neon avant la fusion.

| Point | Fait | Où |
| --- | --- | --- |
| Réglage | fait | Réglages de la pré-paie : plafond des complémentaires (dixième ou tiers), taux unique des complémentaires, taux unique des supplémentaires (10 à 100 %, vide = règle légale) |
| Rapport d'heures | fait | Plafond au tiers : seul le dépassement du tiers est signalé ; taux unique : plus de part « à 25 % » ; règles dites sous le tableau et dans Excel |
| Pré-paie | fait | Calcul selon les règles, gardées avec la période ; taux unique des supplémentaires : tout sur le premier élément ; colonne « Supp. X % » |
| Export paie | fait | Libellés des éléments selon les règles (« non utilisé » pour le second élément d'un taux unique) |

Les taux saisis ne sont pas contrôlés contre le texte de la convention (Code du travail L3123-20, L3123-21, L3121-33).

Vérifié : 433 tests (`test:hr-hours`, dont 14 nouveaux ; 6 anciens tests adaptés : nouveau compteur « au-delà du
tiers », plafond selon la convention, liste des actions et des migrations) ; base jetable : `test:hr-lot23:pg` (3) ;
script Neon essayé sur une base jetable dans l'état de la production ; démo locale (réglage enregistré, rapport de
décembre recalculé) ; `tsc` et `npm run build`.


## Lot 24 : plage de nuit et jours fériés de la convention collective (10/12/2026)

Score inchangé (89,1/100) : la ligne « Rapport d'activité » reste « partielle ». Il manque encore le format Silae validé
et le calcul des majorations, que fait le cabinet. Une migration additive : trois colonnes facultatives sur
`hr_hours_rules`, vides au départ, donc plage légale 21 h – 6 h et les 11 jours fériés. Elle est à appliquer à la main
sur Neon avant la fusion.

| Point | Fait | Où |
| --- | --- | --- |
| Réglage | fait | Réglages de la pré-paie : début (20 h à minuit) et fin (5 h à 7 h) de la plage de nuit ; cases des 11 jours fériés (décocher ceux que la convention ne majore pas) |
| Rapport d'heures | fait | Heures de nuit selon la plage (une plage qui commence à minuit ne déborde pas sur la veille) ; heures « férié » sur les seuls jours retenus ; règles dites sous le tableau et dans Excel |
| Pré-paie | fait | Même calcul sur les heures pointées ; règles gardées avec la période (une période d'avant ce lot garde la règle légale) |
| Export paie | fait | Libellés « Heures de nuit (minuit – 6 h, votre convention) » et « jours retenus par votre convention » |

Exemple : la convention 3252 (création et événement) majore de 25 % les heures entre minuit et 6 h (article 5.8) et de
100 % les heures du 1er janvier, du 1er mai et du 25 décembre (article 6.2.2).

Le test sur base jetable a trouvé un défaut, corrigé avant la PR : sans `IS NOT NULL` explicites, la contrainte laissait
passer un début de nuit sans fin (une comparaison avec NULL donne NULL, et PostgreSQL l'accepte).

Vérifié :
- 448 tests (`test:hr-hours`), dont 15 nouveaux ; 5 anciens fichiers adaptés : textes de la règle dite, liste des migrations, valeurs par défaut des règles ;
- base jetable : `test:hr-lot24:pg` (2) et `test:hr-lot23:pg` (3) ;
- script Neon essayé sur une base jetable dans l'état de la production : appliqué une fois, refusé à la 2e fois et sur la mauvaise base ;
- démo locale : plage de minuit à 6 h, trois jours fériés ; nuit de décembre recalculée de 5 h à 2 h ;
- `tsc` et `npm run build`.

## Lot 25 : base mensuelle et pauses dans le rapport d'activité (10/12/2026)

Score : 90,6/100 (89,1 avant) ; indispensables 20 sur 22. La ligne « Rapport d'activité » devient « faite » : le
rapport d'activité de l'original montre type de contrat, durée hebdo, taux horaire, base mensuelle, pauses, heures par
semaine, travaillées, normales, nuit, supplémentaires. Il manquait la base mensuelle et les pauses.

- Base mensuelle : durée hebdomadaire × 52 ÷ 12, à la minute (35 h = 151h40), avec le salaire de base du contrat
  sous elle s'il est saisi. Écran : colonne « Base mens. » dans le groupe Contrat ; Excel : « Base mensuelle (heures) »
  à côté de « Base mensuelle (€) » qui existait.
- Pauses : somme des pauses saisies sur les créneaux du mois (déjà retirées des heures prévues depuis le lot 1).
  Écran : colonne « Pauses » après le total prévu, et au total ; Excel : « Pauses déduites ».
- Aucune migration : les deux valeurs se calculent avec ce qui est déjà en base (durée hebdo, salaire de base, pause
  des créneaux). Rien à appliquer sur Neon.
- Tests d'ordre des migrations des lots 17, 23 et 24 rendus indépendants des migrations ajoutées après eux (la
  migration du stockage OVH, fusionnée entre-temps, les faisait échouer).
- Vérifié : 455 tests sur 455 ; types ; compilation ; démo locale sur une base jetable (Oda, 4 créneaux de 9 h avec
  1 h de pause : 32h00 prévues, 4h00 de pauses, base 151h40 et 1900,00 € ; export Excel 151,67 h, 1 900 €, 4 h).

## Lot 26 : messagerie interne en temps réel (10/12/2026)

Score : 91,7/100 (90,6 avant) ; indispensables 20 sur 22 (inchangé). La ligne « Messagerie interne en temps réel »
devient « faite » : elle restait partielle parce que la page relisait la conversation toutes les 5 secondes.

- Flux poussé par le serveur (« server-sent events ») : route `/messagerie/[id]/flux`, mêmes contrôles que la relève
  (drapeaux, personne connectée, participant, sinon 404). Le serveur regarde la base toutes les 2 s et envoie les
  nouveaux messages, les modifications et les suppressions ; battement toutes les 15 s quand rien ne bouge ; fermeture
  volontaire à 50 s (la fonction Vercel s'arrête à 60 s) avec le curseur, et la page rouvre aussitôt un flux.
- La page n'ouvre le flux que si l'onglet est visible ; onglet caché, flux fermé. Flux coupé (réseau) : relève
  toutes les 5 s comme avant et nouvel essai de flux 30 s plus tard. Navigateur sans flux : relève comme avant.
- Les modifications sont cherchées depuis le regard précédent, pour ne pas renvoyer sans fin la même.
- Coût : une fonction serveur ouverte par conversation affichée, deux lectures en base toutes les 2 s (la relève en
  faisait autant toutes les 5 s, depuis le navigateur). Pas de service extérieur, aucune migration.
- Vérifié : 465 tests sur 465 (10 nouveaux, boucle testée avec un faux temps) ; types ; compilation ; démo locale sur
  base jetable : message ajouté en base reçu par le flux (curl), puis affiché dans la page ouverte en moins de 3 s
  sans relève, et une modification affichée avec « modifié ».

## Lot 27 : attestations et documents à signer (10/12/2026)

- L'original fait signer « contrats, avenants, attestations » à partir de modèles. Planificator signait déjà le contrat et les avenants (lots 10 et 13) ; il fait maintenant signer aussi des attestations.
- Fiche salarié, carte « Contrat de travail » : nouveau lien « Faire signer une attestation ». Le responsable choisit un modèle (remise de matériel, règlement intérieur, consignes de sécurité, charte informatique, texte libre). Le titre et le texte se remplissent avec le nom, le poste, l'entreprise et la date du jour ; ce qui est entre crochets est à compléter. Tout reste modifiable avant l'envoi. Les modèles sont rédigés pour Planificator.
- Une attestation porte son texte seul, sans les termes du contrat. Elle reste signable, puis signée, même si le contrat change ensuite. Le contrat et les avenants deviennent toujours « à refaire » dans ce cas.
- Une demande en attente au plus pour le contrat ou un avenant, et une au plus pour une attestation, par contrat. C'est vérifié par le service et par deux index uniques en base.
- « Mon contrat » et le PDF signé n'affichent pas de section « Termes » pour une attestation. Le journal parle de « Signature (contrat, avenant ou attestation) ».
- Migration `20261225090000_hr_signature_attestation` : une valeur `ATTESTATION` ajoutée à l'énumération, et l'index « une demande en attente » remplacé par deux. Additive : aucune ligne modifiée.
- Contrôles : 475 tests purs, 4 tests sur base jetable (lot 27) et les 15 du lot 10 ; types et compilation OK. Démo locale : envoi du modèle « Règlement intérieur », contrat passé de 35 h à 39 h, signature par la salariée, PDF lu (pas de section « Termes »).
- Reste partiel : pas de certificat de signature qualifiée.

## Lot 28 : page des signatures (10/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. La ligne « Signature électronique » reste partielle : il manque
toujours un certificat qualifié ou un prestataire de signature. Ce lot reprend l'écran S17 et le parcours F08 de la
recon (choisir le modèle et le salarié, envoyer, suivre le refus, relancer).

- Nouvel onglet « Signatures » du planning horaire (`/planning-horaire/signatures`), réservé aux administrateurs du
  module : toutes les demandes de signature de la société (contrats, avenants, attestations), 500 au plus, les plus
  récentes d'abord ; filtres Toutes / En attente / Signées / Refusées / Retirées avec leurs compteurs.
- Envoi depuis la page : salarié actif (contrat en cours, sinon le plus récent), nature, modèle d'attestation rempli
  avec la fiche ; même action et mêmes contrôles que depuis la fiche du salarié.
- Relance d'une demande en attente : notification « Rappel : document à signer » au salarié (sans contenu du document),
  trace au journal ; une relance au plus par 24 heures et par document (ligne verrouillée) ; refusée pour un salarié
  inactif, une autre société ou un document adressé à soi-même.
- Suivi : « en attente depuis N jours », signalé à partir de 7 jours ; date de la dernière relance ; signature, refus
  et motif, retrait ; PDF du document signé ; lien vers la fiche.
- Le responsable prévenu d'une signature ou d'un refus arrive désormais sur cette page (avant : page Contrats).
- Pas de modification de la base : la dernière relance est lue dans le journal (HistoryLog).
- Vérifié : 486 tests sur 486 ; sur base jetable 6 tests pour ce lot, plus les suites des lots 27 (4) et 10 (15) ;
  types ; compilation ; démo locale (relance, signalement à 9 jours, envoi d'une attestation à un autre salarié,
  notifications en base).
- Limites dites : relance dans l'application seulement, sans e-mail ; pas de date limite de signature (document
  « expiré ») : seulement le signalement après 7 jours.

## Lot 29 : date limite de signature (10/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Dernier cas limite du parcours F08 de la recon : le document
expiré. La ligne « Signature électronique » reste partielle (pas de certificat qualifié ni de prestataire).

- Champ facultatif « À signer au plus tard le » dans les trois formulaires d'envoi (page des signatures, contrat ou
  avenant et attestation depuis la fiche) : de aujourd'hui à un an plus tard, jour de la société (fuseau des réglages).
- Le dernier jour est inclus. Le lendemain, la demande est « Délai dépassé » : le salarié ne peut plus signer (le refus
  reste possible) et voit pourquoi dans « Mon contrat » ; le responsable ne peut plus relancer.
- Renvoyer le même type de document retire d'elle-même l'ancienne demande au délai dépassé, avec une trace au journal ;
  une demande encore dans les délais bloque toujours un nouvel envoi.
- Date et état affichés sur la page des signatures, la fiche du salarié, la page Contrats et « Mon contrat ».
- Migration additive `20261228090000_hr_signature_due_date` : une colonne `dueDate` (DATE) facultative, vide partout.
- Vérifié : 493 tests sur 493 ; sur base jetable 4 tests pour ce lot (dont le passage de minuit à Paris), plus les
  suites des lots 28 (6), 27 (4) et 10 (15) ; types ; compilation ; démo locale (côté salarié : signature masquée après
  le délai ; côté responsable : badge, relance masquée, renvoi qui retire l'ancienne demande).
- Limites dites : aucun rappel automatique avant l'échéance ; pas d'e-mail.
## Lot 30 : e-mail pour un document à signer (10/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Comble la limite dite aux lots 28 et 29 (« relance dans
l'application seulement, sans e-mail »). Branche partie de main : indépendante du lot 29.

- Quand le responsable envoie un document à signer ou relance le salarié, celui-ci reçoit aussi un e-mail, en plus de
  la notification dans l'application. Le message donne le nom de la société et le lien vers « Mon contrat » ; il ne
  contient ni le document, ni son titre, ni le nom du salarié.
- Envoi par le compte Resend existant, avec l'expéditeur vérifié de Planificator et une clé d'idempotence (une par
  demande, une par relance). L'envoi a lieu après l'enregistrement : un échec n'annule rien, le responsable voit
  « L'e-mail n'a pas pu partir : la notification dans l'application reste. »
- Jamais d'e-mail au responsable lui-même, à un salarié inactif, pour une demande close ou d'une autre société. Lien
  https exigé. Un envoi réussi est tracé au journal sans donnée personnelle.
- Interrupteur `HR_SIGNATURE_MAIL_ENABLED`, éteint par défaut : rien ne change en production tant qu'il n'est pas mis
  à `true` sur Vercel. Pas de migration.
- Vérifié : 495 tests sur 495 ; sur base jetable 4 tests pour ce lot (transport factice, aucun envoi réel), plus les
  suites des lots 28 (6), 27 (4) et 10 (15) ; types ; compilation.
- Limites dites : pas de démo d'un vrai e-mail (impossible en local) ; pas d'e-mail pour un document signé ou refusé
  côté responsable ; pas de rappel automatique avant une date limite.

## Lot 31 : e-mail au responsable après la réponse du salarié (10/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Comble la limite dite au lot 30. Branche partie de main,
indépendante du lot 29.

- Quand le salarié signe ou refuse un document, le responsable qui l'a envoyé reçoit aussi un e-mail, en plus de la
  notification dans l'application : nom de la société, issue (signé ou refusé) et lien vers la page « Signatures ».
  Ni le nom du salarié, ni le document, ni le motif du refus.
- Seulement pour la réponse du salarié de la session, et si le responsable est encore administrateur actif de la
  société et n'est pas le salarié lui-même. Une clé d'idempotence par demande (une seule réponse possible).
- Envoi après l'enregistrement de la réponse, jamais bloquant ; le message affiché au salarié ne change pas.
- Même interrupteur que le lot 30 (`HR_SIGNATURE_MAIL_ENABLED`, éteint par défaut). Pas de migration.
- Vérifié : 500 tests sur 500 ; sur base jetable 4 tests pour ce lot (transport factice), plus les lots 30 (4), 28 (6)
  et 10 (15) ; types ; compilation.
- Limites dites : pas de démo d'un vrai e-mail (impossible en local).

## Lot 32 : notes de frais validées reprises dans la pré-paie (11/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Parcours F09 de la recon (« repris dans l'export ») : jusqu'ici
la colonne « Frais » de la pré-paie ne se remplissait qu'à la main, même pour une note de frais déjà validée.

- Sur une période ouverte, la pré-paie annonce les notes de frais validées du mois pas encore reprises (nombre et
  total) et propose « Reprendre en « Frais » ». Chaque note devient une variable « Frais » du salarié, visible et
  supprimable comme une saisie, puis part dans l'export avec les autres frais.
- Seulement les notes VALIDÉES, datées du mois, de salariés actifs de la société. Jamais d'office : bouton du
  responsable. Jamais deux fois : la variable porte la référence de sa note ; la supprimer libère la note.
- Sous le verrou de la période ouverte (période clôturée refusée) ; journal minimal sans salarié ni montant. Montant
  invalide (nul ou négatif) mis de côté et signalé. Drapeau des heures RH (HR_PAYROLL_ENABLED). Pas de migration.
- Vérifié : 505 tests sur 505 ; sur base jetable 4 tests pour ce lot, plus les suites existantes de la pré-paie (10) et
  de la paie RH (14) ; types ; compilation ; démo locale (2 notes validées reprises, la note en attente laissée).
- Limites dites : la référence de la note est portée par le libellé (pas de lien en base) ; une note modifiée après
  reprise n'est pas mise à jour (supprimer puis reprendre).

## Lot 33 : créneau placé hors des disponibilités signalé dans le planning (11/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Cas limite du parcours F03 de la recon (planifier une équipe) :
jusqu'ici les disponibilités déclarées ne servaient qu'au classement des remplaçants ; un responsable pouvait placer
un créneau en dehors sans rien voir.

- Dans le planning de la semaine, un créneau qui sort des plages déclarées par le salarié porte « Hors disponibilités »,
  et un bandeau sous le tableau compte ces créneaux, avec un lien vers la page des disponibilités.
- Information seule : rien n'est refusé ni bloqué. Un salarié qui n'a rien déclaré n'est jamais signalé. Créneau de
  nuit : les deux jours doivent être couverts (même règle que les suggestions de remplaçants) ; pause comprise.
- Plages lues pour les seuls salariés affichés, dans la société de la session. Drapeau du confort (HR_COMFORT_ENABLED).
  Pas de migration.
- Vérifié : 507 tests sur 507 ; sur base jetable 1 test pour ce lot plus la suite existante du confort (20) ; types ;
  compilation ; démo locale (un créneau du soir signalé, salarié sans disponibilité non signalé).
- Limite dite : pas d'alerte au moment de l'ajout du créneau, seulement dans la vue de la semaine.

## Lot 34 : durées maximales et repos quotidien signalés dans le planning (11/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Cas limite « dépassement d'heures » du parcours F03 de la
recon (planifier une équipe) : le planning montrait l'écart avec le contrat, mais rien sur les limites légales.

- Dans le planning de la semaine, un créneau porte « Journée de plus de 10 h » quand le salarié dépasse 10 h de travail
  ce jour-là (pause déduite), et « Repos de moins de 11 h » quand il commence moins de 11 h après la fin de la journée
  précédente. La colonne de la semaine porte « Plus de 48 h ». Un bandeau rouge sous le tableau résume le tout.
- Le repos du lundi tient compte des créneaux du dimanche soir (lus pour les seuls salariés affichés, dans la société de
  la session). Journée coupée le même jour : pas un repos quotidien. Créneau de nuit : repos compté depuis sa vraie fin.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration.
- Vérifié : 524 tests sur 524 ; sur base jetable 1 test pour ce lot, plus les suites des lots 33, 12, 8 et du planning ;
  types ; compilation ; démo locale (journée de 11 h, repos de 8 h 30 après un dimanche soir, semaine de 54 h).
- Limites dites : pas de dérogation par accord ou convention (12 h par jour, repos réduit), pas de moyenne de 44 h sur
  12 semaines, pas de repos hebdomadaire de 35 h, pas de règle propre aux salariés mineurs ; pas d'alerte au moment de
  l'ajout du créneau, seulement dans la vue de la semaine.

## Lot 35 : repos hebdomadaire et septième jour signalés dans le planning (11/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 34, même cas limite « dépassement d'heures » du
parcours F03 : il manquait le repos hebdomadaire.

- Colonne de la semaine : « Pas de repos de 35 h » quand le salarié n'a aucune période de 35 h d'affilée sans travail
  entre le lundi 0 h et le lundi suivant 0 h (heure de la société) ; « 7 jours travaillés » quand il a un créneau
  chacun des 7 jours. Le bandeau rouge du lot 34 compte aussi ces salariés.
- Un créneau de nuit du dimanche d'avant qui déborde sur le lundi occupe ce temps (lecture déjà bornée du lot 34).
  Seuls les salariés qui ont un créneau dans la semaine sont regardés.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration.
- Vérifié : 536 tests sur 536 ; sur base jetable 1 test pour ce lot, plus les suites du lot 34 et du planning ; types ;
  compilation ; démo locale (un salarié 7 jours sur 7, un autre du lundi au samedi 8 h – 20 h).
- Limites dites : le repos est cherché dans la semaine civile seulement (un repos à cheval sur deux semaines n'est pas
  compté en entier) ; pas de dérogation (travail du dimanche autorisé, repos par roulement, jeunes travailleurs) ;
  alerte dans la vue de la semaine seulement.

## Lot 36 : 44 h en moyenne sur 12 semaines signalées dans le planning (11/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 et 35 : il manquait la durée moyenne.

- Colonne de la semaine : « Moyenne au-delà de 44 h sur 12 semaines » quand les heures planifiées du salarié sur la
  semaine affichée et les 11 précédentes dépassent 528 h (moyenne au survol). Une semaine sans créneau compte pour 0 h.
  Le bandeau rouge compte aussi ces salariés.
- Les totaux sont lus en une requête groupée, bornée à la société et aux salariés affichés, à l'heure de la société
  (changement d'heure compris) ; pause déduite. Seuls les salariés qui ont un créneau dans la semaine affichée sont
  regardés.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration.
- Vérifié : 549 tests sur 549 ; sur base jetable 1 test pour ce lot, plus les suites des lots 35 et 34 et du planning ;
  types ; compilation ; démo locale (salariée à 47 h cette semaine, au-delà de 44 h en moyenne sur 12 semaines).
- Limites dites : seule la période de 12 semaines qui finit avec la semaine affichée est vérifiée (pas toutes les
  périodes glissantes) ; heures planifiées, pas pointées ; congés et absences comptés pour 0 h ; pas de dérogation
  (46 h par accord, décret de branche).

## Lot 37 : temps partiel au-delà du plafond ou porté à 35 h signalé dans le planning (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 à 36 : le planning disait « +X » sur un
temps partiel sans dire si la limite était franchie.

- Colonne de la semaine : « Complémentaires au-delà du plafond » quand les heures planifiées dépassent le contrat de
  plus d'un dixième de sa durée, ou d'un tiers si la société l'a réglé ainsi (lot 23) ; le plafond s'affiche au
  survol. « Temps partiel à 35 h ou plus » quand un contrat de moins de 35 h est planifié 35 h ou plus.
- Le bandeau rouge compte aussi ces salariés. Contrat lu de la même façon que pour la ligne (« sur 20 h »).
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration ni de
  nouvelle requête (règles de la société déjà lues ailleurs).
- Vérifié : 558 tests sur 558 ; types ; compilation ; démo locale (contrat de 20 h planifié 23 h : au-delà du plafond de 2 h ; contrat de 34 h planifié 35 h : signalé).
- Limites dites : semaine par semaine (pas de moyenne sur le mois ou l'année pour les temps partiels aménagés) ;
  heures planifiées, pas pointées ; avenant de complément d'heures non pris en compte.

## Lot 38 : pause de 20 min dès 6 h signalée dans le planning (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 à 37 (limites légales dans le planning).

- Sur le créneau : « Sans pause de 20 min » quand le salarié travaille 6 h ou plus d'affilée sans pause saisie de
  20 min (L3121-16). Deux créneaux séparés de 20 min ou plus comptent comme une pause (journée coupée) ; séparés de
  moins, ils forment un seul bloc. Le bandeau rouge compte ces créneaux.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration ni de
  nouvelle requête.
- Vérifié : 565 tests sur 565 ; types ; compilation ; démo locale (7 h sans pause : signalé ; 7 h avec 30 min : non ; journée coupée de 10 min : signalée ; coupée d'1 h : non).
- Limites dites : l'heure de la pause dans le créneau n'est pas connue (une pause saisie de 20 min suffit) ; pas de
  règle propre aux jeunes de moins de 18 ans (30 min dès 4 h 30), l'âge n'étant pas saisi.

## Lot 39 : travail de nuit signalé dans le planning (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 à 38 (limites légales dans le planning).

- Colonne de la semaine : « Travailleur de nuit » quand le salarié a au moins 3 h dans la plage de nuit de la société
  (réglée au lot 24, 21 h – 6 h par défaut) au moins 2 jours de la semaine affichée (L3122-5).
- Sur le créneau : « Plus de 8 h (travail de nuit) » quand ce salarié dépasse 8 h de travail sur un jour (L3122-6),
  jour où commence le créneau. Le bandeau rouge compte ces créneaux.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration ni de
  nouvelle requête (règles de la société déjà lues au lot 37).
- Au passage : le test du lot 29 exigeait que sa migration soit la dernière du dossier ; une migration des logements
  arrivée depuis sur main le faisait échouer. Il vérifie maintenant qu'elle est présente.
- Vérifié : 573 tests sur 573 ; types ; compilation ; démo locale (trois nuits dont une de 9 h : travailleur de nuit et nuit de 9 h signalés ; journée de 9 h d'un salarié de jour : rien).
- Limites dites : la qualité de travailleur de nuit est jugée sur la seule semaine affichée (pas sur l'horaire habituel
  ni sur 270 h par an) ; pas de dérogation (12 h par accord) ; heures de nuit pause comprise, changement d'heure ignoré.

## Lot 40 : coupures d'un temps partiel signalées dans le planning (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 à 39 (limites légales dans le planning).

- Sur le créneau : « Coupure non conforme » quand un salarié à temps partiel (contrat de moins de 35 h) a, sur un même
  jour, plus d'une coupure entre ses créneaux ou une coupure de plus de 2 h (L3123-30). Tous les créneaux du jour sont
  signalés ; le bandeau rouge les compte. La pause saisie dans un créneau n'est pas une coupure.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration ni de
  nouvelle requête.
- Vérifié : 580 tests sur 580 ; types ; compilation ; démo locale (coupure de 3 h et deux coupures dans la journée : signalées ; coupure d'1 h : non ; temps plein coupé 3 h : rien).
- Limites dites : pas de dérogation par accord de branche (coupure plus longue contre contreparties) ; jour où
  commence le créneau.

## Lot 41 : temps partiel de moins de 24 h et 1er mai dans le planning (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 34 à 40 (limites légales dans le planning).

- Sur la ligne du salarié : repère neutre « Contrat de moins de 24 h » pour un temps partiel sous 24 h par semaine
  (L3123-27). Ce n'est pas une alerte : la durée est permise sur demande écrite et motivée du salarié ou par accord de
  branche (L3123-7).
- Sur le créneau : « 1er mai travaillé » quand il commence un 1er mai (jour chômé, L3133-4 ; payé double s'il est
  travaillé, L3133-6) ; le bandeau rouge les compte.
- Information seule : rien n'est refusé ni bloqué. Drapeau du confort (HR_COMFORT_ENABLED). Pas de migration ni de
  nouvelle requête.
- Vérifié : 585 tests sur 585 ; types ; compilation ; démo locale (semaine du 27 avril 2026 : les deux créneaux du 1er mai signalés ; contrat de 20 h repéré ; contrat de 35 h sans repère).
- Limites dites : la majoration du 1er mai n'est pas ajoutée au rapport d'heures ni à l'export de paie ; pas de
  liste des activités qui ne peuvent pas s'interrompre ; jour où commence le créneau.

## Lot 42 : heures du 1er mai dans le rapport d'heures (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 41.

- Rapport d'heures : sous la colonne « Férié », la ligne « 1er mai : … » (en rouge) quand le salarié a des créneaux qui
  commencent un 1er mai ; ces heures sont payées double si elles sont travaillées (L3133-6). Comptées même si la
  société n'a pas retenu le 1er mai dans ses jours fériés.
- Classeur Excel : nouvelle colonne « Heures du 1er mai (payé double) », juste après « Heures un jour férié » ; la note
  du haut le dit.
- Pas de migration ni de nouvelle requête.
- Vérifié : 590 tests sur 590 ; types ; compilation ; démo locale (mai 2026 : 7h00 de 1er mai sur 14h00 fériées pour un salarié qui travaille aussi le 8 mai ; 4h00 pour un temps partiel).
- Limite dite : la pré-paie et son export ne portent pas encore ces heures à part (elles restent dans les heures de
  jour férié si le 1er mai est retenu).

## Lot 43 : heures du 1er mai dans la pré-paie (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 41 et 42.

- Détail des heures de la période de pré-paie : sous la colonne des heures de jour férié, la ligne rouge « 1er mai : … »
  quand le salarié a pointé un 1er mai (payé double, L3133-6), même si la société n'a pas retenu ce jour comme férié.
- Le chiffre est gardé dans le détail de la période (champ facultatif, présent seulement s'il y en a) : le détail des
  autres mois et des périodes déjà clôturées ne change pas.
- Pas de migration ni de nouvelle requête.
- Vérifié : 595 tests sur 595 ; types ; compilation ; démo locale (pré-paie de mai 2026 : 7,00 h de 1er mai pour un salarié, 4,00 h pour un temps partiel).
- Limite dite : pas encore d'élément « 1er mai » dans l'export pour le logiciel de paie. La liste des éléments est
  contrôlée en base : l'ajouter demande une migration (à décider).

## Lot 44 : heures du dimanche dans le rapport d'heures (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22.

- Rapport d'heures : nouvelle colonne « Dim. » (avec son total) dans « Total prévu » : heures des créneaux qui
  commencent un dimanche, déjà comptées dans le total, pour la majoration que prévoit la convention ou le contrat.
- Classeur Excel : colonne « Heures du dimanche » juste après « Heures de nuit » ; la note du haut le dit.
- Pas de migration ni de nouvelle requête. Pas de taux de majoration du dimanche (il dépend de la convention).
- Vérifié : 618 tests sur 618 ; types ; compilation ; démo locale (décembre 2026 : 9h00 de dimanche sur 13h00 pour un salarié ; rien pour un salarié qui ne travaille pas le dimanche).
- Limites dites : pas encore dans la pré-paie ni dans l'export de paie ; jour où commence le créneau.

## Lot 45 : heures du dimanche dans la pré-paie (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 44.

- Détail des heures de la période de pré-paie : sous la colonne des heures de nuit, la ligne « Dimanche : … » quand le
  salarié a pointé un dimanche (jour de travail = jour de l'arrivée), pour la majoration prévue par la convention ou
  le contrat.
- Chiffre gardé dans le détail de la période seulement s'il y en a : les autres périodes ne changent pas.
- Pas de migration ni de nouvelle requête.
- Vérifié : 622 tests sur 622 ; types ; compilation ; démo locale (pré-paie de décembre 2026 : 9,00 h de dimanche pour un salarié ; rien pour un salarié qui ne pointe pas le dimanche).
- Limite dite : pas d'élément « dimanche » dans l'export pour le logiciel de paie (liste contrôlée en base : il faut
  une migration, comme pour le 1er mai).

## Lot 46 : contingent annuel d'heures supplémentaires (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22.

- Rapport d'heures : sous les heures supplémentaires du mois, « Année : … / 220 h » = heures supplémentaires depuis le
  1er janvier (semaines entières terminées jusqu'à la fin du mois affiché), en rouge au-delà du contingent légal de
  220 h (au-delà : contrepartie obligatoire en repos).
- Classeur Excel : colonne « Heures supplémentaires depuis le 1er janvier » juste après « Heures supplémentaires ».
- Une requête de plus (créneaux de l'année des salariés du rapport). Pas de migration.
- Vérifié : 628 tests sur 628 ; types ; compilation ; démo locale (décembre 2026 : 510 h depuis le 1er janvier pour un salarié à 45 h par semaine, en rouge ; 65 h pour une salariée, en gris).
- Limites dites : 220 h fixe (pas encore de réglage du contingent de la convention) ; calcul sur le planning prévu,
  comme le reste du rapport.

## Lot 47 : contingent annuel dans la pré-paie (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 46.

- Détail des heures de la période : sous les heures à 50 %, « Année : … / 220 » = heures supplémentaires pointées
  depuis le 1er janvier (somme des parts à 25 % et 50 % des mois de l'année jusqu'à celui de la période), en rouge
  au-delà du contingent légal de 220 h.
- Les pointages sont lus depuis la semaine du 1er janvier (au lieu de la première semaine du mois) quand le lot paie
  est allumé ; le calcul du mois ne change pas.
- Chiffre gardé dans le détail seulement s'il y en a. Pas de migration.
- Vérifié : 633 tests sur 633 ; types ; compilation ; démo locale (pré-paie de novembre 2026 : 705 h depuis le 1er janvier pour un salarié à 50 h pointées par semaine, en rouge ; 60 h pour une autre, en gris).
- Limites dites : 220 h fixe ; pas d'élément à part dans l'export pour le logiciel de paie.

## Lot 48 : contrepartie obligatoire en repos (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 46.

- Rapport d'heures : sous « Année : … / 220 h », « Repos dû : … » quand le salarié dépasse le contingent annuel :
  50 % des heures en plus jusqu'à 20 salariés, 100 % au-delà (règle légale par défaut).
- Effectif = salariés actifs de la société (une requête de comptage en plus).
- Classeur Excel : colonne « Repos obligatoire dû (au-delà du contingent) ». Pas de migration.
- Vérifié : 639 tests sur 639 ; types ; compilation ; démo locale (décembre 2026, 4 salariés : 510 h dans l'année, soit 290 h au-delà du contingent et 145 h de repos dû ; rien pour une salariée à 65 h).
- Limites dites : repos dû cumulé sur l'année, pas encore décompté des repos déjà pris ; effectif du jour, pas
  l'effectif moyen ; calcul sur le planning prévu.

## Lot 49 : repos obligatoire dû dans la pré-paie (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 47 et 48.

- Détail des heures de la période : sous « Année : … / 220 », « Repos dû : … » quand les heures supplémentaires
  pointées de l'année dépassent le contingent (50 % jusqu'à 20 salariés, 100 % au-delà, même règle que le rapport).
- Effectif compté seulement s'il y a des heures supplémentaires dans l'année. Pas de migration.
- Vérifié : 643 tests sur 643 ; types ; compilation ; démo locale (pré-paie de novembre 2026, 4 salariés : 705 h pointées dans l'année, 242,50 h de repos dû ; rien pour une salariée à 60 h).
- Limites dites : repos déjà pris non déduits ; pas d'élément à part dans l'export pour le logiciel de paie.

## Lot 50 : repos déjà pris déduits du repos dû (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 48.

- Rapport d'heures : sous « Repos dû », « pris … · reste … » = repos compensateurs validés depuis le 1er janvier et
  repos encore à donner (jamais négatif).
- Conversion : jours décomptés du lundi au vendredi (fériés exclus, demi-journées comprises) × durée hebdomadaire du
  contrat ÷ 5 (7 h sans contrat).
- Classeur Excel : colonne « Repos compensateur pris depuis le 1er janvier ». Une requête de plus, seulement pour les
  salariés qui doivent du repos. Pas de migration.
- Vérifié : 650 tests sur 650 ; types ; compilation ; démo locale (décembre 2026 : 145 h de repos dû, 5 jours de repos compensateur validés = 35 h pris, reste 110 h ; une demande en attente n'est pas comptée).
- Limites dites : pas encore dans la pré-paie ; tous les repos compensateurs sont comptés (pas de distinction avec le
  repos de remplacement des heures supplémentaires).

## Lot 51 : repos pris et reste dans la pré-paie (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite des lots 49 et 50.

- Détail des heures de la période : sous « Repos dû », « pris … · reste … » = repos compensateurs validés depuis le
  1er janvier jusqu'au dernier jour du mois, et repos encore à donner (même conversion que le rapport, lot 50).
- Requête des repos seulement pour les salariés qui doivent du repos. Pas de migration.
- Vérifié : 653 tests sur 653 ; types ; compilation ; démo locale (pré-paie de novembre 2026 : 242,50 h de repos dû, 5 jours validés en septembre = 35 h pris, reste 207,50 h ; un repos de décembre n'est pas compté).
- Limite dite : pas d'élément à part dans l'export pour le logiciel de paie.

## Lot 52 : contingent annuel au planning de la semaine (13/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 46.

- Planning de la semaine : sur la ligne du salarié, repère rouge « Contingent annuel dépassé (…) » quand ses heures
  supplémentaires prévues depuis le 1er janvier, semaine affichée comprise, dépassent 220 h. Information seule, comme
  les autres repères (lot confort allumé).
- Deux requêtes de plus (créneaux de l'année et contrats des salariés affichés). Pas de migration.
- Vérifié : 656 tests sur 656 ; types ; compilation ; démo locale (semaine du 7 décembre 2026 : Jean, 10 h de plus par semaine depuis janvier, « Contingent annuel dépassé (490h00) » ; Marie, 5 h cette semaine seulement, pas de repère).
- Limite dite : 220 h fixe.

## Lot 53 : contingent annuel réglable (14/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite des lots 46 à 52 (220 h fixe).

- Réglages de la pré-paie : champ « Contingent annuel d'heures supplémentaires (h) », de 50 à 600 h ; vide ou 220 = règle
  légale. Appliqué au rapport (« Année : … / N h », repos dû), à la pré-paie (contingent gardé dans le détail ; les périodes
  plus anciennes restent sur 220 h) et au planning de la semaine.
- **Migration** `20270101090000_hr_hours_annual_quota` : une colonne facultative sur `hr_hours_rules`, bornée en base.
  À passer sur Neon avant la fusion, sur accord de Nizar.
- Vérifié : 663 tests sur 663 ; types ; compilation ; démo locale (migration passée sur une base vide ; 700 h refusé par la base ; contingent 300 h : Jean 255 h sans alerte, Marie 510 h en rouge avec 105 h de repos dû ; 250 h enregistré depuis le formulaire et relu).
- Hors lot, déjà en échec sur main avant ce lot : `tests/marketing-shop/lot-i-static.test.ts` et
  `tests/payroll-prep/migration.test.ts` (un test chacun).
## Lot 54 : détail des heures en CSV (14/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Indépendant du lot 53 (en attente de sa migration).

- Pré-paie, page d'une période : lien « Détail des heures (CSV) » à côté de l'export pour le logiciel de paie
  (`?format=detail`, lot paie allumé). Une ligne par salarié : heures normales, complémentaires (dont 25 %),
  supplémentaires à 25 et 50 %, nuit, jour férié (dont 1er mai), dimanche, heures supplémentaires depuis le 1er janvier,
  repos obligatoire dû, pris et restant, acomptes. Donne au cabinet ce qui n'a pas d'élément dans l'export de paie.
- Même format que l'export des variables (« ; », CRLF, BOM, cellules neutralisées). Période sans détail des heures :
  cellules vides. Instantané altéré : 409 comme les autres exports. Pas de migration.
- Vérifié : 663 tests sur 663 ; types ; compilation ; démo locale (pré-paie de novembre 2026 : fichier detail-heures-2026-11-PROVISOIRE.csv ; Jean 714 h depuis janvier, 247 h de repos dû, 35 h pris, 212 h restant, 9 h un dimanche ; format inconnu = 404). Les 3 échecs de tests/payroll-prep existaient déjà sur main.

## Lot 55 : créneau hors disponibilités signalé dès son enregistrement (14/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite au lot 33 (« pas d'alerte au moment de
l'ajout du créneau, seulement dans la vue de la semaine »).

- Ajout ou modification d'un créneau qui sort des plages déclarées par le salarié : le message devient « Créneau
  ajouté. Attention : ce créneau sort des disponibilités déclarées par le salarié. » Information seule, rien n'est
  refusé ; même règle que le repère « Hors disponibilités » de la semaine (salarié sans déclaration jamais signalé).
- Lot confort allumé (HR_COMFORT_ENABLED). Lecture faite après l'enregistrement ; si elle échoue, le message reste
  celui de l'enregistrement réussi. Pas de migration.
- Vérifié : 677 tests sur 677 ; types ; compilation ; démo locale (Jean disponible lundi 8 h – 17 h : créneau 15 h – 21 h
  averti ; mardi 9 h – 12 h, message simple).

## Lot 56 : limites légales dites dès l'enregistrement du créneau (14/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Suite du lot 55 : les limites des lots 34, 35 et 38 n'étaient
signalées que dans la vue de la semaine.

- Ajout ou modification d'un créneau : le message de réussite ajoute « Limites légales : … » quand ce créneau touche
  une limite : plus de 10 h ce jour, moins de 11 h de repos (avant ce créneau ou avant le suivant du salarié), pas de
  pause de 20 min dès 6 h, plus de 48 h sur la semaine, 7 jours sur 7, pas de repos de 35 h. Information seule.
- Mêmes règles que les repères de la semaine, calculées sur la semaine du seul salarié (société de la session). Lot
  confort allumé ; lecture après l'enregistrement, sans effet sur lui si elle échoue. Pas de migration.
- Vérifié : 686 tests sur 686 ; types ; compilation ; démo locale (Jean, mardi 6 h – 12 h ; ajout lundi 14 h – 23 h sans
  pause : « moins de 11 h de repos ; pas de pause de 20 min », comme les repères de la semaine).
- Limite dite : la moyenne de 44 h sur 12 semaines, le travail de nuit et le temps partiel restent signalés dans la
  vue de la semaine seulement ; un créneau du dimanche n'est pas comparé au lundi de la semaine suivante (levé au lot 57).

## Lot 57 : repos jusqu'au lundi suivant et moyenne sur 12 semaines dès l'enregistrement (14/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève deux limites dites au lot 56.

- Ajout ou modification d'un créneau du dimanche : comparé au premier créneau du salarié le lundi suivant ; « moins de
  11 h de repos » si le repos depuis la fin de la journée du dimanche est trop court.
- Même message : « plus de 44 h en moyenne sur 12 semaines » quand la semaine du créneau et les 11 précédentes
  dépassent cette moyenne (même calcul que la vue de la semaine, lot 36).
- Lecture seule après l'enregistrement, bornée à la société de la session et au seul salarié ; lot confort allumé ;
  sans effet sur l'enregistrement si elle échoue. Pas de migration.
- Vérifié : 694 tests sur 694 ; types ; compilation ; démo locale (Jean, lundi 21 décembre 6 h – 12 h et 50 h par
  semaine depuis fin septembre ; ajout dimanche 14 h – 23 h : « moins de 11 h de repos ; plus de 44 h en moyenne sur
  12 semaines »).
- Limite dite : le travail de nuit et le temps partiel restent signalés dans la vue de la semaine seulement.

## Lot 58 : nuit, temps partiel et 1er mai dits dès l'enregistrement du créneau (15/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la dernière limite dite au lot 57.

- Ajout ou modification d'un créneau : le message « Limites légales : … » ajoute, comme les repères de la semaine
  (lots 37, 39, 40 et 41) : plus de 8 h ce jour pour un travailleur de nuit (plage de nuit de la société), plafond des
  heures complémentaires dépassé, temps partiel planifié 35 h ou plus, coupure de temps partiel hors règle, 1er mai.
- Contrat du seul salarié en vigueur dans la semaine, règles de la société ; lecture seule après l'enregistrement,
  sans effet sur lui si elle échoue ; lot confort allumé. Pas de migration.
- Message de réussite tenu sous 300 caractères (limite du bandeau) : au-delà, coupé à la dernière limite entière et
  fini par « … ».
- Vérifié : 706 tests sur 706 ; types ; compilation ; démo locale (Jean, contrat de 24 h, lundi 20 h – minuit, mardi
  8 h – 10 h ; ajout mardi 14 h – minuit : « plus de 10 h ce jour ; plus de 8 h ce jour pour un travailleur de nuit ;
  coupure de temps partiel hors règle », comme les repères de la semaine).
- Limite dite : le contrat de moins de 24 h reste un repère de la ligne du salarié, pas une alerte du message.

## Lot 59 : repos de 35 h à cheval sur deux semaines (15/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite au lot 35 (« le repos est cherché dans la
semaine civile seulement »), qui donnait de fausses alertes.

- Vue de la semaine et message d'enregistrement d'un créneau : le repos hebdomadaire est mesuré avec les créneaux des
  35 h qui précèdent et qui suivent la semaine. Un repos à cheval (samedi soir → lundi matin) compte en entier s'il a
  au moins 24 h dans la semaine (le jour de repos) ; sinon il ne compte pas pour cette semaine.
- Exemple : du lundi au samedi 9 h – 17 h, reprise le lundi suivant à 8 h : 39 h de repos, plus d'alerte (avant ce
  lot : 31 h comptées jusqu'au lundi 0 h, « Pas de repos de 35 h »). Reprise à 3 h : 34 h, alerte maintenue.
- Lecture seule, bornée à la société de la session et aux salariés affichés ; lot confort. Pas de migration.
- Vérifié : 715 tests sur 715 ; types ; compilation ; démo locale (les deux cas ci-dessus).
- Limite dite : pas de dérogation (travail du dimanche autorisé, repos par roulement, jeunes travailleurs).

## Lot 60 : dimanche, jours fériés et 1er mai à l'heure près (15/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite aux lots 44 et 45 (« jour où commence le
créneau ») : un créneau de nuit n'était compté dimanche, férié ou 1er mai que s'il commençait ce jour-là.

- Rapport d'heures, classeur Excel et pré-paie : les heures du dimanche, d'un jour férié retenu et du 1er mai sont
  celles qui tombent ce jour-là, à l'heure près ; un créneau (ou un aller-retour pointé) qui passe minuit est coupé à
  minuit, heure de la société, changement d'heure compris. Pause du créneau répartie au prorata.
- Exemples : veille de Noël 20 h – 4 h : 4 h fériées (avant : aucune) ; samedi 22 h – dimanche 6 h : 6 h de dimanche
  (avant : aucune) ; dimanche 23 h – lundi 2 h : 1 h de dimanche (avant : 3 h).
- Le créneau reste rattaché à la période du jour où il commence (total prévu inchangé) : la nuit du 30 avril au 1er mai
  apporte ses heures du 1er mai au rapport d'avril.
- Textes d'aide de l'écran et du classeur mis à jour. Pas de migration ni de nouvelle requête. Les périodes de pré-paie
  déjà clôturées gardent leur détail.
- Vérifié : 727 tests sur 727 (dont 6 anciens tests réécrits pour la nouvelle règle) ; types ; compilation ; démo locale
  (Jean, décembre 2026 : samedi 22 h – dimanche 6 h, veille de Noël 20 h – 4 h, dimanche 23 h – lundi 2 h : « Dim. 7h00 »
  et « Férié 4h00 » ; avant ce lot : 3h00 et rien).
- Limite dite : les repères de la vue de la semaine (1er mai chômé) restent au jour où commence le créneau.

## Lot 61 : nuit du 30 avril au 1er mai signalée au planning (15/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite au lot 60.

- Planning de la semaine (repère « 1er mai travaillé » et bandeau « … le 1er mai, jour chômé ») et message
  d'enregistrement d'un créneau (« 1er mai chômé ») : un créneau commencé le 30 avril qui passe minuit compte aussi,
  dans le fuseau de la société, comme le rapport d'heures depuis le lot 60. Un créneau qui finit à minuit pile, non.
- Lecture seule, lot confort. Pas de migration ni de nouvelle requête.
- Vérifié : 732 tests sur 732 ; types ; compilation ; démo locale (Jean, jeudi 30 avril 2026 22 h – vendredi 1er mai
  4 h : « 1 créneau le 1er mai, jour chômé » et repère « 1er mai travaillé » dans la semaine du 27 avril).

## Lot 62 : travailleur de nuit reconnu sur 12 mois (16/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite au lot 39 (« la qualité de travailleur de
nuit est jugée sur la seule semaine affichée, pas sur 270 h par an »).

- Planning de la semaine (repère « Travailleur de nuit » et « Plus de 8 h (travail de nuit) ») et message
  d'enregistrement d'un créneau : est aussi travailleur de nuit le salarié qui a au moins 270 h dans la plage de nuit
  de la société sur les 12 mois consécutifs qui finissent avec la semaine affichée (L3122-23, règle par défaut).
- Pour un salarié reconnu ainsi, seuls les jours de plus de 8 h qui comprennent du travail de nuit sont signalés (une
  journée de 9 h en plein jour n'est pas une alerte). L'infobulle du repère dit d'où vient la qualité.
- Une requête de plus (créneaux des 12 mois des salariés affichés, ou du seul salarié pour le message). Lecture seule,
  bornée à la société de la session ; lot confort. Pas de migration.
- Vérifié : 741 tests sur 741 ; types ; compilation ; démo locale (semaine du 14 décembre 2026 : Jean, 40 nuits de 9 h
  depuis janvier, une nuit de 9 h cette semaine et une journée de 9 h 30 : « Travailleur de nuit » et « Plus de 8 h
  (travail de nuit) » sur la nuit seulement ; Marie, une seule nuit de 9 h : rien).
- Limite dite : pas d'horaire habituel (seul le planning saisi compte) ; heures de nuit pause comprise.

## Lot 63 : heures de nuit pause déduite et changement d'heure compris (16/12/2026)

Score : 91,7/100 (inchangé) ; indispensables 20 sur 22. Lève la limite dite au lot 39 (« heures de nuit pause
comprise, changement d'heure ignoré »).

- Rapport d'heures et classeur Excel : les heures de nuit d'un créneau sont ses heures dans la plage de nuit, pause
  répartie au prorata (comme le dimanche et les jours fériés au lot 60). Une nuit de 21 h à 6 h avec 1 h de pause
  compte 8 h de nuit (avant : 9 h, plus que le travail du créneau).
- Partout (rapport, pré-paie, repères de la semaine, travailleur de nuit sur 12 mois) : heures réelles, changement
  d'heure compris : la nuit du passage à l'heure d'été compte 8 h de 21 h à 6 h (avant : 9 h), celle du passage à
  l'heure d'hiver 10 h (avant : 9 h).
- Textes d'aide de l'écran et du classeur. Pas de migration ni de nouvelle requête. Les périodes de pré-paie déjà
  clôturées gardent leur détail.
- Vérifié : 749 tests sur 749 (un test de câblage du lot 24 élargi) ; types ; compilation ; démo locale (rapport de mars
  2026, Jean : nuit du 16 mars 21 h – 6 h avec 1 h de pause et nuit du 28 au 29 mars 21 h – 6 h, passage à l'heure
  d'été : « Nuit 16h00 », avant ce lot 18h00).
