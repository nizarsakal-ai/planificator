# SPEC-INVOICE-IMPORT-001 — sous-lot A « Import de PDF » : dossier de clôture

| Champ | Valeur |
|---|---|
| **Statut** | **RELEASED — CLÔTURE DEMANDÉE PAR NIZAR LE 24/11/2026 — NON CLOS au sens ES-001 §26.** Voie retenue : revue indépendante et PRR, sans dérogation. Restent : correction des trois constats majeurs de la revue et validation de celle-ci par le Reviewer Indépendant (C5), PRR (C12), validation du runbook (C10) |
| **Date** | 24/11/2026 |
| **SPEC** | `docs/specs/billing/SPEC-INVOICE-IMPORT-001.md` (§3, §9, scission §10) |
| **Périmètre clos visé** | Import de factures clients et d'avoirs à partir de PDF (seuls ou en lot, scans compris), aperçu, validation, liste, totaux, statut « Payée » en masse |
| **Hors périmètre** | Sous-lot B (export tabulaire Tiime et autres logiciels), sous-lot C (vérification bancaire) — SPEC §10 |

Constats tirés du dépôt (`main` = `fe0f567`), de la CI et de l'historique des déploiements. Aucun accès à la base de production ni aux drapeaux pour établir ce dossier : l'usage réel est attesté par les demandes d'évolution tracées dans les PR, pas par une lecture de l'environnement.

## 1. Livraisons

| PR | Contenu | Migration |
|---|---|---|
| nizarsakal-ai/planificator#132 | Import (PDF, tableur, ZIP), aperçu, validation transactionnelle, table dédiée `imported_invoices`, PDF privés | `20261113120000_invoice_import_bank_verification` (additive) |
| nizarsakal-ai/planificator#169 | Client proposé d'après le nom du fichier, création groupée confirmée | Aucune |
| nizarsakal-ai/planificator#170 | Raisons de blocage regroupées, numéros illisibles repris du nom de fichier, doublons identiques exclus en un clic | Aucune |
| nizarsakal-ai/planificator#171 | Factures avec remise : HT net lu, ajustement HT = TTC − TVA | Aucune |
| nizarsakal-ai/planificator#172 | Pièces importées visibles sous la liste des factures | Aucune |
| nizarsakal-ai/planificator#173 | Pièces importées dans les totaux, statut « Payée » en masse, script `imported-invoices-mark-paid.ts` | Aucune |

Mise en service : #169 à #173 répondent à des retours d'usage des 18 et 19/11/2026 (46 PDF, 38 pièces importées, SPEC §9). Production : `main` (`fe0f567`) déployé, état READY (Vercel `dpl_TFjJM1dMTQMhRUqrZiNunZJ3bB4S`).

## 2. Critères MODULE CLOSED (ES-001 §26.2)

| # | Critère | État | Preuve ou manque |
|---|---|---|---|
| C1 | Spécification à jour | Fait | SPEC §3, §9 ; en-tête et §10 mis à jour le 24/11 |
| C2 | Contrats publics | Sans objet | Aucune API publique : Server Actions internes, schémas zod stricts |
| C3 | Definition of Done | **Partiel** | Revue de code non tracée pour #132 (C5) |
| C4 | Tests critiques verts en CI | Fait | `release-gates` exécute `test:invoiceimport` et `test:invoiceimport:pg` ; rejoués le 24/11 sur `fe0f567` : 64/64 et 40/40 |
| C5 | Revues requises | **Partiel** | Deux relectures du 24/11 par un agent à contexte séparé : périmètre en service (§6, GO sous réserve) puis lot correctif (GO sous réserve, aucun bloquant, 2 majeurs et 11 mineurs corrigés, SPEC §11.5). Elles préparent la revue : la validation du Reviewer Indépendant reste à obtenir |
| C6 | Isolation multi-tenant | Fait | `import.pg.test.ts` : lot, pièces, PDF et association de colonnes invisibles d'une autre société ; FK composites société ; client d'une autre société refusé en base |
| C7 | Transactions et intégrité | Fait | Validation tout ou rien, verrou optimiste, validations concurrentes (une seule gagne), contraintes SQL (montants, lien d'avoir, identité unique), invariance des tables de facturation, règlements, numérotation, courriers et comptabilité |
| C8 | Sécurité de base | Fait | Garde drapeau → session → rôle → société ; `companyId` issu de la session ; PDF servis par route authentifiée, `no-store`, type vérifié par signature |
| C9 | Observabilité minimale | **Partiel** | `history_logs` par lot importé et par changement de statut ; aucune métrique ni alerte dédiée |
| C10 | Runbook | **Partiel** | `docs/runbooks/RB-PLAN-002-import-factures-pdf.md` rédigé le 24/11, **à valider** par l'exploitation |
| C11 | Plan de rollback | Fait | Drapeau `INVOICE_IMPORT_ENABLED` éteint ⇒ fonctionnalité absente ; migration additive (SPEC §7) |
| C12 | PRR GO | **Manque** | Aucune PRR tracée (ES-001 §25) |
| C13 | Dette bloquante | **Partiel** | Trois constats majeurs corrigés en local (SPEC §11), et huit mineurs corrigés en local (SPEC §11), à relire, publier et déployer |
| C14 | Registre mis à jour | À faire à la clôture | État porté à `CLOSED` dans la SPEC une fois C5, C10 et C12 levés |

## 3. Verdict

Le sous-lot est en service et couvert par les tests, mais **ES-001 §26.3 interdit la clôture sans PRR**, et PLAN-GOVERNANCE-001 interdit à un agent de prononcer seul MODULE CLOSED. L'état normatif reste donc **RELEASED**.

Pour clore :

1. Relecture, publication et déploiement du lot correctif (M1 à M3, m1 à m8, SPEC §11), puis validation de la revue par le Reviewer Indépendant.
2. PRR selon ES-001 §25, verdict par l'Autorité PRR.
3. Validation du runbook RB-PLAN-002 (dates de validation et de revue).
4. Mise à jour de l'en-tête de la SPEC à `CLOSED` et annonce (ES-001 §26.5).

Décision du 24/11/2026 : pas de dérogation ; le statut reste RELEASED jusqu'à validation de la clôture.

## 4. Limites connues du périmètre clos (non bloquantes)

SPEC §9.5 : pas de date d'encaissement pour une pièce importée ; avoir importé non compensé dans le dû d'une facture Planificator ; vente ressaisie sous un autre numéro non détectable ; TVA, comptabilité et exports ne lisent pas les pièces importées.
L'OCR des scans dépend du drapeau `BILLING_OCR_ENABLED` ; il lit l'émetteur et les montants, pas le client.

## 5. Sous-lot B — constats du 24/11/2026 sur données fictives (pour le prochain lot)

Douze variantes fictives d'export « façon Tiime » passées dans le moteur actuel ; six correctes. Écarts :

| # | Cas | Résultat actuel | Conséquence |
|---|---|---|---|
| D1 | Export séparé par tabulations | Aucune ligne, colonnes proposées incohérentes, pas de message clair | Import bloqué |
| D2 | Plusieurs colonnes de TVA par taux | Seule la première est lue | Ligne bloquée, rien de faux importé |
| D3 | Statut « Brouillon » avec numéro | Importable en « Non précisé » | Une pièce non émise peut être importée |
| D4 | Une ligne par article | Lignes vues comme doublons | Lignes bloquées |
| D5 | Date en toutes lettres | Date manquante | Ligne bloquée |

Correctif proposé, non codé, dans l'ordre D1, D3, D2 (`tabular.ts`, `normalize.ts`, `analyze.ts`, `tests/invoice-import/unit.test.ts`) : séparateur tabulation propre à l'import sans toucher au lecteur des devis ; brouillons exclus par défaut avec anomalie visible ; TVA = TTC − HT quand les deux sont associés. D4 et D5 à décider au vu d'un export réel. Ces variantes sont des hypothèses : seul un export Tiime réel anonymisé dira lesquelles sont pertinentes.

## 6. Revue du 24/11/2026 (périmètre A, `main` = `fe0f567`)

Relecture en lecture seule par un agent à contexte séparé de l'auteur. Périmètre : `src/lib/invoice-import/**` hors `tabular.ts`, actions, pages et routes d'import, composants, script de statut, modèles et migration. Verdict : **GO sous réserve**. Aucune faille d'autorisation, d'isolation entre sociétés ni d'écrasement trouvée.

### Bloquant

Aucun.

### Majeur

| # | Constat | Scénario | Correctif suggéré | État |
|---|---|---|---|---|
| M1 | Doublon possible au réimport quand le numéro ou la nature a été corrigé au premier import (`analyze.ts`, `import.service.ts`) : l'identité est (nature, numéro) et un PDF déjà rattaché est réutilisé sans alerte | Le même PDF redéposé ressort avec la valeur non corrigée : seconde pièce créée, totaux doublés | Anomalie bloquante quand le fichier de la ligne est déjà lié à une pièce d'identité différente | Tracé dans le code. **Corrigé en local le 24/11** (SPEC §11.1), reproduit puis prouvé sur base jetable ; non publié |
| M2 | Lecture de texte PDF fausse sans alerte (`pdf-extract.ts`) : « TVA 20,00 % 200,00 » sans « Total TTC » donne TVA = 20,00 et TTC = 1 020,00 ; « Avoir n° … déduit » classe une facture en avoir ; « Date de livraison » prise comme date d'émission | Ligne cohérente, donc importable avec des valeurs fausses | Ne pas lire un taux comme un montant, ne pas compléter un TTC non lu sans le marquer, anomalie « valeurs lues automatiquement, à vérifier » | Reproduit par exécution, deux fois. **Corrigé en local le 24/11** (SPEC §11.2) ; non publié |
| M3 | Un ZIP de scans déclenche un appel OCR par pièce, en série, dans une seule action, sans plafond (`import.service.ts`) | Dépassement de durée : lot vide, fichiers orphelins en base, appels OCR payés, tout à refaire | Plafonner les extractions OCR par appel et enregistrer le lot par tranches | Reproduit avec un OCR fictif (lot vide, 8 pièces orphelines non supprimées par l'annulation, 12 lectures refaites). **Corrigé en local le 24/11** (SPEC §11.3) ; non publié |

### Mineur

Les huit constats sont corrigés en local le 24/11 (SPEC §11.4), chacun avec son test ; non publiés.

| # | Constat |
|---|---|
| m1 | Un avoir scanné est toujours proposé comme facture (l'OCR ne renvoie jamais la nature « avoir ») |
| m2 | Client attribué sans confirmation quand son nom figure dans le texte du PDF |
| m3 | Fichiers et lots abandonnés jamais purgés ; l'annulation relit tous les lots en aperçu |
| m4 | Une clé de correction envoyée à `undefined` par un appel forgé rend l'aperçu du lot inaffichable (société de l'appelant uniquement) |
| m5 | Chantier vérifié dans la société, pas par rapport au client |
| m6 | Ajout du PDF manquant sans contrôle du nombre de lignes mises à jour |
| m7 | Message « importée par un autre utilisateur » pour toute violation d'unicité |
| m8 | `?page=Infinity` sur la liste des pièces importées : erreur 500 |

### Garanties contrôlées et conformes

Garde d'accès sur toutes les actions, pages et routes ; identifiants (lot, client, chantier, fichier, facture) bornés à la société de session ; aucune écriture dans `invoices`, `invoice_payments`, `document_counters`, `billing_mail_logs`, la comptabilité ni `supplier_invoices` ; un conflit n'écrase jamais ; validation atomique sans appel lent dans la transaction ; montants en BigInt, signe des avoirs porté par la nature ; PDF privés ; bornes du lecteur ZIP ; schémas zod stricts ; journaux sans donnée de facture.

### Non vérifié par la revue

Tests PostgreSQL (rejoués séparément le même jour : 40/40) ; durée maximale réelle des actions sur la plateforme ; comportement de `unpdf` face à un PDF malveillant ; prestataire OCR réel ; rendu d'un aperçu de 2 000 lignes.
