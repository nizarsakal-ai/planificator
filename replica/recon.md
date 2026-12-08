# Carte de reconnaissance : RH Manager (web + tablette + téléphone)

Périmètre proposé : le cœur RH — salariés, planning, pointage, congés, rapports et export Silae. La paie complète (bulletins) est mise de côté (voir « Hors périmètre »).
Pour : à confirmer par Nizar (voir « Décision à prendre » en bas).
Date : 2026-12-08

Méthode : sources publiques uniquement. Aucun compte créé, aucun code lu, aucun appel réseau copié. Les écrans internes sont déduits des captures que l'éditeur publie lui-même sur sa page d'accueil.

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | page d'accueil | https://rh.myprotech.fr/ | liste des fonctions, tarifs, FAQ, sécurité |
| 2 | inscription | https://rh.myprotech.fr/register | champs demandés, essai 14 jours, Google |
| 3 | connexion | https://rh.myprotech.fr/login | champ « Organisation » + e-mail + mot de passe |
| 4 | CGU | https://rh.myprotech.fr/cgu | éditeur : SBA SUPPORT (marque MYPROTECH) |
| 5 | confidentialité | https://rh.myprotech.fr/politique-de-confidentialite | cookies Meta/Google, PostHog |
| 6 | capture tableau de bord | https://rh.myprotech.fr/landing/dashboard-v2.png | menu latéral complet visible |
| 7 | capture salariés | https://rh.myprotech.fr/landing/collaborateurs-v2.png | liste, onglets, import Excel |
| 8 | capture congés | https://rh.myprotech.fr/landing/conges-v2.png | politique de congés + demandes |
| 9 | capture rapports | https://rh.myprotech.fr/landing/rapports-v2.png | tableau heures par salarié |
| 10 | visuel bulletin | https://rh.myprotech.fr/landing/fiche-de-paie.png | exemple de bulletin (données fictives) |
| 11 | visuels pointage | https://rh.myprotech.fr/landing/presences.png | badgeage téléphone avec carte |

Non trouvés : centre d'aide, journal des nouveautés, fiche App Store / Google Play, documentation d'API, avis publics. Le produit semble récent et peu référencé.

Captures de référence : non téléchargées dans `replica/screens/` (les liens ci-dessus suffisent pour l'instant). Elles ne serviront qu'à comparer les mises en page, jamais dans le clone.

## Boucle centrale

Un responsable planifie ses salariés, ceux-ci pointent (tablette, téléphone ou pointeuse), les congés sont validés, et à la fin du mois les heures, absences, primes et acomptes partent vers Silae en un clic.

## Écrans

Menu latéral observé : Tableau de bord, Salariés, Gestion de la Structure, Rapports, Planning, Disponibilités, Congés, Présences, Pointeuses, Signature, Messagerie, Tablettes, Acomptes (la liste continue sous le défilement).

| ID | écran | accès | rôle | composants clés | états vus |
| --- | --- | --- | --- | --- | --- |
| S01 | Page d'accueil publique | / | vendre, essai, démo | héros, vidéo, tarifs, FAQ, bandeau cookies | rempli |
| S02 | Inscription | /register | créer l'espace en 1 minute | prénom, nom, e-mail, entreprise, mot de passe, choix du forfait, bouton Google | vide |
| S03 | Connexion | /login | entrer dans l'espace | organisation, e-mail, mot de passe | vide |
| S04 | Tableau de bord RH | menu | vue d'ensemble | 4 cartes chiffres (salariés actifs, chefs d'équipe, présences du jour, congés en attente), courbe des effectifs, « Actions à effectuer », accès rapides | rempli |
| S05 | Salariés (liste) | menu | gérer les fiches | onglets Salariés / Chefs d'équipe, recherche, import Excel, bouton Ajouter, tableau (employé, poste, contact, contrat, statut), menu « … » | rempli |
| S06 | Fiche salarié | depuis S05 | dossier complet | infos, contrat, documents (déduit) | non vu |
| S07 | Gestion de la structure | menu | sites, services, équipes | (déduit) | non vu |
| S08 | Planning | menu | créer les créneaux | créneaux horaires par salarié, « à remplacer », suggestion du salarié idéal (vu sur le visuel) | partiel |
| S09 | Disponibilités | menu | les salariés déclarent quand ils sont libres | (déduit) | non vu |
| S10 | Congés | menu | politique + demandes | réglages par type (congés payés, RTT, repos compensateur : méthode de décompte, acquis/mois, plafond, début de période, congés anticipés), onglets En attente / Approuvés / Refusés / Tous, recherche, tri, boutons Refuser / Approuver, Nouvelle demande | rempli |
| S11 | Présences | menu | valider présences, absences, retards | (déduit de la FAQ) | non vu |
| S12 | Pointeuses | menu | brancher des pointeuses ZKTeco | (déduit des tarifs) | non vu |
| S13 | Tablettes | menu | déclarer une tablette de pointage | (déduit) | non vu |
| S14 | Pointage tablette | tablette | le salarié badge sur place | (vu en vidéo, non détaillé) | non vu |
| S15 | Pointage téléphone | téléphone | badger avec position sur carte | carte, bouton « Badger », créneau du jour | partiel |
| S16 | Rapports d'activité | menu | synthèse heures / absences / rémunération | choix du mois et des dates, recherche, filtre, Exporter ; colonnes : type de contrat, durée hebdo, taux horaire, base mensuelle, pauses, heures par semaine, travaillées, normales, nuit, supplémentaires | rempli |
| S17 | Signature électronique | menu | contrats, avenants, attestations | (déduit) | non vu |
| S18 | Messagerie | menu | discussion interne en temps réel | (déduit) | non vu |
| S19 | Acomptes | menu | demandes d'avance sur salaire | (déduit) | non vu |
| S20 | Notes de frais | menu (plus bas) | saisie et validation | (déduit des tarifs) | non vu |
| S21 | Documents | menu (plus bas) | documents salariés + rappels d'expiration | (déduit) | non vu |
| S22 | Paie | menu (plus bas) | périodes, calcul, contrôle, verrouillage | 4 étapes : collecter, calculer, contrôler, valider | non vu |
| S23 | Bulletin de paie | depuis S22 | bulletin imprimable | lignes de cotisations, récapitulatif, net payé, cumuls | visuel fictif |
| S24 | Journal d'activité | menu (plus bas) | trace des actions importantes | (déduit) | non vu |
| S25 | Notifications | cloche en haut | demandes et validations | (déduit) | non vu |
| S26 | Espace salarié | connexion salarié | ses plannings, congés, documents | (déduit) | non vu |

Seuls 5 écrans internes sont réellement vus ; les autres sont déduits des textes. Un essai gratuit de 14 jours ouvert par Nizar lui-même permettrait de voir tous les états (vide, erreur, téléphone).

## Parcours

```
F01 Créer son espace
    S01 -> S02 -> S04
    clics : 3
    cas limites : e-mail déjà utilisé, inscription Google, fin d'essai

F02 Ajouter des salariés
    S05 -> Ajouter (ou Importer Excel) -> S06
    clics : 3
    cas limites : fichier mal formé, doublon, plafond du forfait atteint (20 / 100)

F03 Planifier une semaine
    S08 -> créer un créneau -> choisir le salarié -> publier
    clics : 4 par créneau (estimé)
    cas limites : salarié indisponible ou en congé, dépassement d'heures, créneau à remplacer

F04 Pointer
    S14 ou S15 -> Badger (arrivée) -> Badger (départ)
    clics : 1 par badgeage
    cas limites : hors zone, oubli de départ, pas de créneau prévu, hors connexion

F05 Demander et valider un congé
    S26 -> Nouvelle demande -> S10 (responsable) -> Approuver / Refuser
    clics : 3 côté salarié, 1 côté responsable
    cas limites : solde insuffisant, chevauchement, congé anticipé la 1re année

F06 Valider les présences
    S11 -> corriger les écarts -> valider
    cas limites : retard, absence injustifiée, pointage manquant

F07 Clôturer le mois vers Silae
    S16 -> choisir la période -> Exporter (Excel ou format Silae)
    clics : 3
    cas limites : présences non validées, période verrouillée

F08 Faire signer un document
    S17 -> choisir le modèle et le salarié -> envoyer -> signature
    cas limites : refus, relance, document expiré

F09 Demander un acompte / une note de frais
    S26 -> demande -> S19 ou S20 (responsable) -> décision -> repris dans l'export
```

## Composants

| composant | variantes | états | utilisé sur |
| --- | --- | --- | --- |
| Menu latéral repliable | ouvert, replié | actif, survol | tous les écrans internes |
| Barre du haut | titre + sous-titre, pastille « En ligne », cloche, menu du compte | — | tous |
| Carte chiffre | avec lien « Consulter » | — | S04 |
| Courbe | sélecteur de période | — | S04 |
| Liste d'actions / accès rapides | ligne cliquable avec flèche | — | S04 |
| Onglets | simples, avec compteur | actif | S05, S10 |
| Champ de recherche | — | vide, rempli | S05, S10, S16 |
| Tableau | simple, large à défilement horizontal avec groupes de colonnes colorés | rempli | S05, S10, S16 |
| Pastille de statut | Actif, En attente, CDI/CDD | — | S05, S10, S16 |
| Avatar à initiales | couleurs variées | — | partout |
| Bouton | principal bleu, secondaire, vert Approuver, rouge Refuser, sombre Exporter | défaut, survol | partout |
| Liste déroulante | type de congé, tri, filtre | — | S10, S16 |
| Case à cocher | — | cochée, grisée | S10 |
| Sélecteur de dates | mois précédent/suivant, du… au… | — | S16 |
| Panneau repliable | « Politique de congés » | ouvert, fermé | S10 |
| Carte + bouton Badger | — | — | S15 |
| Bandeau cookies | Tout refuser / Tout accepter | — | S01 à S03 |

## Modèle de données déduit

```
Organisation  nom, forfait (Starter | Business | Entreprise), fin d'essai, limites
              preuve : S02, S03 (champ Organisation), tarifs ; confiance : haute

Utilisateur   prénom, nom, e-mail, mot de passe haché, rôle (RH | responsable | salarié)
              preuve : S02, section Sécurité ; confiance : haute

Salarié       nom, poste, service, téléphone, e-mail, contrat (CDI | CDD), date d'embauche,
              durée hebdo, taux horaire, base mensuelle, statut, chef d'équipe (oui/non)
              preuve : S05, S16 ; confiance : haute

Structure     sites / services / équipes
              preuve : entrée de menu, « plusieurs centres » ; confiance : moyenne

Créneau       salarié, début, fin, poste, pause, à remplacer
              preuve : visuels planning ; confiance : moyenne

Disponibilité salarié, jour, plage
              preuve : entrée de menu ; confiance : supposition

Pointage      salarié, heure, sens (arrivée | départ), source (tablette | téléphone | pointeuse),
              position
              preuve : S15, tarifs ; confiance : moyenne

Présence      salarié, jour, statut (présent | absent | retard), validée
              preuve : FAQ ; confiance : moyenne

Politique de congés  type, actif, décompte (ouvrables | ouvrés), acquis par mois,
              dotation annuelle, plafond, début de période, congés anticipés
              preuve : S10 ; confiance : haute

Demande de congé     salarié, type, du, au, durée en jours, statut
              preuve : S10 ; confiance : haute

Acompte, Note de frais   salarié, montant, date, statut, justificatif
              preuve : tarifs, menu ; confiance : moyenne

Document      salarié, type, fichier, date d'expiration, signature
              preuve : section Automatisation ; confiance : moyenne

Message, Notification, Journal d'activité
              preuve : menu, section Sécurité ; confiance : moyenne

Période de paie, Bulletin   mois, statut (ouverte | calculée | validée | verrouillée), lignes
              preuve : section Paie ; confiance : moyenne
```

Relations : Organisation 1-n Utilisateur, Salarié, Structure ; Salarié 1-n Créneau, Pointage, Présence, Demande de congé, Acompte, Note de frais, Document ; Période de paie 1-n Bulletin.

## Liste des fonctions

Voir `features.csv`. Indispensables : 22, souhaitables : 12, optionnelles : 6, écartées : 4.

La dernière colonne indique ce que Planificator fait déjà : après vérification du code, environ un tiers seulement existe tel quel (voir `architecture.md`). Planificator planifie à la journée ; RH Manager à l'heure.

## Hors périmètre

- Le nom « RH Manager », la marque MYPROTECH, le logo, les textes, les captures, la vidéo et les photos : propriété de SBA SUPPORT (CGU, article 4). Rien de tout cela n'est repris.
- Le calcul complet des bulletins de paie : activité réglementée de fait (taux de cotisations, conventions collectives, DSN). L'original lui-même le réserve à l'offre sur devis et s'appuie sur Silae. À écarter : on prépare la paie, on ne la calcule pas.
- Les déclarations d'embauche automatisées (DPAE) : dépend d'un accès URSSAF.
- Le support 24h/24 et le référent dédié : c'est un service humain, pas une fonction.
- Les conditions d'utilisation ne contiennent pas de clause interdisant de créer un produit concurrent ; je recommande malgré tout de rester sur les sources publiques.

## Taille

Écrans 26, parcours 9, entités 15. Points durs : planning avec remplacements, pointage multi-sources (tablette, téléphone avec position, pointeuses ZKTeco), règles de congés françaises, format d'import Silae, messagerie en temps réel.

Taille : L (environ un trimestre), même en complétant Planificator, en 6 lots (voir `architecture.md`).

## Décision à prendre

1. Appli neuve et séparée, ou ajout des fonctions manquantes dans Planificator.
2. Ouvrir (par Nizar) un essai gratuit de 14 jours pour voir les écrans non vus.
