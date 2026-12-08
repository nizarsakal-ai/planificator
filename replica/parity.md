# Parité avec l'application d'origine (08/12/2026)

Comparaison des fonctions RH de Planificator (lots 1 à 6 et recette, branche principale `e6ed421`) avec la liste des
fonctions relevée au départ (`features.csv`). Parité veut dire « fait le même travail », pas « a le même aspect ».

## Résultat

- **Score de fonctions : 69,8 sur 100** (40 fonctions comptées ; indispensables pesées 3, utiles 2, accessoires 1 ; une
  fonction partielle compte pour moitié).
- **Fonctions indispensables : 14 faites sur 22.** Les 8 autres existent mais sont partielles ; aucune n'est absente.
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
| tableau de bord | 37.5 | 2 |
| présences | 50.0 | 1 |
| démarrage | 56.2 | 3 |
| documents | 57.1 | 3 |
| planning | 64.3 | 3 |
| rapports | 66.7 | 3 |
| rémunération | 75.0 | 2 |
| salariés | 77.3 | 4 |
| communication | 80.0 | 2 |
| sécurité | 87.5 | 3 |
| congés | 87.5 | 4 |
| pointage | 92.9 | 3 |
| salarié | 100.0 | 1 |
| paie | 100.0 | 1 |

## Ce qui manque, dans l'ordre où le construire

Indispensables, aujourd'hui partielles :

1. **Planning par créneaux** — modifier un créneau (aujourd'hui : supprimer puis recréer), copier une semaine, prévenir
   le salarié quand sa semaine est publiée.
2. **Fiche salarié** — le contrat n'apparaît pas sur la fiche de l'employé et ne se modifie pas.
3. **Présences à valider** — réservé aux administrateurs : ouvrir aux chefs d'équipe pour leur équipe ; aucune alerte.
4. **Tableau de bord** — ne reprend pas les présences à valider, les échéances, les créneaux à remplacer.
5. **Soldes de congés** — pas de demi-journée, pas de report automatique en fin de période.
6. **Rapport d'activité** — temps partiel et conventions collectives non traités ; règle par défaut à faire contrôler.
7. **Export Silae** — format générique ; le modèle réel du cabinet n'a pas été reçu, donc non validé dans Silae.
8. **Inscription avec essai gratuit** — inscription sans essai ni forfait (hors chantier).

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
| Planifier | créneau modifiable, salarié prévenu | créneau à supprimer puis recréer ; le salarié voit ses horaires mais n'est pas prévenu | à corriger |
| Remplacer | propose le créneau au salarié idéal | classe les salariés libres ; le responsable confie | à garder pour l'instant |
| Pointer | zone autorisée autour du lieu de travail | position enregistrée, aucune zone contrôlée | à décider |
| Congé | — | une demande n'est pas bloquée si le solde est insuffisant : le solde passe en rouge, le responsable décide | à garder (voulu) |
| Clôturer le mois | export au format Silae | export générique à codes réglables ; clôture refusée tant qu'un pointage est incomplet | à valider avec le cabinet |
| Messagerie | temps réel | jusqu'à 5 secondes de retard | à garder pour l'instant |

Le nombre de clics de l'original n'a pas pu être mesuré sans compte ; il n'est donc pas comparé.

## Les cinq prochaines choses à construire

1. Modifier un créneau et copier une semaine.
2. Notification au salarié à la publication de sa semaine.
3. Contrat visible et modifiable sur la fiche de l'employé.
4. Présences ouvertes aux chefs d'équipe, pour leur équipe seulement.
5. Tableau de bord : présences à valider, échéances proches, créneaux à remplacer.

Ces cinq points portent sur trois fonctions indispensables aujourd'hui partielles et une quatrième en partie.
