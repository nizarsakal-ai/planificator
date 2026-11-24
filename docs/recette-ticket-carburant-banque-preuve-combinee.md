# Preuve combinée — recette ticket carburant × correctif péage et affectation

Date : 24/11/2026. Rejeu sur une copie isolée (worktree git séparée, bases PostgreSQL locales jetables, données
fictives). Ce travail n'a été ni poussé ni déployé ; aucun réglage de production ni aucune donnée réelle n'ont été touchés.

## Composition

| Élément | Origine | SHA local |
|---|---|---|
| Base | `origin/main` | `fe0f5673df6b38f897ef983b2e9262e51f950638` |
| Recette + 2 correctifs (litres, stations sans enseigne) | cette session | `485349a8f000f9f402f546fb692f5353eaa86a5b` |
| Date du ticket chauffeur (péage) + affectation véhicule depuis le chantier | session « Planificator kilométrage et orchestration », commit d'origine `28e2ce7637cb2fa7edf1fa9de44a673ce9a0b7fc` | `38873aa` |
| Scénario d'écran « date lue hors fenêtre » (vérifie la combinaison) | cette session | `943227d89e83ca6d05ce52aa0cb6c1ead133247e` |

Branche locale : `recette/combine-peage-affectation`. Arbre final : `54df6b77ed0bed228dd0843d97a5f0d46e724aa5`.

**Intégrité du diff relayé.** Il est arrivé par message entre sessions, échappé en HTML. Il a été reconstitué puis appliqué sur `fe0f567` vierge (`git apply --check`, puis `git apply`). Les empreintes git des 6 fichiers obtenus sont identiques à celles annoncées : `package.json` 8728c26, `DriverFuelTicket.tsx` 1dbc954, `driver-fuel-ticket-domain.ts` d8de3b9, `driver-ticket-date.ts` 3fa818d, `worksite-truck-assignment.pg.test.ts` 0d2ecdd, `driver-ticket-date.test.ts` 08ea418.

**Conflits : aucun.** Le recouvrement prévu sur `package.json` porte sur des lignes différentes (`test:recette:ticket-carburant` / `test:vehicules:v3`) et s'applique sans contexte manquant.

## Résultats

| Contrôle | Commande | Sur `fe0f567` | Sur la combinaison |
|---|---|---|---|
| Recette R1–R4 (lecture réelle, relevé CSV, doublons, mode manuel) | `npm run test:recette:ticket-carburant` (base `recette_combine_test`) | — | **4/4** |
| Recette R5 (écran chauffeur, iPhone 13 simulé) | inclus | — | **5/5**, dont « date lue hors fenêtre » |
| Date du ticket (session B) | `tests/vehicules/v3/driver-ticket-date.test.ts` | — | **5/5** (attendu 5/5) |
| Unitaires session B | `driver-fuel-ticket`, `driver-ticket-supplier-invoice`, `fuel-consumption`, `worksite-costs`, `chantiers/worksite-vehicles` | — | **53/53** (attendu 53/53) |
| Préparation recette véhicules | `npm run test:vehicules:v3:recette-preparation` | — | **14/14** (attendu 14/14) |
| Ticket chauffeur sur PostgreSQL | `driver-fuel-ticket.pg.test.ts` | — | **2/2** (attendu 2/2) |
| Affectation depuis le chantier sur PostgreSQL | `worksite-truck-assignment.pg.test.ts` | — | **1/1** (attendu 1/1) |
| Tournées sur PostgreSQL (port 55433, base `v3_tours_test`) | `tour-km-auto.pg.test.ts`, `tour.pg.test.ts` | — | **15/15** (attendu 15/15) |
| Non-régression véhicules | `npm run test:vehicules:v3` | 361/362 | **370/371** (+9 tests, tous verts) |
| Non-régression chantiers | `npm run test:chantiers` | T-CORE-5 en échec | **identique** (T-CORE-5 seulement) |
| Lecteur OCR (empaquetage) | `npm run test:vehicules:v3:ocr` | R4 en échec | **identique** (R4 seulement) |
| Types | `npx tsc --noEmit -p .` | 54 erreurs | **54 erreurs** (aucune nouvelle) |

**Échecs préexistants**, identiques sur `fe0f567` dans le même environnement, sans lien avec ces changements :
- `fuel-estimate.test.ts` : « R2 — rendu statique… » ;
- `scope-guard` : T-CORE-5, garde de périmètre contre un `BASE_SHA` figé, comptée en 5 sous-tests ;
- `ocr-packaging` : « R4 — scripts npm… ».

L'autre session compte 57 erreurs `tsc`, contre 54 ici : c'est un écart d'environnement. Le décompte reste identique à la base dans chaque environnement.

## Point d'interaction vérifié

L'écran du chauffeur porte les deux changements. Le scénario R5 « date lue hors fenêtre » le vérifie de bout en bout :
1. la lecture renvoie le 07/11/2020 ;
2. la note « Date lue sur le ticket (07/11/2020) ignorée » s'affiche et la date du jour est proposée ;
3. l'envoi passe.

Les quatre autres scénarios d'écran, dont la lecture désactivée, la lecture en panne et la coupure réseau, restent verts avec le nouveau composant.

## Notes de rejeu

- **Lecteur OCR** : `npm run test:recette:ticket-carburant` empaquette d'abord le lecteur. L'empaquetage refuse un `node_modules` en lien symbolique, car ses dépendances doivent être sous la racine du projet. Dans une worktree, utilisez une copie physique, par exemple `cp -al <depot>/node_modules node_modules`.
- **Tests de tournées** : ils exigent `postgresql://postgres@127.0.0.1:55433/v3_tours_test`. Une instance locale jetable a été démarrée sur ce port pour le rejeu, puis arrêtée.
