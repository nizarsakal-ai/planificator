# Architecture : fonctions RH à ajouter dans Planificator (d'après les fonctions de RH Manager)

Date : 2026-12-08. Décision de Nizar : on complète Planificator, pas d'appli neuve.

## Constat après vérification du code

L'estimation « deux tiers déjà faits » de la reconnaissance était trop optimiste. Planificator est construit autour de la **journée entière** (une équipe sur un chantier pour un jour) ; RH Manager est construit autour de **l'heure** (un créneau de 7h à 12h30 pour un salarié). Conséquences :

| fonction | état dans Planificator |
| --- | --- |
| Salariés, équipes, rôles, séparation par société, notifications, journal | présent |
| Demande et validation d'absence | présent, mais 5 types figés (pas de RTT ni repos compensateur) |
| Pointage téléphone avec position | présent, un seul aller-retour par jour |
| Documents RH, signature, notes de frais | présent |
| Pré-paie (période, clôture figée, export CSV générique) | présent, réservé à une société pilote |
| Contrat du salarié (CDI/CDD, heures hebdo, taux horaire) | **absent** |
| Planning à l'heure, créneau à remplacer | **absent** |
| Disponibilités déclarées | **absent** (seulement calculées) |
| Politique de congés et soldes | **absent** |
| Pointage tablette, pointeuses | **absent** |
| Validation des présences et retards | **absent** |
| Rapport d'heures (normales, nuit, supplémentaires) et export Excel | **absent** |
| Export Silae | **absent** |
| Acomptes sur salaire | **absent** |
| Rappel d'expiration des documents RH | **absent** (existe pour les véhicules, à copier) |
| Import Excel des salariés | **absent** |
| Messagerie instantanée | partiel (fil privé RH par salarié) |
| Essai gratuit, forfaits, paiement de l'abonnement | **absent** — hors de ce chantier |

Taille révisée : **L** (environ un trimestre), découpé en 6 lots livrables séparément.

## Pile technique

Rien de nouveau : on réutilise ce qui est en place.

| couche | choix | pourquoi |
| --- | --- | --- |
| web | Next.js (App Router) + TypeScript, actions serveur | déjà en place |
| base | Postgres Neon + Prisma | déjà en place |
| connexion | NextAuth (`src/auth.ts`) | déjà en place |
| droits | un fichier de garde par module, modèle `src/lib/stock/access.ts` ; entrée dans `src/lib/access/module-catalog.ts` | convention des modules récents |
| menu | `src/lib/navigation/nav-config.ts`, catégorie « rh » | source unique du menu |
| export Excel | `exceljs` | déjà installé |
| tâches planifiées | Vercel Cron + `assertCronBearerAuth` | déjà en place |
| activation | une variable d'activation par lot, éteinte par défaut | convention existante |
| tests | lanceur de tests Node via tsx, dossier `tests/<domaine>/` | convention existante |
| paiement | aucun | hors périmètre |

## Schéma

9 nouvelles tables, 4 tables modifiées, toutes en ajout seul (aucune colonne supprimée). Détail dans `replica/schema-ajouts.prisma` — c'est un brouillon, pas encore une migration.

Règles d'accès : contrôle dans la couche de données, `companyId` pris de la session sur chaque requête, clés étrangères composées `[employeeId, companyId]` comme les modèles récents.

Nouvelles tables : `EmployeeContract`, `Shift`, `EmployeeAvailability`, `TimeclockEvent`, `KioskDevice`, `AttendanceDay`, `LeavePolicy`, `LeaveAdjustment`, `SalaryAdvance`.

Tables modifiées : `Timeclock` (source du pointage), `HrDocument` (date d'expiration), type d'absence (+ RTT, repos compensateur), type de variable de paie (+ acompte).

Contraintes dures :
- Deux créneaux du même salarié ne se chevauchent pas : vérification dans une transaction (Prisma ne sait pas déclarer la contrainte d'exclusion ; elle sera ajoutée en SQL dans la migration).
- Un seul contrat actif par salarié à une date donnée.
- Les soldes de congés ne sont **pas stockés** : ils sont recalculés depuis la politique, le contrat, les absences approuvées et les ajustements manuels. Pas de chiffre qui dérive.
- Argent en centimes entiers, heures en minutes entières.

## Actions et routes

Planificator passe par des actions serveur ; les routes ne servent qu'aux exports, à la tablette et aux tâches planifiées.

| action ou route | fait quoi | qui | parcours |
| --- | --- | --- | --- |
| `upsertContract` | crée ou modifie le contrat d'un salarié | admin | F02 |
| `importEmployees` (aperçu puis validation) | lit un fichier Excel, montre les lignes et erreurs, crée après confirmation | admin | F02 |
| `createShift`, `updateShift`, `deleteShift`, `publishWeek` | planning à l'heure | admin, chef d'équipe (son équipe) | F03 |
| `markShiftToReplace`, `suggestReplacements` | classe les salariés libres : disponibles, non absents, heures restantes au contrat | admin, chef d'équipe | F03 |
| `setMyAvailability` | le salarié déclare ses plages | salarié | F03 |
| `clockIn`, `clockOut` (existants, étendus) | acceptent plusieurs allers-retours et enregistrent la source | salarié | F04 |
| `POST /api/kiosk/punch` | badgeage tablette : jeton de l'appareil + code personnel du salarié | tablette enregistrée | F04 |
| `registerKiosk`, `revokeKiosk`, `setEmployeePin` | gestion des tablettes et des codes | admin | F04 |
| `buildAttendanceDay`, `validateAttendance`, `correctAttendance` | compare créneaux et pointages, calcule retards et absences, validation par le responsable | admin, chef d'équipe | F06 |
| `saveLeavePolicy` | règles par type de congé | admin | F05 |
| `getLeaveBalances`, `addLeaveAdjustment` | soldes calculés, correction manuelle tracée | admin ; salarié pour les siens | F05 |
| `requestAdvance`, `decideAdvance` | acompte sur salaire, repris dans la pré-paie | salarié / admin | F09 |
| `GET /rapports/heures/export` | Excel : heures travaillées, normales, nuit, supplémentaires par salarié | admin | F07 |
| `GET /pre-paie/[periodId]/export?format=silae` | fichier au format d'import Silae | admin | F07 |
| `GET /api/cron/hr-document-reminders` | rappels avant expiration, tous les jours à 6h | tâche planifiée | — |

Appels externes : uniquement des interfaces officielles et publiques. Aucun point d'accès privé de RH Manager n'est utilisé.

## Les points qui piquent

- **Format Silae** : je ne le connais pas de source sûre. Il faut le modèle d'import fourni par Silae ou par votre cabinet comptable (les codes de rubriques dépendent du dossier). Sans ce modèle, je livre l'export Excel et un export « Silae » paramétrable, à valider par le comptable avant usage.
- **Heures supplémentaires et de nuit** : les seuils (35 h, majorations 25 %/50 %, plage de nuit) varient selon la convention collective. Réglables par société, valeurs légales par défaut, mention « à contrôler » sur le rapport.
- **Règles de congés** : ouvrables (2,5 j/mois, plafond 30) ou ouvrés, période du 1er juin, jours fériés. Les 11 jours fériés sont à ajouter (la pré-paie actuelle ne les déduit pas).
- **Fuseau horaire et changement d'heure** : créneaux stockés en UTC, affichés dans le fuseau de la société ; un créneau de nuit à cheval sur deux jours appartient au jour de début.
- **Pointage en double** : un double appui ne doit créer qu'un badgeage (clé d'unicité sur salarié + minute + sens).
- **Tablette partagée** : le jeton de l'appareil est haché en base, le code personnel aussi, avec blocage après plusieurs essais. Pas de position sur tablette.
- **Compatibilité** : le planning par journée (chantiers) reste tel quel. Le planning à l'heure s'y ajoute ; un salarié peut avoir les deux.
- **Pré-paie** : aujourd'hui réservée à une société pilote. L'ouvrir à toutes est une décision à part.
- **Migrations** : appliquées à la main dans Neon avec un script gardé (`docs/runbooks/`), le build échoue si une migration est en attente. Chaque lot = une migration en ajout seul.
- **Pointeuses ZKTeco** : demande un appareil réel pour tester. Repoussé en dernier.
- **RGPD** : positions de pointage et codes personnels sont des données sensibles ; durée de conservation à fixer.

## Ordre de construction

1. **Tranche verticale — contrat + planning à l'heure + rapport d'heures.**
   Écrans S06, S08, S16. Tables `EmployeeContract`, `Shift`. Le salarié a un contrat, on lui pose des créneaux, le rapport sort les heures prévues et pointées, export Excel.
2. **Congés complets.** Écran S10. `LeavePolicy`, `LeaveAdjustment`, nouveaux types d'absence, soldes, jours fériés.
3. **Pointage étendu + présences.** Écrans S11, S13, S14. `TimeclockEvent`, `KioskDevice`, `AttendanceDay` : plusieurs allers-retours, tablette, retards, validation.
4. **Paie préparée.** Écrans S19, S22. `SalaryAdvance`, heures normales/nuit/supplémentaires dans la pré-paie, export Silae.
5. **Confort.** Écrans S05, S09, S21. Import Excel des salariés, disponibilités déclarées, remplacement avec suggestion, rappels d'expiration des documents.
6. **Plus tard.** Messagerie instantanée, pointeuses ZKTeco, essai gratuit et forfaits.

Les corrections issues de l'analyse des avis (`replica-entrepreneur`) viendront après, s'il y a des avis à lire — aucun trouvé pour l'instant.
