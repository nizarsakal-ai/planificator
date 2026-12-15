# Runbook : recette Preview de Google Agenda (LOT-8C)

| | |
|---|---|
| **But** | Vérifier sur l'infrastructure réelle (Vercel Preview + Neon + Google) que la connexion Google Agenda en lecture seule fonctionne de bout en bout, **avec un pool d'une seule connexion**. C'est le cas que corrigeait [nizarsakal-ai/planificator#217](https://github.com/nizarsakal-ai/planificator/pull/217). |
| **Code testé** | `main` à partir de `a90481a`. Le correctif et l'isolation du retour OAuth en Preview (`812b2c3`) y sont tous les deux. |
| **Durée** | Environ 1 h de préparation, puis 15 min de recette. |
| **Rien en production** | Toutes les variables sont limitées à **Preview** et à **une seule branche Git**. Aucune donnée de prod n'est modifiée. |
| **Origine** | Dossier de clôture `docs/integration-platform-001-lot-8c-correctif-pool.cloture.md`, §7. |

> État au 15/12/2026, vérifié en lecture seule : cette session n'a accès ni aux variables Vercel ni à l'API Neon. Aucun prérequis ci-dessous n'a donc pu être vérifié de mon côté : tous sont à faire ou à contrôler par une personne habilitée.

---

## 0. Choix fixés pour cette recette

| Élément | Valeur |
|---|---|
| Branche Git dédiée | `recette/google-agenda`, créée depuis `main` |
| Adresse Preview fixe (alias de branche Vercel) | `https://planificator-git-recette-google-agenda-nizar-s-projects5.vercel.app` |
| Adresse de retour Google | `https://planificator-git-recette-google-agenda-nizar-s-projects5.vercel.app/api/connecteurs/google-agenda/callback` |
| Branche Neon | `recette-google-agenda` |
| Société de test | la société du compte ADMIN utilisé pour se connecter à la Preview (son identifiant est lu au §1.3) |
| Compte Google | un compte de **test**, jamais l'agenda réel de l'entreprise |

L'alias de branche reste le même à chaque déploiement de `recette/google-agenda`. C'est obligatoire : le code exige une origine Preview fixe (`GOOGLE_CALENDAR_PREVIEW_ORIGIN`), et le cookie de corrélation OAuth doit revenir sur le même domaine.

---

## 1. Base Neon dédiée

### 1.1 Créer la branche

Neon → projet Planificator → **Branches** → **New branch**.
- Nom : `recette-google-agenda`.
- Parent : la branche de production, à l'instant présent.

Ce mode copie les données de prod, ce qui permet de se connecter avec un vrai compte ADMIN. La branche est donc **temporaire** : elle doit être supprimée à la fin (§5). Les données restent chez le même hébergeur, dans la même région.

### 1.2 Récupérer deux adresses de connexion (sans les coller dans le chat)

- **Poolée** (hôte avec `-pooler`), pour l'application. Ajouter à la fin : `&connection_limit=1&pool_timeout=20`. C'est ce qui rend la recette probante.
- **Directe** (hôte sans `-pooler`, rôle `neondb_owner`), pour les migrations.

### 1.3 Migrations et identifiant de la société

Depuis ton Mac, dans le dossier du projet, sur `main` à jour :

```bash
git switch main && git pull
```
```bash
PREVIEW_DIRECT_URL='COLLE_ICI_L_URL_DIRECTE_DE_LA_BRANCHE_NEON'
```
```bash
DATABASE_URL="$PREVIEW_DIRECT_URL" npx prisma migrate deploy
```

Attendu : « No pending migrations to apply » (branche copiée de la prod à jour), ou l'application des migrations manquantes.

Identifiant de la société de ton compte ADMIN. Remplace l'adresse e-mail dans la requête :
```bash
psql "$PREVIEW_DIRECT_URL" -c "SELECT u.\"companyId\", c.name FROM users u JOIN companies c ON c.id = u.\"companyId\" WHERE u.email = 'TON_EMAIL_ADMIN';"
```

Puis efface l'historique du terminal, qui contient l'URL avec le mot de passe :
```bash
history -p && rm -f ~/.zsh_history
```

---

## 2. Client OAuth Google dédié à Preview

Google Cloud Console, dans un projet **distinct** de celui de Gmail si possible.

1. **API et services → Bibliothèque** : activer **Google Calendar API**.
2. **Écran de consentement OAuth** :
   - type **Externe**, statut **En test** ;
   - ajouter le compte Google de test dans **Utilisateurs test** ;
   - portée : `https://www.googleapis.com/auth/calendar.readonly` **uniquement**.
3. **Identifiants → Créer → ID client OAuth** :
   - type **Application Web**, nom `Planificator Agenda — Preview` ;
   - **URI de redirection autorisé** : l'adresse de retour du §0, exactement ;
   - aucune autre adresse.
4. Noter l'ID client et le secret, à coller dans Vercel au §3, jamais dans le chat.

Le code refuse un client identique à `GOOGLE_CLIENT_ID` (Gmail) : §16.3 de la spécification de sécurité.

---

## 3. Variables Vercel : Preview, branche `recette/google-agenda` uniquement

Vercel → projet **planificator** → **Settings → Environment Variables**. Pour chaque variable : cocher **Preview** seulement, puis choisir **la branche `recette/google-agenda`**. Ne jamais cocher Production.

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | URL **poolée** de la branche Neon, avec `&connection_limit=1&pool_timeout=20` (§1.2) |
| `CONNECTOR_CENTER_PILOT_ENABLED` | `true` |
| `LOT_F_PILOT_COMPANY_ID` | l'identifiant de la société (§1.3) |
| `CONNECTOR_LIVE_ENABLED` | `true` |
| `INTEGRATION_KEK_ACTIVE_ID` | `p1` |
| `INTEGRATION_KEK_P1` | une clé **neuve, propre à cette recette**. Générer avec `openssl rand -base64 32` sur ton Mac, jamais la clé de prod. |
| `GOOGLE_CALENDAR_CLIENT_ID` | l'ID client Preview (§2) |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | le secret du client Preview (§2) |
| `GOOGLE_CALENDAR_PREVIEW_ORIGIN` | `https://planificator-git-recette-google-agenda-nizar-s-projects5.vercel.app` |

Contrôles faits par le code (sinon le bouton Google n'apparaît pas, ou renvoie « client OAuth dédié non configuré ») :
- `GOOGLE_CALENDAR_PREVIEW_ORIGIN` en HTTPS, sans chemin, différente de l'hôte de `NEXTAUTH_URL` et du domaine de production ;
- la Preview doit être ouverte **depuis cette origine exacte**, pas depuis l'adresse unique du déploiement (`planificator-xxxx.vercel.app`).

---

## 4. Créer la branche, puis dérouler la recette

### 4.1 Branche et déploiement

Une fois les §1 à §3 faits, créer la branche `recette/google-agenda` depuis `main` et la pousser. Je peux le faire sur demande. Vercel construit alors l'aperçu de la branche.

Attendu : déploiement **Ready**, servi sous l'alias du §0.

### 4.2 Déroulé

1. Ouvrir `https://planificator-git-recette-google-agenda-nizar-s-projects5.vercel.app`, se connecter avec le compte ADMIN de la société de test, puis aller sur **/connecteurs**.
   - Attendu : la carte Google Agenda affiche « Se connecter avec Google ».
   - Si la connexion au compte échoue sur la Preview (protection des déploiements Vercel, ou session refusée), c'est un prérequis d'accès Preview à régler avant la recette, et non un défaut Google Agenda. Ce runbook ne l'a pas vérifié.
2. Cliquer sur **Se connecter avec Google** et accepter, avec le compte Google de test, la lecture seule de l'agenda.
   - Attendu : retour sur /connecteurs avec « Google Agenda connecté en lecture seule : l'autorisation est chiffrée dans le coffre à secrets… ».
3. Cliquer sur **Activer la connexion réelle**.
   - Attendu : badge « Connexion réelle ».
4. Cliquer sur **Synchroniser**.
   - **Attendu** : synchronisation réussie, avec le nombre d'événements reçus.
   - **Échec à signaler** : une attente d'environ 20 s puis une erreur interne. C'est la signature du blocage du pool corrigé par #217.
5. Attendre **plus d'une minute** (limite d'une synchronisation par minute). Ouvrir deux onglets sur /connecteurs et cliquer sur **Synchroniser** presque en même temps.
   - Attendu : les deux réussissent, ou la seconde est refusée par la limite de débit. Jamais de délai d'attente du pool.
6. Cliquer sur **Révoquer les identifiants**, cocher « Je confirme ».
   - Attendu : connecteur désactivé, identifiants révoqués.

### 4.3 Preuves à conserver

- Une copie d'écran à chaque étape de 2 à 6.
- **Journaux de la fonction**, limités au déploiement de la branche et à la fenêtre de recette : aucune occurrence de `P2024` ni de `Timed out fetching a new connection`. Je peux les lire si tu me donnes l'identifiant du déploiement (`dpl_…`) : lecture seule.
- **Base Neon de recette** (lecture seule, avec l'URL directe) :
  ```bash
  psql "$PREVIEW_DIRECT_URL" -c "SELECT status, \"credentialStatus\" FROM integration_connections WHERE \"connectorType\" = 'google_calendar';"
  ```
  ```bash
  psql "$PREVIEW_DIRECT_URL" -c "SELECT \"secretKind\", status, \"secretVersion\" FROM integration_credential_versions ORDER BY \"secretVersion\";"
  ```
  ```bash
  psql "$PREVIEW_DIRECT_URL" -c "SELECT mode, status, \"errorCode\", received FROM connector_sync_runs WHERE \"connectorKey\" = 'google_calendar' ORDER BY \"startedAt\";"
  ```
  Attendu :
  - au plus **une** version `OAUTH_REFRESH_TOKEN` en `ACTIVE` avant la révocation ;
  - des synchronisations en `LIVE` / `SUCCEEDED` ;
  - après révocation : connexion `DISABLED` et identifiants `REVOKED`.

### 4.4 Verdict

| Résultat | Conclusion |
|---|---|
| Étapes 2 à 6 conformes, aucun P2024 | Correctif confirmé sur l'infrastructure réelle. Clore la ligne « recette Preview » du dossier de clôture, §8. |
| Étape 4 en échec après environ 20 s | Le blocage persiste dans un cas non couvert par les tests. Conserver les journaux et rouvrir un correctif. |
| Bouton Google absent ou « client non configuré » | Configuration incomplète : revoir le §3 (origine, client distinct de Gmail, drapeau). Ce n'est pas un défaut du code. |

---

## 5. Nettoyage (obligatoire, dans les 48 h)

1. Neon : **supprimer la branche** `recette-google-agenda`. Elle contient une copie des données de prod.
2. Vercel : supprimer les 9 variables limitées à `recette/google-agenda`.
3. Google Cloud : supprimer le client OAuth `Planificator Agenda — Preview`, ou le garder pour une prochaine recette.
4. Compte Google de test : retirer Planificator des applications autorisées (Compte Google → Sécurité → Applications tierces).
5. GitHub : supprimer la branche `recette/google-agenda`. Je peux le faire sur demande.

---

## Ce que ce runbook ne couvre pas

- L'activation en **production**. Elle suit les conditions d'exploitation du plan LOT-8 (§7 du plan) : KEK de prod, client OAuth de prod, RGPD des données reçues.
- Les connecteurs Shopify, Mailchimp et Slack, qui ont leur propre saisie d'identifiants.
