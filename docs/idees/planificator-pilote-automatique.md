# Planificator Pilote — vendre le travail fait, pas l'outil

Idée tirée de la vidéo « Vends le pilote automatique, pas le copilote » (23/12/2026), appliquée à Planificator.

## 1. L'idée en une phrase

Au lieu de vendre seulement un abonnement « logiciel par utilisateur », Planificator vend **des résultats livrés chaque mois** à des PME d'événementiel et de services (comme GALYA EVENTS) : « vos factures sont parties et encaissées », « votre pré-paie est prête », « vos factures fournisseurs sont rangées ». L'IA et les automatismes de Planificator font l'essentiel ; un humain vérifie avant livraison.

Pour le client, c'est un **service clé en main** (comme une assistante administrative externalisée).
Pour nous, c'est du **logiciel** : la marge d'un logiciel, au prix d'un service.

## 2. Pourquoi Planificator est bien placé

L'essentiel des briques existe déjà et tourne en production :

| Résultat vendu | Ce que Planificator fait déjà |
|---|---|
| Factures émises et transmises | devis → factures, acomptes, avoirs ; Factur-X ; transmission Super PDP (lots FX1, PA1-PA14) |
| Encaissements suivis | paiements, relances automatiques, rapprochement bancaire, statut « encaissée » déclaré |
| Factures fournisseurs traitées | réception Super PDP, lecture Factur-X sans OCR, OCR sinon, refus/litige/approbation transmis |
| Pré-paie prête | planning, heures, nuit, dimanches, fériés, convention GALYA, export Excel |
| Dossier salarié à jour | pièces obligatoires, dates de fin, relances |
| Achats et stock | import de factures d'achat, lignes reprises, stock |

Il manque surtout **l'emballage « service »** : un tableau de bord « mission du mois », un contrôle humain avant livraison et un rapport envoyé au client.

## 3. Les offres (simples, au forfait, pas par utilisateur)

| Offre | Résultat promis chaque mois | Prix de départ indicatif |
|---|---|---|
| **Pilote Facturation** | toutes les factures émises, transmises par la plateforme agréée, relancées ; encaissements déclarés ; rapport mensuel | 190 € HT / mois |
| **Pilote Pré-paie** | heures contrôlées et variables de paie prêtes pour le cabinet de paie, avant le 25 du mois | 9 € HT / salarié / mois (minimum 150 €) |
| **Pilote Fournisseurs** | factures reçues lues, vérifiées, classées « à payer » ; anomalies signalées au gérant | 140 € HT / mois |
| **Pilote complet** | les trois, plus un point mensuel de 15 minutes | 390 € HT / mois |

À comparer : une assistante administrative à mi-temps coûte environ 1 500 à 2 000 € par mois chargés. Les prix sont à confirmer avec deux ou trois clients tests.

## 4. Comment ça marche, côté client

1. **Mise en route (1 semaine)** : on branche ses comptes (banque, Super PDP, salariés, clients). Frais de mise en route : 290 € HT.
2. **Chaque jour** : Planificator travaille seul (passage du matin : factures reçues, encaissements, relances).
3. **Chaque mois** : un rapport « Mission accomplie » arrive par e-mail : ce qui a été fait, ce qui attend sa décision (2 ou 3 boutons au plus).
4. **Le client ne fait que décider** : valider une facture douteuse, accepter un litige. Jamais de saisie.

## 5. Comment ça marche, côté nous

- **Automatique d'abord** : tout ce qui est sûr part seul.
- **File de contrôle** : ce qui est incertain (OCR peu sûr, montant qui ne colle pas, salarié sans pièce) tombe dans une file « à vérifier » traitée par un opérateur (Nizar au début, puis une assistante).
- **Indicateur clé** : temps humain par client et par mois. Objectif : moins de 30 minutes. C'est lui qui fait la marge.

## 6. Ce qu'il faut construire (par lots, dans l'ordre)

1. **Lot S1 — Tableau « Mission du mois »** par société : tâches faites, tâches en attente, retards. Lecture seule, à partir des données existantes.
2. **Lot S2 — File de contrôle opérateur** : tout ce qui demande un œil humain, toutes sociétés clientes confondues, avec un bouton « vérifié ».
3. **Lot S3 — Rapport mensuel par e-mail** au gérant (service d'envoi Resend déjà en place).
4. **Lot S4 — Offres et facturation au forfait** des clients du service (les factures de Planificator elles-mêmes, avec Planificator).
5. **Lot S5 — Page de vente** « Planificator Pilote » sur planificatorpro.fr.
6. **Lot S6 — Temps humain par société** (fait le 23/12/2026) : sur la file de contrôle, le temps passé par société pour le mois en cours et le précédent, comparé à l'objectif de 30 minutes. Aucune saisie, aucune nouvelle table : il est estimé d'après les « vérifié » (l'écart entre deux contrôles d'une même personne s'il est sous 10 minutes, sinon 2 minutes pour le premier contrôle d'une séance). Le temps passé hors de la file n'est pas compté.
7. **Lot S7 — Historique repris hors de la file de contrôle** (fait le 24/12/2026) : les factures fournisseurs et opérations bancaires entrées avant le début du service (réglage PILOT_REPORT_SINCE, le même que le rapport mensuel) ne remplissent plus la file ; elles sont comptées par société dans un encadré gris, avec un lien vers chaque liste. Avant, la file lisait les 500 plus anciennes et les pièces récentes pouvaient en sortir.
8. **Lot S8 — Mission du mois alignée sur le rapport** (24/12/2026) : la page « Mission du mois » met l'historique repris à part, sur une ligne grise, comme l'e-mail mensuel (même réglage PILOT_REPORT_SINCE). Le gérant voit à l'écran les mêmes chiffres que dans son rapport.

## 7. Attention : ce qu'on n'a pas le droit de promettre

- **La comptabilité pour autrui** (tenir les comptes, faire le bilan) est réservée aux experts-comptables en France. Donc on ne vend pas « on boucle ta compta », mais « vos factures, encaissements et pièces sont prêts pour votre expert-comptable ». Ou on s'associe à un cabinet partenaire.
- **La paie** : on prépare les variables ; les bulletins restent faits par le cabinet de paie ou le logiciel de paie du client, sauf partenariat.
- **Responsabilité** : contrat de service clair (ce qui est fait, délais, ce qui reste au client), et assurance responsabilité civile professionnelle.

## 8. Premier pas proposé

Tester le **Pilote Facturation** pendant 2 mois chez GALYA EVENTS (déjà sur Planificator), mesurer le temps humain réel, puis le proposer à 3 entreprises d'événementiel voisines.

**Décision du 24/12/2026 : essai interne, sans facture.** GALYA EVENTS est l'éditeur de Planificator (mentions légales) : c'est elle qui vend le service, elle ne peut donc pas se le facturer. Pas de « société Planificator » à créer : ce serait la même entreprise.

- Rapport mensuel envoyé aux administrateurs de GALYA le 1er février 2027 (janvier) et le 1er mars 2027 (février). L'historique importé en décembre est compté à part (réglage `PILOT_REPORT_SINCE` = 2027-01-01).
- Temps humain mesuré sur la file de contrôle pendant ces deux mois.
- Premier abonnement facturé : une autre entreprise, cliente de GALYA. Créer chez GALYA son client et son chantier « Abonnement Pilote », puis choisir son offre sur la page Abonnements Pilote. Les factures restent des brouillons jusqu'à l'accord du gérant.
