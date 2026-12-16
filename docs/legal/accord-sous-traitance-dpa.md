# Accord de sous-traitance des données personnelles (annexe aux CGU)

*Brouillon du 25/11/2026, complété le 16/12/2026 (transferts, IA, sauvegardes, incidents, Super PDP), à relire par un juriste. Base : article 28 du RGPD.*

**Entre :**
- le Client, société qui utilise Planificator, **responsable du traitement** ;
- et l'Éditeur, GALYA EVENTS, SASU au capital de 1 000 €, immatriculée au RCS de Bobigny sous le n° 992 885 251, siège social 17 place du Général de Gaulle, 93100 Montreuil, **sous-traitant**.

## 1. Objet

L'Éditeur traite des données personnelles pour le compte du Client, dans le seul but de lui fournir le service Planificator décrit dans les CGU.

## 2. Description du traitement

| Élément | Contenu |
|---|---|
| Nature des opérations | Hébergement, stockage, consultation, organisation, calcul, envoi d'e-mails, lecture automatique de documents et d'e-mails, effacement |
| Finalités | Planning, pointage, absences, notes de frais, documents RH et pré-paie, véhicules, photos de chantier, devis, facturation, comptabilité, espace client, import des demandes reçues par e-mail, assistant IA, prospection entre professionnels |
| Personnes concernées | Salariés et dirigeants du Client ; clients, contacts, fournisseurs et prospects du Client ; expéditeurs des e-mails importés |
| Données | Identité, coordonnées professionnelles, poste, affectations, heures et position au pointage, absences, frais et justificatifs, documents RH (dont pièces d'identité ou titres de travail), variables de paie, données de véhicules et de tournées, photos, données commerciales et comptables, contenu d'e-mails, journaux de connexion |
| Données sensibles | Aucune prévue. Le Client s'engage à ne pas saisir de données de santé. |
| Durée | Durée du contrat, puis effacement selon l'article 9 |

## 3. Engagements de l'Éditeur

L'Éditeur s'engage à :

1. ne traiter les données que sur **instruction documentée** du Client. Les CGU, le paramétrage de l'application et les actions des Utilisateurs valent instructions. Il prévient le Client si une instruction lui paraît contraire au RGPD ;
2. ne pas utiliser les données pour son propre compte. En particulier, il ne les vend pas et ne s'en sert pas pour de la publicité ;
3. veiller à ce que les personnes autorisées à accéder aux données soient tenues à la **confidentialité** ;
4. mettre en œuvre les **mesures de sécurité** décrites en annexe 1 ;
5. aider le Client à répondre aux **demandes des personnes** (accès, rectification, effacement, portabilité, opposition), dans la mesure du possible par des fonctions de l'application. Il lui transmet sans délai toute demande reçue directement ;
6. notifier au Client toute **violation de données** dans les **48 heures** après en avoir eu connaissance. Il fournit les éléments utiles à la notification de la CNIL (RGPD art. 33) ;
7. aider le Client pour ses **analyses d'impact** (AIPD) et la consultation préalable de la CNIL, si elles sont nécessaires ;
8. tenir un **registre** des traitements effectués pour le compte de ses clients (RGPD art. 30.2) ;
9. mettre à disposition du Client les informations nécessaires pour démontrer le respect de ces engagements. Il accepte un **audit** une fois par an au plus, à la charge du Client, avec un préavis de 30 jours, réalisé par un auditeur tenu au secret.

## 4. Sous-traitants ultérieurs

Le Client autorise l'Éditeur à faire appel aux sous-traitants listés en annexe 2.

L'Éditeur informe le Client de tout ajout ou remplacement au moins 30 jours à l'avance, par un message dans l'application ou par e-mail. Le Client peut s'y opposer pour un motif légitime. À défaut d'accord, il peut résilier sans frais.

L'Éditeur impose à chaque sous-traitant les mêmes obligations de protection des données. Il reste responsable envers le Client de leurs manquements.

## 5. Transferts hors de l'Union européenne

Les données sont hébergées en Union européenne (Francfort).

Certains sous-traitants sont des sociétés établies hors UE, ou traitent des données hors UE (annexe 2). Ces transferts reposent sur une décision d'adéquation de la Commission européenne, dont le « Data Privacy Framework » UE–États-Unis pour les sociétés certifiées, ou à défaut sur des clauses contractuelles types de la Commission. Le mécanisme retenu pour chaque prestataire figure en annexe 2.

## 6. Intelligence artificielle

Les fonctions d'IA envoient au prestataire Anthropic les données nécessaires à la tâche demandée, et seulement après l'accord de l'Utilisateur dans l'application. Le Client peut désactiver ces fonctions pour toute sa société (Paramètres, carte « Intelligence artificielle ») ; chaque Utilisateur peut aussi les refuser pour lui-même depuis son profil.

Selon ses conditions commerciales, Anthropic n'entraîne pas ses modèles avec ces données et les conserve au plus 30 jours, sauf exceptions prévues par ces conditions.

## 7. Obligations du Client

Le Client s'engage à :
- informer les personnes concernées. Un modèle de note d'information des salariés sur le pointage est fourni ;
- disposer d'une base légale pour chaque traitement ;
- consulter son CSE quand la loi l'exige ;
- tenir son propre registre des traitements ;
- ne pas importer de données qu'il n'a pas le droit de traiter.

## 8. Responsabilité

Chaque partie répond de ses propres manquements au RGPD, dans les limites prévues par les CGU et par l'article 82 du RGPD.

## 9. Fin du contrat

À la fin du contrat :
- le Client peut exporter ses données pendant 30 jours ;
- l'Éditeur efface ensuite les données et leurs copies, y compris dans les sauvegardes au terme de leur cycle (14 jours au plus : historique de restauration de 7 jours et instantanés quotidiens gardés 14 jours par l'hébergeur de la base), sauf obligation légale de conservation qui pèse sur l'Éditeur lui-même ;
- sur demande, l'Éditeur confirme l'effacement par écrit.

---

## Annexe 1 : mesures de sécurité

- **Chiffrement des échanges :** HTTPS (TLS) pour tous les accès.
- **Chiffrement au repos :** assuré par l'hébergeur de la base (AES-256).
- **Mots de passe :** jamais stockés en clair. Seule une empreinte irréversible est gardée (bcrypt).
- **Clés d'accès aux services connectés** (Gmail, Agenda, Drive…) : chiffrées en base avec une clé distincte de la base de données.
- **Séparation des sociétés :** chaque donnée est rattachée à une société. Les accès sont filtrés par société et par rôle.
- **Rôles :** administrateur, chef d'équipe, salarié, client. Accès limité au nécessaire.
- **Traçabilité :** historique des modifications et journal des consultations des documents RH, des pièces jointes et des accès automatisés.
- **Hébergement :** Union européenne (Francfort). Sauvegardes gérées par l'hébergeur.
- **Accès techniques :** les secrets de production ne sont pas manipulés en clair par les intervenants. Les modifications de production passent par une validation du dirigeant.
- **Authentification :** mot de passe ou connexion Google ; la double authentification n'est pas encore proposée. Les tentatives répétées de connexion et de branchement de services sont limitées.
- **Gestion des incidents :** tout incident de sécurité est analysé dès sa détection (journaux de l'hébergeur et de l'application). En cas de violation de données personnelles, l'Éditeur prévient le Client sans délai injustifié, et au plus tard 48 heures après en avoir eu connaissance, par e-mail à l'adresse de l'administrateur de la société, avec la nature de la violation, les catégories et le nombre approximatif de personnes et de données concernées, les conséquences probables et les mesures prises ou proposées. L'Éditeur aide le Client à notifier la CNIL dans les 72 heures et, si nécessaire, à informer les personnes concernées (articles 33 et 34 du RGPD). Chaque incident est consigné dans un registre interne.

## Annexe 2 : sous-traitants ultérieurs autorisés

| Sous-traitant | Service | Lieu des données | Base du transfert |
|---|---|---|---|
| Vercel Inc. (États-Unis) | Hébergement de l'application | Francfort (Allemagne) | Data Privacy Framework (certification active, données RH comprises, vérifiée le 13/12/2026) |
| Databricks, Inc. (service Neon, États-Unis) | Base de données | Francfort (Allemagne) | Data Privacy Framework pour les données non RH ; clauses contractuelles types du contrat Databricks/Neon pour les données des salariés (inscription DPF vérifiée le 13/12/2026) |
| OVH SAS (France) | Stockage de fichiers (photos, justificatifs, pièces jointes, documents) | Gravelines (France) | Pas de transfert hors UE ; accord de traitement intégré aux conditions OVHcloud |
| Anthropic PBC (États-Unis) | Intelligence artificielle | États-Unis | Clauses contractuelles types (module 3) et analyse d'impact des transferts du 13/12/2026, disponible sur demande |
| Plus Five Five, Inc. (Resend, États-Unis) | Envoi d'e-mails | États-Unis | Data Privacy Framework pour les données non RH (renouvellement en cours d'examen) ; clauses contractuelles types du contrat Resend pour les e-mails aux salariés (inscription DPF vérifiée le 13/12/2026) |
| Google (Google Cloud France pour une facturation en France ; Google LLC) | Gmail, Agenda, Drive, seulement si le Client les connecte à son propre compte Google | Selon le contrat Google du Client | Contrat Google du Client ; Google LLC certifiée Data Privacy Framework |
| SUPER PDP SAS (France, 6 rue de la Dhuis, 75020 Paris, RCS Paris 853 322 915), plateforme agréée de facturation électronique | Transmission des factures électroniques et suivi de leur statut, **seulement si le Client connecte son propre compte Super PDP** | Union européenne | Pas de transfert hors UE ; contrat Super PDP du Client, accord de traitement intégré à ses conditions générales |
| Fondation OpenStreetMap (Royaume-Uni) | Fonds de carte et recherche d'adresses (adresse IP et adresse recherchée) | Royaume-Uni | Décision d'adéquation |
