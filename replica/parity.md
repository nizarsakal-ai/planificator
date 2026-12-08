# Parité avec l'application d'origine (08/12/2026, après le lot 7)

Comparaison des fonctions RH de Planificator (lots 1 à 7 et recette) avec la liste des
fonctions relevée au départ (`features.csv`). Parité veut dire « fait le même travail », pas « a le même aspect ».

## Résultat

- **Score de fonctions : 76,0 sur 100** (69,8 avant le lot 7 ; 40 fonctions comptées ; indispensables pesées 3, utiles 2, accessoires 1 ; une
  fonction partielle compte pour moitié).
- **Fonctions indispensables : 18 faites sur 22** (14 avant le lot 7). Les 4 autres existent mais sont partielles ;
  aucune n'est absente.
- Laissées de côté exprès, hors score : bulletins de paie complets, déclarations d'embauche, assistance humaine 24 h/24,
  marque et visuels de l'original.

**Verdict : pas encore au niveau de l'original** selon la règle du barème (toutes les fonctions indispensables
complètes et 80 points). Aucune anomalie bloquante ouverte. Ce verdict mesure l'équivalence avec l'original ; il ne dit
pas que les fonctions livrées sont inutilisables : elles sont en production et testées.

Correction faite pendant ce relevé : la matrice notait « non » des fonctions que Planificator avait déjà. Chacune a été
revérifiée dans le code avant d'être comptée. Une note était fausse et a été corrigée dans l'autre sens : Planificator
signe les devis, pas les contrats des salariés ; la signature des contrats est donc comptée absente.

## Par domaine, du plus faible au plus fort

| Domaine | Score | Fonctions |
| --- | --- | --- |
| facturation | 0.0 | 1 |
| vente | 25.0 | 2 |
| structure | 33.3 | 2 |
| démarrage | 56.2 | 3 |
| documents | 57.1 | 3 |
| rapports | 66.7 | 3 |
| tableau de bord | 75.0 | 2 |
| rémunération | 75.0 | 2 |
| communication | 80.0 | 2 |
| planning | 85.7 | 3 |
| sécurité | 87.5 | 3 |
| congés | 87.5 | 4 |
| salariés | 90.9 | 4 |
| pointage | 92.9 | 3 |
| présences | 100.0 | 1 |
| salarié | 100.0 | 1 |
| paie | 100.0 | 1 |

## Ce qui manque, dans l'ordre où le construire

Indispensables, aujourd'hui partielles :

1. **Soldes de congés** — pas de demi-journée, pas de report automatique en fin de période.
2. **Rapport d'activité** — temps partiel et conventions collectives non traités ; règle par défaut à faire contrôler.
3. **Export Silae** — format générique ; le modèle réel du cabinet n'a pas été reçu, donc non validé dans Silae.
4. **Inscription avec essai gratuit** — inscription sans essai ni forfait (hors chantier).

Faites au lot 7 : planning par créneaux (modifier, copier une semaine, prévenir le salarié), fiche salarié (contrat
visible et modifiable), présences (chefs d'équipe, pour leur équipe), tableau de bord (ce qui attend une décision).

Utiles : signature électronique des contrats et avenants (absente) ; connexion Google (absente) ; forfaits payants
(absents, hors chantier) ; messagerie sans vrai temps réel ni pièce jointe ; rappels d'échéance non reliés aux fichiers
du coffre et sans e-mail ; remplacement sans proposition au salarié ; acompte non demandable par le salarié ; import
Excel sans contrats ni chefs d'équipe ; journal d'activité sans écran de consultation ; pas de « services » dans la
structure.

Accessoires : courbe des effectifs, plusieurs sociétés sur un compte, tarifs et demande de démo sur la page d'accueil,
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
| Pointer | zone autorisée autour du lieu de travail | position enregistrée, aucune zone contrôlée | à décider |
| Congé | — | une demande n'est pas bloquée si le solde est insuffisant : le solde passe en rouge, le responsable décide | à garder (voulu) |
| Clôturer le mois | export au format Silae | export générique à codes réglables ; clôture refusée tant qu'un pointage est incomplet | à valider avec le cabinet |
| Messagerie | temps réel | jusqu'à 5 secondes de retard | à garder pour l'instant |

Le nombre de clics de l'original n'a pas pu être mesuré sans compte ; il n'est donc pas comparé.

## Les prochaines choses à construire

Les cinq points de la version précédente de ce relevé sont faits (lot 7). Restent, par ordre d'utilité :

1. Demi-journées et report de fin de période pour les soldes de congés.
2. Format Silae réel, dès réception du modèle du cabinet.
3. Rapport d'activité : temps partiel, et règle des heures supplémentaires validée par le cabinet.
4. Proposition du remplacement au salarié (aujourd'hui le responsable confie lui-même le créneau).
5. Écran de consultation du journal d'activité.

L'essai gratuit et les forfaits payants restent hors chantier.
