# Modèle d'analyse d'impact (AIPD) : pointage avec position sur Planificator

*Modèle du 11/12/2026, fourni par l'éditeur de Planificator à chaque entreprise cliente. À relire par un juriste. Base : RGPD art. 35 et 28 ; liste CNIL des traitements soumis à AIPD (délibération n° 2018-327 du 11/10/2018) ; lignes directrices WP248 rév. 01 ; Code du travail L1121-1, L1222-4, L2312-8 et L2312-38 ; CNIL, contrôle de l'activité des salariés et géolocalisation.*

*Pourquoi ce document : la position d'un salarié est une donnée « hautement personnelle » et les salariés sont des personnes « vulnérables » face à leur employeur. Ces deux critères réunis rendent l'AIPD nécessaire avant d'activer le pointage avec position. **L'AIPD est faite et signée par l'entreprise cliente**, qui est l'employeur et le responsable du traitement. L'éditeur de Planificator, sous-traitant, a prérempli ce qui relève du logiciel ; les passages [À COMPLÉTER] relèvent de l'entreprise. Ce modèle ne remplace pas l'AIPD de l'entreprise : il en est la base.*

---

**Entreprise (responsable du traitement) :** [À COMPLÉTER : raison sociale, adresse, SIRET]
**Personne qui conduit l'analyse :** [À COMPLÉTER : nom, fonction]
**Délégué à la protection des données (s'il existe) :** [À COMPLÉTER]
**Date de l'analyse :** [À COMPLÉTER] — **à faire avant la première utilisation**, puis à revoir en cas de changement important et au moins tous les 3 ans.

## 1. Description du traitement

**Finalités**
1. Décompter le temps de travail des salariés (obligation de l'employeur, Code du travail L3171-2 et suivants) et préparer la paie.
2. Vérifier que le pointage a bien été fait sur le chantier prévu, et prouver la présence des équipes auprès des clients.

**Personnes concernées :** les salariés de l'entreprise qui pointent avec leur téléphone. Nombre : [À COMPLÉTER].

**Données traitées, pour chaque pointage fait sur téléphone**
- heure, chantier choisi, identité du salarié, commentaire éventuel ;
- **position GPS (latitude, longitude) à l'instant du pointage seulement** ;
- **distance calculée** entre cette position et l'adresse du chantier, et indication « dans la zone » ou « Loin du chantier » au-delà de **300 mètres**.

Les pointages faits **sur la tablette du chantier** (nom + code personnel) ou **avec un badge** n'enregistrent **aucune position**.

**Fonctionnement technique (rempli par l'éditeur)**
- La position est demandée au téléphone **uniquement au moment où le salarié appuie sur « Pointer »**, avec l'autorisation « pendant l'utilisation de l'application ». **Aucune collecte en arrière-plan, aucun suivi continu**, rien en dehors des pointages.
- La position est envoyée au serveur, qui calcule la distance au chantier (formule de haversine).
- Le pointage n'est **jamais refusé** ni sanctionné automatiquement : la mention « Loin du chantier » est une simple indication pour le responsable.
- **Effacement automatique des coordonnées GPS au bout de 2 mois** (tâche quotidienne). L'heure du pointage reste conservée pour la paie.
- Hébergement : application et base de données sur des serveurs à **Francfort (Allemagne)** ; fichiers en **France**. Détail des prestataires : accord de sous-traitance, annexe « sous-traitants ultérieurs ».

**Qui voit quoi :** les responsables habilités de l'entreprise voient, dans l'écran des présences, l'heure, le chantier et la mention « Loin du chantier ». [À COMPLÉTER : fonctions des personnes habilitées.] L'éditeur n'accède pas à ces données, sauf pour l'assistance technique demandée par l'entreprise.

## 2. Nécessité et proportionnalité

| Question | Réponse |
|---|---|
| Base légale | Décompte du temps de travail : **obligation légale** (RGPD art. 6.1.c). Vérification de la présence sur chantier : **intérêt légitime** de l'entreprise (art. 6.1.f), à justifier ci-dessous. L'autorisation de localisation du téléphone **ne remplace pas** la base légale. |
| Pourquoi la position est nécessaire | [À COMPLÉTER : par exemple chantiers dispersés, salariés qui se rendent directement sur place, impossibilité d'installer une tablette ou une pointeuse sur certains chantiers.] |
| Existe-t-il un moyen moins intrusif ? | Planificator propose déjà **la tablette de chantier et le badge, sans position**. [À COMPLÉTER : expliquer pourquoi ces moyens ne suffisent pas pour certains chantiers ou salariés, ou limiter la position à ces cas.] Si la tablette ou le badge suffit partout, la position n'est pas justifiée. |
| Le seuil de 300 m est-il justifié ? | [À COMPLÉTER : par exemple taille des chantiers, précision du GPS en ville.] Ce seuil n'est pas validé en soi par la CNIL : l'entreprise doit l'expliquer. |
| Minimisation | Position prise à l'instant du pointage seulement ; pas de suivi ; pas de vitesse ; effacement à 2 mois. |
| Durées de conservation | Coordonnées GPS : **2 mois**. Heures de pointage : [À COMPLÉTER : durée retenue par l'entreprise, en archive à accès restreint]. |
| Information des salariés | **Note d'information individuelle remise avant la première utilisation** (modèle : `note-information-salaries-pointage.md`, Code du travail L1222-4, RGPD art. 13). |
| Consultation du CSE | **Obligatoire avant la mise en service** si l'entreprise a un CSE avec attributions consultatives (en pratique **50 salariés et plus**, Code du travail L2312-8 et L2312-38). [À COMPLÉTER : date de consultation, ou « pas de CSE / moins de 50 salariés ».] |
| Droits des personnes | Accès, rectification, opposition pour motif particulier (un autre moyen de pointage est alors proposé), réclamation auprès de la CNIL. Contact : [À COMPLÉTER]. |
| Registre | Traitement inscrit au registre de l'entreprise : [À COMPLÉTER : date]. L'éditeur tient son propre registre de sous-traitant. |
| Sous-traitant | Contrat de sous-traitance (RGPD art. 28) signé avec l'éditeur de Planificator : [À COMPLÉTER : date d'acceptation]. |

## 3. Risques pour les salariés

| Risque | Ce qui pourrait arriver | Gravité | Vraisemblance | Mesures en place |
|---|---|---|---|---|
| **Accès illégitime** aux positions | Une personne non habilitée connaît les déplacements d'un salarié | Importante | Limitée | Comptes nominatifs et mots de passe, droits par rôle (seuls les responsables voient les présences), chiffrement des échanges (HTTPS), séparation des données entre entreprises, effacement à 2 mois |
| **Détournement de finalité** | Utiliser les positions pour surveiller ou sanctionner au-delà du but annoncé | Importante | [À COMPLÉTER] | Pas de suivi continu, pas de blocage ni de sanction automatique ; engagement écrit dans la note aux salariés ; [À COMPLÉTER : consignes internes aux responsables] |
| **Décision injuste** fondée sur la mention « Loin du chantier » | Reproche à tort (GPS imprécis, chantier étendu) | Modérée | Limitée | La mention n'est qu'une indication ; **aucune sanction sur cette seule base** sans vérification du contexte ; le salarié peut ajouter un commentaire au pointage |
| **Modification non désirée** | Heures de pointage modifiées | Modérée | Limitée | Toute correction exige un motif et est tracée (qui, quand, pourquoi) |
| **Disparition** | Perte des pointages | Modérée | Négligeable | Sauvegardes quotidiennes conservées 14 jours, historique de la base |

[À COMPLÉTER : la gravité et la vraisemblance sont des propositions ; l'entreprise les ajuste à sa situation.]

## 4. Mesures complémentaires possibles

- Limiter le pointage avec position aux chantiers ou aux salariés pour lesquels la tablette ou le badge ne convient pas.
- Rédiger une consigne interne : la mention « Loin du chantier » n'est jamais une preuve suffisante pour une sanction.
- Revoir le seuil de 300 m si les chantiers sont plus petits ou plus grands.

## 5. Validation

- **Avis du CSE** (s'il est consulté) : [À COMPLÉTER]
- **Avis du DPO** (s'il existe) : [À COMPLÉTER]
- **Décision du responsable du traitement :** [À COMPLÉTER : « Le traitement est mis en œuvre avec les mesures ci-dessus » / « Le traitement n'est pas mis en œuvre » / « Mesures complémentaires à prendre avant mise en œuvre : … »]

Si, après ces mesures, un risque élevé subsiste, la CNIL doit être consultée avant la mise en œuvre (RGPD art. 36).

Fait à [À COMPLÉTER], le [À COMPLÉTER]
Pour l'entreprise : [À COMPLÉTER : nom, fonction, signature]
