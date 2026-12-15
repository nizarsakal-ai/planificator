# RB-PLAN-002 — Import de factures PDF : activation, contrôle et repli

| Champ | Valeur |
|---|---|
| **Identifiant** | RB-PLAN-002 |
| **Titre** | Import de factures clients et d'avoirs à partir de PDF |
| **Catégorie** | activation / rollback |
| **Statut** | **Projet — à valider** (rédigé le 24/11/2026 à partir du dépôt, non exercé par l'exploitation) |
| **Propriétaire fonctionnel** | Autorité Produit (facturation) |
| **Environnement concerné** | production, préproduction |
| **Date de création** | 2026-11-24 |
| **Date de dernière validation** | Aucune |
| **Prochaine date de revue** | À fixer à la validation |
| **Liens** | `docs/specs/billing/SPEC-INVOICE-IMPORT-001.md` (§3, §7, §9, §10), dossier de clôture `SPEC-INVOICE-IMPORT-001.closure-report.md` |

## Prérequis

- Migration `20261113120000_invoice_import_bank_verification` appliquée sur la base cible.
- `BILLING_COMPLETE_ENABLED=true` (la garde d'accès de l'import s'appuie sur la facturation complète).
- Accès aux variables d'environnement de l'hébergeur ; sauvegarde de la base avant tout script de correction de données.
- Lecture automatique des scans : `BILLING_OCR_ENABLED=true` et clé du prestataire OCR. Sans cela, l'import reste possible en saisie manuelle.

## Procédure d'activation

1. Vérifier que la migration est appliquée (table `imported_invoices` présente).
2. Poser `INVOICE_IMPORT_ENABLED=true` (valeur exacte) sur l'environnement, puis redéployer.
3. Ne pas poser `BANK_ACCOUNT_VERIFICATION_ENABLED` : hors périmètre (SPEC §10, sous-lot C).
4. Contrôler en tant qu'administrateur : Finance → Factures → « Importer des factures » visible ; dépôt d'un PDF de test ; aperçu ; annulation de l'import.

## Critères de succès

- Le bouton est visible pour ADMIN et SUPER_ADMIN de la société, absent pour les autres rôles.
- Un import validé crée les pièces dans « Factures importées », avec leur PDF, sans nouveau numéro Planificator, sans courriel, sans paiement ni écriture comptable.
- Réimporter le même fichier n'ajoute rien (lignes « Ignorée »).

## Opérations courantes

- Passage en masse de pièces « Non précisé » à « Payée » : depuis l'écran, par lot, après vérification de la liste (SPEC §9.2).
- Même opération par script, pour des données existantes : `scripts/imported-invoices-mark-paid.ts`. Simulation par défaut ; `--apply` exige `--backup-confirmed`, `--expected` et `--actor`.
- Requêtes de vérification des totaux : SPEC §9.

## Procédure d'arrêt ou rollback

1. Retirer `INVOICE_IMPORT_ENABLED` (ou toute valeur autre que `true`), redéployer : les écrans d'import et la liste des pièces importées disparaissent, la page Factures revient à son affichage antérieur.
2. Ne supprimer aucune donnée : la migration est additive et l'application précédente fonctionne avec les tables en place.
3. Retour au code antérieur possible sans retirer la migration.

## Risques

| Risque | Mitigation |
|---|---|
| Montant ou client mal lu dans un PDF | Aperçu obligatoire, contrôle HT + TVA = TTC, client à confirmer, rien n'est enregistré avant validation |
| Pièce importée deux fois | Identité unique (société, nature, numéro normalisé) ; un conflit n'écrase jamais l'existant |
| Import par CSV, Excel ou ZIP de données | Chemin non validé sur un export réel (sous-lot B) : à éviter en production |
| Scan envoyé au prestataire OCR | Même prestataire et même drapeau que les factures fournisseurs |

## Preuves de test

`npm run test:invoiceimport` et `npm run test:invoiceimport:pg`, exécutés par le job `release-gates` ; rejoués le 24/11/2026 sur `fe0f567` : 64/64 et 40/40.
