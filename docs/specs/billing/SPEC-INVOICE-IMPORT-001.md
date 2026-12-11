# SPEC-INVOICE-IMPORT-001 / SPEC-BANK-VERIF-001 — Import des factures clients et avoirs (Tiime et autres logiciels) et vérification du compte bancaire

| Champ | Valeur |
|-------|--------|
| **Statut** | **Scindé le 24/11/2026 (§10).** Sous-lot « Import de PDF » : **RELEASED**, clôture demandée par Nizar, dossier dans `SPEC-INVOICE-IMPORT-001.closure-report.md`. Sous-lots « Export tabulaire Tiime » et « Vérification bancaire » : **PROPOSED**, hors de cette clôture |
| **Décideur** | Nizar — validation obligatoire avant tout déploiement, import réel ou activation bancaire en production |
| **Base** | Lots C1–C5 (factures, avoirs, factures fournisseurs, OCR), garde facturation `requireBillingAdmin`, garde comptable A2 |
| **Migration** | `20261113120000_invoice_import_bank_verification` — additive, aucune table existante modifiée |
| **Drapeaux (fail-closed, valeur exacte `true`)** | `INVOICE_IMPORT_ENABLED` (en plus de `BILLING_COMPLETE_ENABLED`) ; `BANK_ACCOUNT_VERIFICATION_ENABLED` ; `BANK_VERIFICATION_PROVIDER` (`sandbox` hors production uniquement) ; OCR : `BILLING_OCR_ENABLED` existant |

## 1. Décisions d'architecture

### 1.1 Où vivent les factures importées ?

| Option | Avantages | Risques |
|---|---|---|
| A. Insérer dans `invoices` | Visible partout sans code | `worksiteId` obligatoire ; `@@unique(companyId, number)` partagé avec la numérotation légale `FAC-AAAA-NNNN` ; relances J+30/45/60 (envoi de courriels) ; auto-post comptable ; déclencheurs d'immuabilité ; paiements/rapprochement. Viole « aucun envoi, règlement ni mouvement comptable ». |
| **B. Table dédiée `imported_invoices` (retenue)** | Aucune interaction avec la numérotation, les relances, la comptabilité ; chantier facultatif ; identité métier propre | Deux listes à afficher (Factures + section « importées ») |

Factures **fournisseurs** : **hors import** (décision du 13/11/2026). Le parcours Comptabilité → Factures fournisseurs (« Scanner / importer une facture », OCR, validation manuelle, export comptable) est inchangé, aucun de ses fichiers n'est modifié. Une pièce reconnue comme facture fournisseur dans l'aperçu n'est jamais importée : l'utilisateur est orienté vers ce parcours.

### 1.2 Format Tiime

Aucun export Tiime réel et autorisé n'a été fourni et aucune documentation publique ne décrit les colonnes de l'export des factures. **Aucun format Tiime n'est donc codé en dur.** L'import Tiime utilise le même moteur que « Autre logiciel » : association des colonnes devinée à partir des en-têtes (synonymes français/anglais), toujours modifiable, et mémorisée par (société, logiciel, signature d'en-têtes) pour les imports suivants. **Prérequis de recette :** fournir un export Tiime réel anonymisé pour valider/ajuster les synonymes.

### 1.3 Vérification bancaire

Port `BankVerificationProvider` (démarrage → redirection vers le parcours du prestataire → confirmation **serveur à serveur**). Seul le service pose `VERIFIED`, après lecture du résultat chez le prestataire (jamais à partir des paramètres de l'URL de retour), avec IBAN identique et titulaire concordant avec la raison sociale. Contrainte SQL : `VERIFIED ⇒ verifiedAt ∧ provider`.
Adaptateurs : `sandbox` (tests et préproduction, refusé si `NODE_ENV=production` ou `VERCEL_ENV=production`). **Aucun adaptateur de prestataire réel n'est livré** : il exige un contrat (ex. Powens « Bank ID Check », Yousign Verify, Bridge…) et des identifiants. Sans prestataire configuré, l'écran affiche le blocage et ne propose pas de vérification.

## 2. Modèle

- `ImportedDocumentFile` : PDF/image originaux (≤ 10 Mo, type vérifié par signature binaire), unique `(companyId, sha256)`.
- `InvoiceImportBatch` : `PREVIEW → COMMITTED | CANCELLED`, `rows` (aperçu modifiable), `mapping`, `headerSignature`, `version` (verrou optimiste).
- `ImportedInvoice` : `kind` INVOICE | CREDIT_NOTE, numéro d'origine, `numberKey` (normalisé), `clientId` (FK composite société), `worksiteId?`, montants en centimes (contrainte HT + TVA = TTC), `status` normalisé + `sourceStatus` brut, `sourceSystem`, `sourceReference`, `creditedImportedInvoiceId?` / `creditedInvoiceId?` (exclusifs), `creditedNumber` brut, `fileId?`, `contentHash`. Identité : unique `(companyId, kind, numberKey)`.
- `CompanyBankAccount` (un par société) et `BankVerificationSession` (état aléatoire 32 octets, seul son SHA-256 est stocké, expiration 30 min, une seule session PENDING par compte).

## 3. Parcours d'import

1. **Factures → « Importer des factures »** (bouton unique). Choix du logiciel (Tiime / Autre logiciel + nom / PDF seuls), dépôt de fichiers : PDF, JPEG/PNG (scans), CSV, XLSX, ZIP (CSV/XLSX + PDF). Un fichier par requête (limite plateforme ≈ 4 Mo par requête) ; plusieurs fichiers alimentent le même lot.
2. **Analyse** (serveur) : ZIP lu en mémoire avec bornes (500 entrées, 10 Mo par entrée, 60 Mo décompressés, ZIP chiffrés/zip64 refusés) ; tableur → association des colonnes ; PDF → couche texte (`unpdf`) puis heuristiques ; PDF sans texte ou image → OCR (prestataire existant sous `BILLING_OCR_ENABLED`), sinon ligne à compléter à la main.
3. **Aperçu modifiable** : nature (facture client / avoir client / facture fournisseur), client ou fournisseur, numéro, date, échéance, HT/TVA/TTC, statut source, chantier (facultatif), facture d'origine d'un avoir, PDF associé. Indicateurs : PDF manquant, doublon dans le lot, déjà importé à l'identique (ignoré ; seul un PDF manquant est ajouté), **conflit** (même identité, contenu différent — la pièce existante n'est **jamais** écrasée), numéro déjà utilisé par une facture Planificator (bloquant), rapprochement client ambigu ou absent (bloquant tant que non confirmé), montants incohérents (bloquant).
4. **Validation** : transaction unique, tout ou rien, lot réclamé sous verrou optimiste avant toute écriture, analyse refaite dans la transaction. Conflit : la ligne doit être exclue ou marquée « Conserver l'existant » ; il n'existe aucun chemin de remplacement. Création de client uniquement sur choix explicite.
5. **Effets interdits** : aucun courriel, aucun paiement, aucune écriture comptable, aucune consommation de compteur de numérotation.

## 4. Sécurité

- Garde import : drapeaux → session → rôle ADMIN/SUPER_ADMIN → société active de session (`requireBillingAdmin`). Garde banque : drapeau → garde comptable A2 (`requireAccountingAdmin` / `requireAccountingPage` / `requireAccountingRoute`). `companyId` uniquement issu de la session ; tous les identifiants reçus (client, chantier, facture d'origine, fichier, lot) sont revérifiés dans la société.
- PDF privés : route authentifiée, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition` avec nom assaini ; jamais dans le cache hors ligne.
- Contenu des documents traité comme donnée (prompt OCR), aucune donnée sensible journalisée (IBAN masqué).

## 5. Tests

Unitaires : ZIP (lecture, bornes, chiffré), tableurs, association de colonnes, normalisation (montants, dates, natures, statuts), analyse (doublons, conflits, ambiguïtés, pièces manquantes), IBAN (mod 97), service bancaire (succès, échec, état expiré/rejoué, titulaire discordant, IBAN modifié, prestataire absent/production).
PostgreSQL : export synthétique « façon Tiime » CSV + ZIP, « autre logiciel » XLSX avec association mémorisée, PDF scanné via OCR simulé, PDF texte, réimport sans doublon, conflit signalé et jamais écrasé, validations concurrentes, isolation société, facture fournisseur orientée (aucune écriture), invariance des tables de facturation / règlements / numérotation / courriers / comptabilité / fournisseurs / banque, vérification bancaire réussie et échouée.
Commandes : `npm run test:invoiceimport` et `npm run test:invoiceimport:pg` (base jetable migrée).

## 6. Hors périmètre

Factures et avoirs fournisseurs (parcours existant), lignes détaillées des factures importées, `.xls` ancien format, multi-devise, adaptateur de prestataire bancaire réel, ZIP > limite d'une requête (importer les PDF séparément).

## 7. Retour arrière

Drapeaux à OFF ⇒ fonctionnalités absentes. Migration additive : l'application précédente fonctionne sans la retirer ; ne pas supprimer les données importées pour revenir en arrière.

## 8. Points connus à arbitrer (Nizar)

1. **Export Tiime réel** : non fourni ; les synonymes d'en-têtes doivent être validés sur un export réel anonymisé avant tout import réel.
2. **Prestataire bancaire** : aucun adaptateur réel ; choix du prestataire, contrat et identifiants requis. Le simulateur ne doit être activé que sur un environnement dont la base n'est pas celle de production.
3. **Deux IBAN** : `billing_settings.iban` (imprimé sur les factures, inchangé) et `company_bank_accounts.iban` (compte vérifié). Un écart est signalé à l'écran ; l'unification toucherait le parcours Paramètres de facturation existant.
4. **Suppression d'un client ou d'un chantier portant des factures importées** : refusée par la contrainte en base ; les messages existants (« rattachement concurrent… », « factures liées… ») restent corrects mais ne nomment pas les factures importées. Les préciser modifierait `deleteClient` / la suppression de chantier.
5. **Liste Factures** : les pièces importées sont dans une liste dédiée (lien depuis Factures et depuis la carte client). ~~Hors totaux « encaissé / dû / en retard ».~~ **Remplacé par l'amendement du 19/11/2026 (§9).**
6. **OCR** : un scan envoyé à l'import utilise le prestataire OCR existant (mêmes drapeau, modèle et sous-traitant que les factures fournisseurs) ; cet OCR lit l'émetteur et les montants, pas le client, qui reste à choisir.

## 9. Amendement du 19/11/2026 — pièces importées dans les totaux de la page Factures (décision Nizar)

Contexte : les 38 pièces importées (toutes encaissées selon le métier) étaient au statut « Non précisé » et hors totaux : les cartes affichaient 0,00 €.

1. **Totaux** (`src/lib/invoice-import/imported-totals.ts`, calcul pur) : le signe vient de la nature (facture +, avoir −), jamais du montant (stocké positif, contrainte SQL).
   - `PAID` → « Total encaissé » ; un avoir payé (remboursé ou imputé) vient en déduction.
   - `ISSUED` / `OVERDUE` → « Total dû » ; facture `OVERDUE` ou échéance dépassée → « En retard ». Un avoir non soldé vient en déduction du dû ; il n'est jamais « en retard ».
   - `PARTIALLY_PAID` (montant réglé inconnu), `CANCELLED`, `UNKNOWN` → hors totaux, comptés et signalés sous les cartes.
   - Aucun total n'est ramené à zéro (un dû négatif reste visible). Affichage : total global + détail « Planificator · Importées ». Les totaux Planificator (`invoiceSummary`) sont inchangés.
2. **Statut « Payée »** : à l'import, bouton « Marquer N pièce(s) Payée » dans l'aperçu (factures et avoirs « Non précisé »). Après import, changement en masse **par lot**, `UNKNOWN → PAID` uniquement (`status-update.service.ts`) : vérification (liste exacte, aucune écriture) puis confirmation avec le nombre vérifié ; transaction unique, conditionnée au statut de départ, idempotente ; `contentHash` recalculé ; une ligne `history_logs` (`STATUS_CHANGED`) par pièce. Montants, numéros, PDF et `sourceStatus` inchangés.
3. **Réimport** : un statut entrant « Non précisé » face à un statut enregistré n'est pas un conflit (le statut enregistré fait foi). Tout autre écart reste un conflit, et l'existant n'est jamais écrasé.
4. **Données existantes** : `scripts/imported-invoices-mark-paid.ts` (dry-run par défaut ; `--apply` exige `--backup-confirmed`, `--expected` et `--actor`). Aucune migration de schéma.
5. **Hors périmètre / limites** : pas de date d'encaissement pour une pièce importée (total « depuis toujours ») ; un avoir importé lié à une facture Planificator n'est pas compensé dans le dû de cette facture ; une même vente ressaisie sous un autre numéro dans Planificator n'est pas détectable. La TVA, la comptabilité et les exports ne lisent toujours pas les pièces importées.

## 10. Amendement du 24/11/2026 — scission du lot (décision Nizar)

Le lot livré par nizarsakal-ai/planificator#132 couvrait trois capacités dont l'état diverge. Il est scindé ; cette SPEC reste la référence commune.

| Sous-lot | Périmètre | État ES-001 §5.1 | Suite |
|---|---|---|---|
| **A — Import de PDF** | PDF seuls ou en lot, scans via l'OCR existant, aperçu modifiable, validation, liste et totaux des pièces importées, statut « Payée » en masse (§3, §9 ; #132, #169 à #173) | **RELEASED** — clôture demandée | Dossier de clôture : `SPEC-INVOICE-IMPORT-001.closure-report.md` ; exploitation : `docs/runbooks/RB-PLAN-002-import-factures-pdf.md` |
| **B — Export tabulaire (Tiime et autres logiciels)** | CSV, Excel, ZIP avec association des colonnes (§1.2) | **PROPOSED** | Le code existe et reste derrière le même drapeau, mais aucun export Tiime réel n'a été validé (§8.1). Écarts constatés sur données fictives et correctif proposé : closure-report §5 |
| **C — Vérification bancaire** | Compte bancaire de la société (§1.3) | **PROPOSED** — bloqué | Aucun prestataire réel ; drapeau à laisser éteint en production (§8.2) |

Conséquence : tant que le sous-lot B n'est pas validé sur un export réel, un import en production par fichier CSV, Excel ou ZIP de données reste déconseillé ; l'import de PDF n'est pas concerné.

## 11. Amendement du 24/11/2026 — correctifs de la revue du sous-lot A (lot local, non publié)

Constats M1 à M3 de la revue (`SPEC-INVOICE-IMPORT-001.closure-report.md` §6). Aucune migration, aucun nouveau drapeau.

1. **Même PDF redéposé (M1).** L'analyse charge aussi les pièces importées par fichier. Si le PDF d'une ligne est déjà rattaché à une pièce importée d'identité différente (numéro ou nature), la ligne porte l'anomalie bloquante `FILE_ALREADY_IMPORTED`, affichée comme un conflit avec la différence de numéro ou de type. Issues possibles : « Conserver l'existant » ou exclusion ; il n'existe aucun chemin d'import. Le fichier prime sur le numéro relu. Alerte non bloquante `NUMBER_USED_BY_OTHER_KIND` quand le même numéro existe déjà sous l'autre nature.
   Plusieurs pièces dans un même PDF (vérifié le 24/11 : le blocage ci-dessus interdisait ce cas légitime) : quand le numéro de la ligne diffère de celui de toutes les pièces déjà portées par le fichier, l'aperçu propose une seconde issue, « Autre pièce contenue dans le même PDF » (décision `DISTINCT`). Elle doit être cochée ligne par ligne ; elle ne lève que l'alerte du fichier, jamais un conflit de numéro ni un autre contrôle, et elle est refusée quand seul le type diffère. Les pièces partagent alors le même PDF stocké.
2. **Lecture du texte d'un PDF (M2).** Un nombre suivi de « % » est un taux, jamais un montant ; « Montant total » est lu comme TTC ; un TTC non lu reste calculé (HT + TVA) mais la ligne le signale ; « Avoir n° … » ne fait un avoir que s'il précède « Facture n° … » (un titre « facture d'avoir » ou « note de crédit » fait toujours foi), et une facture qui mentionne un avoir est signalée ; la date d'émission est cherchée sur les libellés précis avant « Date » seule, qui exclut livraison, échéance, commande, paiement, prestation, devis.
   Ces alertes sont non bloquantes : l'aperçu reste le point de contrôle.
3. **Dépôt d'un ZIP de scans (M3).** Constat reproduit avec un OCR fictif : une interruption laissait un lot vide et des pièces en base que l'annulation ne supprimait pas, et la reprise relisait tout. Correctif :
   - le lot est enregistré toutes les `SAVE_EVERY_FILES` (5) pièces ;
   - budget de lecture par dépôt `EXTRACTION_BUDGET_MS` (40 s), sous `maxDuration = 60` sur les pages d'import : budget épuisé ⇒ arrêt propre, pièces restantes ni stockées ni lues, nombre annoncé ; redéposer le même fichier reprend sans relire ce qui est déjà dans le lot (reconnu par empreinte) ;
   - lecture d'une pièce bornée à `EXTRACTION_PER_FILE_MS` (20 s) ; pièce trop lente ou illisible ⇒ ligne à compléter, la pièce est conservée, le dépôt n'échoue plus ;
   - `purgeOrphanFiles` : supprime les pièces de la société sans facture, hors lot en aperçu et plus anciennes que `ORPHAN_FILE_GRACE_MS` (1 h) ; appelée à l'ouverture et à l'annulation d'un import (pas de tâche planifiée).
   - plafonds contrôlés avant de stocker une pièce (lot plein : pièces en trop ni stockées ni lues, nombre annoncé).
   Risque résiduel : une pièce orpheline de plus d'une heure, réutilisée par un nouveau dépôt à l'instant exact d'une purge, peut être supprimée ; la validation refuse alors le lot (« pièce jointe introuvable »), sans rien écrire.
4. **Constats mineurs (m1 à m8), traités le 24/11.**
   - m1 : un scan dont le nom de fichier dit « avoir » est proposé comme avoir, avec une note (l'OCR existant ne lit pas la nature).
   - m2 : un client repéré dans le texte libre du PDF n'est retenu d'office que s'il figure sur une ligne « Client / Destinataire / Facturé à » ou si le nom du fichier le confirme ; sinon `CLIENT_TO_CONFIRM` (drapeau `clientGuessed` de la ligne, retiré dès qu'un nom est saisi à la main).
   - m3 : un lot resté en aperçu sans modification pendant `STALE_PREVIEW_MS` (30 jours) est annulé à l'ouverture d'un nouvel import (`expireStalePreviews`), ses pièces sont ensuite purgées.
   - m4 : une correction n'applique que les clés fournies ; `null` efface toujours, `undefined` ne fait rien.
   - m5 : un chantier ne se rattache qu'à une pièce de son client (`WORKSITE_OTHER_CLIENT`, bloquant) ; un client à créer n'a aucun chantier.
   - m6 : l'ajout d'un PDF manquant vérifie qu'une ligne a bien été mise à jour, sinon la validation est annulée.
   - m7 : seul le conflit d'identité (société, nature, numéro) donne le message « importée par un autre utilisateur » ; toute autre violation d'unicité remonte comme une erreur.
   - m8 : le rang de page de la liste est borné (`MAX_LIST_PAGE`).
5. **Relecture indépendante du lot correctif (24/11) : GO sous réserve, aucun bloquant, 2 majeurs et 11 mineurs, tous corrigés.**
   - « Montant total » n'est lu comme TTC qu'à défaut de libellé explicite, et jamais suivi de « net », « HT », « de la TVA », « de la remise », « des … ».
   - Le bouton « Compléter les clients depuis les factures » ne confirme jamais une ligne `clientGuessed` : elle se confirme ligne par ligne (`isBulkClientCandidate`).
   - « no » et « n » ne valent numéro que suivis d'un numéro ; une ligne ne contenant que « Avoir » et son numéro est un titre qui fait foi ; « Date de l'intervention / d'exécution / de réalisation / de l'événement » ne sont pas la date d'émission.
   - Libellés de destinataire reconnus avec leurs accents et sur la ligne du dessus (« Facturé à », « Adressé à », « Livré à », « Client », « Destinataire »).
   - Constat de la recette navigateur : le nom du client est retiré de la ligne avant la recherche du libellé, pour qu'un client dont le nom contient « client » (ex. « Client Test ») ne se désigne pas lui-même comme destinataire.
   - Le plafond de lignes ne s'applique qu'à une pièce qui créerait une ligne (un PDF rattaché à une ligne du tableau passe dans un lot plein).
   - Une pièce orpheline réutilisée par un dépôt voit son horodatage relancé (`createdAt` = dernier dépôt), ce qui ferme la course avec la purge ; la purge écarte d'abord les pièces des lots en aperçu, puis traite les plus anciennes.
   - Note de l'OCR conservée à côté de « proposé comme avoir » ; message de la décision `DISTINCT` adapté quand la pièce est déjà importée ; erreur de lecture journalisée avec son message (200 caractères).
6. **Non traité** : plafond du nombre d'appels OCR par société (le budget de temps borne la durée d'un dépôt, pas le coût cumulé de dépôts successifs). L'appel OCR d'une pièce abandonnée pour lenteur continue en arrière-plan jusqu'à son propre délai. Le parcours Factures fournisseurs et son OCR ne sont modifiés par aucun de ces correctifs.

## 12. Amendement du 03/12/2026 — dépôt délégué de factures clients (décision Nizar, lot local, non publié)

**Décision.** Un employé nommément habilité (au départ : une seule personne) peut **déposer** des factures et avoirs clients ; l'**administrateur valide** l'import. Le parcours Factures fournisseurs n'est pas modifié : son accès délégué existant (`docs/SUPPLIER-INTAKE.md`) s'active par configuration.

1. **Habilitation.** Variable serveur `INVOICE_IMPORT_DEPOSIT_EMPLOYEE_IDS` : liste JSON d'identifiants de **fiches employés**. Même règle que le dépôt fournisseur (fonction `resolveIntakeAccess`, réutilisée sans modification) : compte EMPLOYEE ou TEAM_LEADER, fiche listée, compte, fiche et société actifs, société active de session, drapeaux `INVOICE_IMPORT_ENABLED` et `BILLING_COMPLETE_ENABLED` allumés. Variable absente ou invalide : accès refusé. Un nom ou une adresse e-mail n'habilite jamais. Aucune migration.
2. **Ce que le déposant peut faire** (`/depot-factures-clients`) : créer un dépôt, y ajouter des PDF ou des photos (50 pièces au plus, ni export tabulaire ni archive), corriger sur ses lignes la nature (facture ou avoir), le numéro, le nom du client, les dates et les montants, retirer une ligne, annuler son dépôt, relire ses pièces tant que le dépôt est en attente.
3. **Ce qu'il ne peut pas faire.** Valider l'import ; rattacher une ligne à un client ou à un chantier, créer un client, trancher un doublon ou un conflit ; voir les factures, les factures importées, les totaux, les dépôts d'autrui ou un import de l'administrateur. La vue ne lui restitue que les anomalies propres à sa ligne : rien n'y révèle qu'une pièce existe déjà dans la société.
4. **Côté administrateur.** Le dépôt apparaît dans « Imports en cours » avec la mention « déposé par … , à valider » et s'ouvre dans l'aperçu habituel ; la validation, inchangée, enregistre l'administrateur comme auteur des pièces. Aucune notification n'est envoyée.
5. **Garde.** Chaque opération vérifie que le lot appartient au déposant (`createdById`, immuable) et à sa société, puis délègue au service d'import existant ; les corrections sont recopiées champ par champ. Fichiers : `src/lib/invoice-import/deposit-access.ts`, `deposit.service.ts`, `src/lib/actions/invoice-deposit.actions.ts`, `src/components/factures/InvoiceDeposit.tsx`, `src/app/(dashboard)/depot-factures-clients/**`. Menu : entrée « Dépôt factures clients » (Finance), résolue côté serveur.
6. **Limites connues.** Un dépôt peut lire des scans par l'OCR de l'import, comme un import administrateur : le plafond de 50 pièces borne un dépôt, pas le nombre de dépôts. Retirer l'accès : retirer l'identifiant de la variable puis republier ; les dépôts existants restent visibles de l'administrateur.
7. **Tests.** `tests/invoice-import/pg/deposit.pg.test.ts` (12 tests : habilitation, cloisonnement entre déposants et sociétés, corrections limitées, absence de voie de validation, validation par l'administrateur, plafond) ; menu dans `tests/invoice-import/review-fixes.test.ts`. Essai navigateur local : 21 contrôles sur 21.

