# Facture électronique Factur-X (lot FX1, 16/12/2026)

## Ce que fait le lot

Une pièce émise (facture, facture d'acompte ou avoir) se télécharge au format Factur-X depuis sa fiche. Deux nouveaux boutons apparaissent à côté de « PDF » ; les brouillons n'en ont pas :

- **Factur-X** : le PDF habituel, avec le fichier `factur-x.xml` joint (relation « Data ») et les métadonnées XMP Factur-X ;
- **XML** : les données seules.

Route : `GET /api/pdf/facture/[id]?format=facturx` ou `?format=xml`. Sans paramètre, le PDF ne change pas.

## Données

- Profil **EN 16931**, syntaxe CII D16B.
- Types de pièce : 380 facture, 386 acompte, 381 avoir.
- **Identités et mentions** : on prend celles qui ont été figées à l'émission (le snapshot du PDF). Pour une pièce émise avant les snapshots, on prend les fiches actuelles.
- **Montants** : même calcul que le PDF (`computeDocumentTotals`). Une pièce dont les totaux stockés ne correspondent pas aux lignes est refusée (409), comme pour le PDF.
- **TVA** :
  - S : taux normal ;
  - AE : autoliquidation ;
  - E : franchise en base, art. 293 B ;
  - Z : taux nul.
- **Remises** : la remise de ligne reste sur la ligne ; la remise globale est répartie par taux de TVA.
- **Déduction d'acompte** : quantité négative, prix positif.
- **Paiement** : virement (code 58) avec l'IBAN et le BIC ; conditions et échéance ; référence de commande du client.
- **Avoir** : la facture d'origine est citée.

## Contrôles

Avant de produire le fichier, Planificator vérifie :

- le nom et le SIREN de l'entreprise ;
- son numéro de TVA (sauf en franchise) ;
- son adresse ;
- le nom du client ;
- le numéro de TVA du client en cas d'autoliquidation ;
- la présence de lignes ;
- la facture d'origine d'un avoir.

Si quelque chose manque, la réponse (422) liste les manques en français. Le PDF habituel reste disponible.

Lecture seule ; l'accès est limité à la société de la session (`requireBillingRoute`, requête filtrée sur `companyId`). Ni migration ni drapeau.

## Vérifications

- `npm run test:billing:einvoice` : 12 tests (XML bien formé, cohérence des totaux EN 16931, catégories de TVA, avoir, acompte, contrôles, lecture des identités figées, pièce jointe PDF, câblage).
- Non-régression : `test:billing:pdf` 61/61, `test:billing:c2` 13/13.
- Démonstration sur une base PostgreSQL locale jetable, avec une vraie émission :
  - brouillon refusé ;
  - pièce sans numéro de TVA signalée comme incomplète ;
  - pièce d'une autre société introuvable ;
  - pièce complète produite (HT 622,50 €, TVA 118,50 €, TTC 741,00 €).

## Limites

- La conformité **PDF/A-3** stricte (polices incorporées, profil de couleurs) n'est pas certifiée. Le XML porte toutes les données. La validation par le schéma officiel et les règles Schematron n'a pas été faite hors ligne.
- Il n'y a **pas de transmission** par une plateforme agréée. Réforme : réception obligatoire depuis septembre 2026, émission pour les PME à partir de septembre 2027. Le fichier se dépose sur la plateforme choisie par l'entreprise ; la brancher sera un autre lot.
- Les mentions propres à la norme française complémentaire (cadre de facturation, etc.) ne sont pas ajoutées.
