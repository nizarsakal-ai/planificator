# LOT-8C — Correctif Google Agenda « interblocage du pool » : dossier de clôture

| | |
|---|---|
| **PR** | [nizarsakal-ai/planificator#217](https://github.com/nizarsakal-ai/planificator/pull/217) |
| **État au 15/12/2026** | **Fusionnée** (squash) le 15/12/2026 à 23:20 UTC. Commit sur main : `a90481a`. |
| **Dernière tête vérifiée** | `d7f4f560` (main du 15/12 intégré) : `release-gates` ✅, `Vercel Preview Comments` ✅, 4 aperçus Vercel prêts, `mergeable_state: clean`. |
| **Production** | Déploiement `dpl_E5Kts6Y14UZSdLaetDj5SWZ2gPBt` sur `a90481a` : **READY**, servi sur galyaevents.fr et planificatorpro.fr. `get_runtime_errors` : aucune erreur dans les 15 minutes après la mise en service. |
| **Migration** | Aucune. |
| **Verdict** | **Clos côté code.** Le défaut est corrigé sur main et en production. Reste facultative : la recette Preview sur l'infrastructure réelle (§7). |

## 1. Défaut

`googleAccessTokenForSync` ouvrait une transaction Prisma, avec un verrou consultatif. Pendant ce temps, le coffre (`resolveCredential`, `storeCredential`, `activateCredential`) ouvrait d'autres requêtes et transactions sur d'autres connexions du pool.

Avec un pool d'une seule connexion (`connection_limit=1`), la synchronisation Google Agenda se bloquait elle-même. Elle échouait au délai d'attente du pool (`P2024 Timed out fetching a new connection`), soit 20 s avec les réglages de `src/lib/database-url.ts`.

## 2. Correctif

- **Coffre** (`src/lib/integration/persistence/secret-provider.service.ts`) : nouvelle primitive `useCredentialUnderLock`.
  1. `resolveCredential` contrôle et audite d'abord les refus.
  2. Ensuite, une **seule** transaction verrouille la connexion (`FOR UPDATE`).
  3. Dans cette transaction : relecture de la version ACTIVE, puis utilisation du secret.
  4. Si Google renvoie un nouveau refresh token : nouvelle version PENDING puis ACTIVE, l'ancienne passe RETIRED.

  `storeCredential` et `activateCredential` partagent les étapes internes `storeInTx` et `activateInTx`, sans changement de comportement.
- **Google Agenda** (`src/lib/integration/connectors/oauth/google-calendar-oauth.ts`) : `googleAccessTokenForSync` s'appuie sur cette primitive.
  - Plus aucun `$transaction(` dans ce fichier : un test statique le vérifie.
  - Les rafraîchissements restent sérialisés par connexion.
  - Un refresh token n'est jamais remplacé par une valeur vide.
- **Tests** : non-régression avec un client Prisma limité à une connexion, dans `tests/integration/connectors/live/pg/google-calendar.pg.test.ts`.

## 3. Statut des PR liées (lecture seule, 24/11/2026)

| PR | État | Lien avec #217 |
|---|---|---|
| [#218](https://github.com/nizarsakal-ai/planificator/pull/218) | **Fusionnée** le 23/11/2026 à 23:03 UTC (`e9b203b`) | `test:lot-f` est remis au vert et ajouté à `release-gates`. C'était la tâche séparée proposée pendant la revue de #217. Aucun fichier en commun. |
| `812b2c3` (direct sur main, 23/11) | Sur main | Isole le retour OAuth Google Agenda de Preview. Il touche `google-calendar-oauth.ts`, `google-calendar-routes.ts` et les deux tests Google, mais la fusion avec #217 passe **sans conflit**. |

Main est aujourd'hui à `fe0f567`. Depuis la base de #217 sont arrivés : #215, `812b2c3`, #218, #219, #220, #222 et #221.

Autres PR ouvertes au 24/11 sans recouvrement avec #217 :
- [#224](https://github.com/nizarsakal-ai/planificator/pull/224) (52 diagnostics TypeScript ramenés à 0) ne modifie que des tests d'acquisition et de réservation.
- [#223](https://github.com/nizarsakal-ai/planificator/pull/223) et [#212](https://github.com/nizarsakal-ai/planificator/pull/212) relèvent d'autres lots.

## 4. Preuves obtenues (24/11/2026, base PostgreSQL 16 jetable, 117 migrations)

**Fusion simulée** de `435d617` avec `origin/main` `fe0f567`, dans un dossier de travail temporaire sans commit ni push : aucun conflit.

| Suite | Main seul `fe0f567` | #217 fusionnée avec main |
|---|---|---|
| `test:google-calendar:pg` (pool normal) | 17/17 | **18/18** |
| `test:google-calendar:pg` avec `connection_limit=1` | **10/17 : 7 échecs `Timed out fetching a new connection`** | **18/18** |
| `test:secrets:pg` | — | 14/14 |
| `test:live-connectors:pg` | — | 17/17 |
| `test:connectors:pg` | — | 12/12 |
| `test:google-calendar`, `test:secrets`, `test:live-connectors` | — | 16, 11 et 19, tous verts |
| `test:lot-f` | — | 63/63 |
| `tsc` | 52 diagnostics connus | 52, aucun dans les fichiers touchés |

Conclusion : le défaut est **toujours reproductible sur main**, et #217 le corrige aussi une fois fusionnée avec main.

## 5. Test local reproductible

Prérequis : une instance PostgreSQL locale jetable. Le script refuse tout hôte autre que `127.0.0.1` ou `localhost`.

Exporter l'adresse de l'instance :
```bash
export TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres
```

**Reproduire le défaut sur main** (attendu : des échecs `Timed out fetching a new connection`) :
```bash
git checkout origin/main && npx prisma generate
```
```bash
sh tests/billing/pg/with-disposable-db.sh gcal_pool1 sh -c 'DATABASE_URL="$DATABASE_URL?connection_limit=1&pool_timeout=5" npm run -s test:google-calendar:pg'
```

**Vérifier le correctif** (attendu : 0 échec) :
```bash
git checkout claude/focused-hamilton-7h2am6 && npx prisma generate
```
```bash
sh tests/billing/pg/with-disposable-db.sh gcal_pool1 sh -c 'DATABASE_URL="$DATABASE_URL?connection_limit=1&pool_timeout=5" npm run -s test:google-calendar:pg'
```
```bash
sh tests/billing/pg/with-disposable-db.sh gcal npm run -s test:google-calendar:pg
```

## 6. Preuves manquantes (non obtenues en lecture seule)

1. **`connection_limit` réel de `DATABASE_URL` en production.** Les variables Vercel ne sont pas lisibles d'ici. Sans cette valeur, on ne sait pas si la prod est exposée aujourd'hui, ou seulement en cas de forte charge.
2. **Usage réel en prod.** On ne sait pas si une connexion Google Agenda a déjà été autorisée, ni si une synchronisation a déjà tourné. Il faudrait lire `integration_connections` (`connectorType = 'google_calendar'`) et `connector_sync_runs`, ce qui demande un accès à la base que cette session n'a pas.
3. **Configuration d'activation.** On ne sait pas si `CONNECTOR_LIVE_ENABLED`, `GOOGLE_CALENDAR_CLIENT_ID`/`SECRET` et les KEK sont posés en prod et en Preview. Sans eux, le chemin défaillant n'est pas atteignable en prod.
4. **Journaux de prod.** `get_runtime_errors` ne signale aucune erreur sur 7 jours pour `/api/connecteurs/google-agenda/*` et `/connecteurs`. Mais la recherche plein texte de « connection pool » dans les journaux a dépassé son délai : l'absence de P2024 n'est pas démontrée.

## 7. Scénario de recette Preview (préparé, NON exécuté)

Rien n'a été déployé, activé ni configuré pour ce scénario. Toutes les étapes ci-dessous sont à faire **plus tard**, par une personne habilitée, après décision.

### 7.1 Bloquant du 24/11 : levé

Le 24/11, l'aperçu de #217 avait été construit sur `435d617`, **avant** `812b2c3`. Son adresse de retour OAuth était encore déduite de `NEXTAUTH_URL` en Preview.

Ce bloquant est levé :
- main a été intégré dans la branche le 24/11 (`8a438f2`), puis de nouveau le 15/12 (`d7f4f560`) ;
- #217 est fusionnée depuis le 15/12.

Tout aperçu construit à partir du main actuel contient à la fois le correctif et l'isolation Preview. La « version témoin » du §7.4 n'existe plus que sur un commit antérieur à `a90481a`.

### 7.2 Ce que la recette prouve, et ce qu'elle ne prouve pas

- **Une seule synchronisation suffit à exposer le défaut.** Avec `connection_limit=1`, l'ancienne version se bloque dès le premier rafraîchissement : le coffre attend une connexion que la transaction occupe. Il n'est pas nécessaire de provoquer de la concurrence.
- **Limite de débit (LOT-8D)** : une synchronisation réelle par minute et par connecteur (`LIVE_SYNC_COOLDOWN_MS`). Elle est contrôlée à partir des synchronisations déjà **terminées**. Deux clics simultanés passent donc tous les deux et testent la sérialisation ; un second essai doit attendre une minute.
- La recette confirme la **configuration réelle** Neon et Vercel. La logique elle-même est déjà prouvée par le test local du §5.

### 7.3 Prérequis, portée **Preview uniquement**, jamais Production

| Élément | Valeur attendue | Contrôle |
|---|---|---|
| `DATABASE_URL` (Preview) | Une **branche Neon dédiée**, jamais la base de prod. Pour exposer le défaut : `connection_limit=1` dans l'URL. | À vérifier avant tout : la recette écrit des connexions, des secrets chiffrés et des enregistrements en zone de transit. |
| Migrations | Toutes appliquées sur cette branche Neon, au moins jusqu'à `20261123090000_v2_google_calendar_live`. | Sinon, la garde de schéma bloque la construction de l'aperçu. |
| `CONNECTOR_CENTER_PILOT_ENABLED` + `LOT_F_PILOT_COMPANY_ID` | `true` + l'identifiant de la société de test. | Accès à `/connecteurs`, réservé aux ADMIN de cette société. |
| `CONNECTOR_LIVE_ENABLED` | `true` (Preview). | Sans lui, les boutons de connexion réelle n'apparaissent pas. |
| `INTEGRATION_KEK_ACTIVE_ID` + `INTEGRATION_KEK_<ID>` | Une KEK **propre à Preview**, distincte de celle de prod. | Runbook `docs/runbooks/INTEGRATION-KEK.md`. |
| `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` | Un client OAuth **dédié à Preview**, distinct de celui de prod et de `GOOGLE_CLIENT_ID` (Gmail). | §16.3. Sinon, le code refuse la configuration. |
| `GOOGLE_CALENDAR_PREVIEW_ORIGIN` | Une origine HTTPS **fixe**, par exemple l'alias de branche Vercel `https://planificator-git-claude-focused-hamilt-60a593-nizar-s-projects5.vercel.app`. Elle doit différer de l'hôte de `NEXTAUTH_URL` et du domaine de production. | Le code refuse sinon (`812b2c3`). La recette doit se faire **depuis cette origine exacte** : aller et retour sur le même domaine, pour conserver le cookie de corrélation. |
| Console Google, client Preview | Adresse de retour autorisée : `<GOOGLE_CALENDAR_PREVIEW_ORIGIN>/api/connecteurs/google-agenda/callback`. Portée : `https://www.googleapis.com/auth/calendar.readonly` seulement. | Changement OAuth : exclu de cette reprise. |
| Compte Google | Un compte de **test**, avec un agenda contenant quelques événements fictifs. | Jamais un agenda réel de l'entreprise. |

### 7.4 Déroulé

1. Ouvrir l'aperçu depuis `GOOGLE_CALENDAR_PREVIEW_ORIGIN`, puis se connecter en ADMIN de la société de test et aller sur `/connecteurs`.
2. Carte Google Agenda : cliquer sur « Se connecter avec Google », accepter la lecture seule de l'agenda.
   - Attendu : retour sur `/connecteurs` avec le message « Google Agenda connecté en lecture seule… ».
3. Cliquer sur « Utiliser la connexion réelle », puis sur « Synchroniser ».
   - **Attendu avec #217 à jour de main** : synchronisation réussie, compte d'événements reçus affiché.
   - **Témoin, ancienne version avec `connection_limit=1`** : échec après environ 20 s (délai du pool), message d'erreur interne.
4. Attendre plus d'une minute, ouvrir deux onglets et cliquer sur « Synchroniser » presque en même temps.
   - Attendu : les deux réussissent, ou la seconde est refusée par la limite de débit. Aucun délai d'attente de pool.
5. Révoquer : « Révoquer les identifiants », puis confirmer.
   - Attendu : connecteur désactivé, autorisation révoquée chez Google au mieux, puis dans le coffre.

### 7.5 Preuves à recueillir

- Copies d'écran des messages des étapes 2, 3, 4 et 5.
- Journaux de la fonction pour la fenêtre de recette : **aucune** occurrence de `P2024` ni de `Timed out fetching a new connection`. Requête Vercel `get_runtime_logs` limitée à l'identifiant du déploiement de l'aperçu, sur 15 minutes, pour éviter le dépassement de délai constaté au §6.4.
- Lectures en base sur la branche Neon Preview (`SELECT` seulement) :
  ```sql
  SELECT status, "credentialStatus" FROM integration_connections WHERE "connectorType" = 'google_calendar';
  SELECT "secretKind", status, "secretVersion" FROM integration_credential_versions ORDER BY "secretVersion";
  SELECT mode, status, "errorCode", received FROM connector_sync_runs WHERE "connectorKey" = 'google_calendar' ORDER BY "startedAt";
  ```
  Attendu :
  - au plus **une** version `OAUTH_REFRESH_TOKEN` ACTIVE ;
  - des synchronisations `LIVE` / `SUCCEEDED` ;
  - après révocation, connexion `DISABLED` et identifiants `REVOKED`.
- Valeur effective de `connection_limit` dans le `DATABASE_URL` Preview. Noter seulement le paramètre, jamais l'URL complète.

## 8. Suivi

| Étape | État |
|---|---|
| Intégrer main dans la branche de #217 | ✅ 24/11 (`8a438f2`), puis 15/12 (`d7f4f560`) |
| Sortir #217 du brouillon et la fusionner | ✅ 15/12/2026, commit `a90481a` |
| Vérification en production | ✅ déploiement READY, aucune erreur d'exécution dans les 15 minutes suivantes |
| Recette Preview sur l'infrastructure réelle (§7) | ⏳ facultative. Elle demande la configuration Preview du §7.3, dont le client OAuth Google Preview. |
| Preuves manquantes du §6 (pool réel en prod, usage réel, configuration, journaux) | ⏳ toujours ouvertes |

Non vérifié en conditions réelles : une synchronisation Google Agenda effective en prod. On ne sait pas si les connexions réelles et le client OAuth Google y sont configurés (§6, points 2 et 3). La correction repose sur les preuves du §4.

Hors périmètre : Studio G2 (session dédiée).
