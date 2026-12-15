# Parité avec l'application d'origine (10/12/2026, après le lot 26)

Comparaison des fonctions RH de Planificator (lots 1 à 26 et recette) avec la liste des
fonctions relevée au départ (`features.csv`). Parité veut dire « fait le même travail », pas « a le même aspect ».

## Résultat

- **Score de fonctions : 91,7 sur 100** (90,6 avant le lot 26 : messagerie en temps réel, la ligne devient « faite » ; 89,1 avant le lot 25 : base mensuelle et pauses ajoutées au rapport d'activité, la ligne devient « faite » ; inchangé aux lots 22 à 24 ; 88,0 avant le lot 21 : plusieurs entreprises sur un même compte, la ligne devient « faite » ; 87,0 avant le lot 20 : inscription avec Google, la ligne devient « faite » ; 85,9 avant le lot 19 : connexion Google passée de « absente » à « partielle » ; inchangé au lot 18 ; 84,9 avant le lot 17, 83,9 avant le lot 11, 81,8 avant le lot 10, 79,7 avant le lot 9, 76,0 avant le lot 8, 69,8 avant le lot 7 ; 40 fonctions comptées ; indispensables pesées 3, utiles 2, accessoires 1 ; une
  fonction partielle compte pour moitié).
- **Fonctions indispensables : 20 faites sur 22** (19 avant le lot 25, inchangé aux lots 9 à 24 ; 18 avant le lot 8, 14 avant le lot 7). Les 2 autres existent mais sont partielles ;
  aucune n'est absente.
- Laissées de côté exprès, hors score : bulletins de paie complets, déclarations d'embauche, assistance humaine 24 h/24,
  marque et visuels de l'original.

**Verdict : pas encore au niveau de l'original** selon la règle du barème (toutes les fonctions indispensables
complètes et 80 points) : les 80 points sont passés au lot 9, il reste les 2 fonctions indispensables partielles. Aucune anomalie bloquante ouverte. Ce verdict mesure l'équivalence avec l'original ; il ne dit
pas que les fonctions livrées sont inutilisables : elles sont en production et testées.

Correction faite pendant ce relevé : la matrice notait « non » des fonctions que Planificator avait déjà. Chacune a été
revérifiée dans le code avant d'être comptée. Une note était fausse et a été corrigée dans l'autre sens : Planificator
signe les devis, pas les contrats des salariés ; la signature des contrats est donc comptée absente.

## Par domaine, du plus faible au plus fort

| Domaine | Score | Fonctions |
| --- | --- | --- |
| facturation | 0.0 | 1 |
| vente | 25.0 | 2 |
| démarrage | 81.2 | 3 |
| rapports | 83.3 | 3 |
| documents | 85.7 | 3 |
| pointage | 92.9 | 3 |
| sécurité | 100.0 | 3 |
| structure | 100.0 | 2 |
| tableau de bord | 100.0 | 2 |
| salariés | 100.0 | 4 |
| planning | 100.0 | 3 |
| présences | 100.0 | 1 |
| congés | 100.0 | 4 |
| rémunération | 100.0 | 2 |
| salarié | 100.0 | 1 |
| paie | 100.0 | 1 |
| communication | 100.0 | 2 |

## Ce qui manque, dans l'ordre où le construire

Indispensables, aujourd'hui partielles :

1. **Export Silae** — format générique ; le modèle réel du cabinet n'a pas été reçu, donc non validé dans Silae.
2. **Inscription avec essai gratuit** — inscription sans essai ni forfait (hors chantier).

Fait au lot 25 : le rapport d'activité a toutes les colonnes de l'original (base mensuelle et pauses ajoutées) ; temps
partiel (lots 11 et 22) et règles de convention (lots 23 et 24) traités ; les majorations restent calculées par le cabinet.

Faites au lot 7 : planning par créneaux (modifier, copier une semaine, prévenir le salarié), fiche salarié (contrat
visible et modifiable), présences (chefs d'équipe, pour leur équipe), tableau de bord (ce qui attend une décision).

Faites au lot 8 : soldes de congés (demi-journées, report plafonné des jours non pris), remplacement proposé au salarié
qui accepte ou refuse, écran du journal d'activité.

Faites au lot 9 : acompte demandé par le salarié depuis son espace, courbe des effectifs, demi-journées comptées 0,5
jour dans la pré-paie.

Faites au lot 10 : signature du contrat ou d'un avenant par le salarié (signature électronique simple, sur les termes
et le texte saisis), services de l'entreprise.

Utiles : signature des contrats sans certificat qualifié (le PDF du document signé est fait au lot 13) ; forfaits payants
(absents, hors chantier) ; la messagerie (temps réel au lot 26, pièce jointe au lot 18) est faite. L'import Excel est complet au lot 17
(contrats, équipes et chefs d'équipe).

Accessoires : plusieurs sociétés sur un compte, tarifs et demande de démo sur la page d'accueil,
liaison directe avec une pointeuse.

## Comparaison des écrans

Non faite. Aucune capture de référence de l'original n'a été enregistrée (`replica/screens/` n'existe pas) : le relevé
initial s'est appuyé sur ses pages publiques, sans compte. Un score de mise en page serait inventé. L'aspect de
Planificator suit de toute façon sa propre charte graphique, pas celle de l'original.

## Différences de comportement

| Parcours | L'original (d'après ses pages publiques) | Planificator | Décision |
| --- | --- | --- | --- |
| Planifier | créneau modifiable, salarié prévenu | créneau modifiable ; semaine copiable ; le salarié reçoit un message à la publication et quand un créneau publié change | corrigé au lot 7 |
| Remplacer | propose le créneau au salarié idéal | classe les salariés libres ; le responsable confie | à garder pour l'instant |
| Pointer | zone autorisée autour du lieu de travail | position enregistrée ; distance au chantier montrée au responsable et repère au-delà de 300 m ; rien n'est refusé | signalé au lot 14 ; blocage à décider |
| Congé | — | une demande n'est pas bloquée si le solde est insuffisant : le solde passe en rouge, le responsable décide | à garder (voulu) |
| Clôturer le mois | export au format Silae | export générique à codes réglables ; clôture refusée tant qu'un pointage est incomplet | à valider avec le cabinet |
| Messagerie | temps réel | 2 secondes de retard au plus, flux poussé par le serveur (lot 26) ; l'auteur modifie ou supprime son message pendant 15 minutes (lot 16) ; pièce jointe PDF ou image, 3 Mo au plus (lot 18) | fait |

Le nombre de clics de l'original n'a pas pu être mesuré sans compte ; il n'est donc pas comparé.

## Les prochaines choses à construire

Les points 3 et 4 de la version précédente sont faits (lot 9). Restent, par ordre d'utilité :

1. Format Silae réel, dès réception du modèle du cabinet.
2. Rapport d'activité : règle des heures supplémentaires et complémentaires validée par le cabinet (le temps partiel
   est fait au lot 11, les jours fériés sont montrés au lot 12 et leurs heures comptées à part dans la pré-paie au lot 15, sans majoration).
3. Filtre par service : fait dans le rapport (lot 11) et dans le planning (lot 12). Les rappels d'échéance reliés aux
   documents RH, avec e-mail, sont faits (lot 11 ; e-mail éteint par défaut).
4. Signature des contrats : joindre le fichier PDF du contrat à la demande.
5. Import Excel : fait (contrats au lot 12, équipes et chefs d'équipe au lot 17).

L'essai gratuit et les forfaits payants restent hors chantier.
