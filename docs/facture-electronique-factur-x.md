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

# Réception des factures fournisseurs électroniques (lot FX2, 16/12/2026)

## Ce que fait le lot

Quand une facture fournisseur déposée est un PDF Factur-X ou ZUGFeRD (XML CII joint), Planificator lit le fichier joint au lieu d'envoyer le PDF à la lecture automatique (OCR). Les champs se remplissent avec les données exactes de la pièce :

- fournisseur, SIRET, numéro et date ;
- totaux HT, TVA et TTC ;
- taux de TVA, s'il n'y en a qu'un.

Le formulaire l'indique (« Facture électronique (Factur-X) »). La nature de l'achat et la validation restent humaines, comme avant.

- **Parcours concernés** : la saisie comptable des factures fournisseurs et le dépôt par les équipes. L'import d'achats avec lecture des lignes garde la lecture automatique.
- **Ce qui ne change pas** : aucun envoi à un service extérieur pour ces pièces, donc pas d'accord IA demandé. Cela fonctionne aussi quand l'OCR est coupé.
- **Parcours habituel** quand il n'y a pas de XML de facture, que le fichier est abîmé, que la devise n'est pas l'euro, ou que le XML n'est pas une facture CII.
- **Côté émission (lot FX1)** : le SIRET de l'entreprise et celui du client sont désormais écrits en identifiant global (schéma 0009).

Ni migration ni drapeau.

## Vérifications

- `npm run test:billing:einvoice` : 18 tests. Pour la réception : relecture d'un PDF produit par FX1, plusieurs taux, avoir, préfixes et nom de fichier ZUGFeRD, refus des cas inexploitables, caractères échappés, câblage avant l'accord IA.
- Non-régression : `test:accounting:c5` 63/63, `test:accounting` 137/137, `test:ai` 75/75, dépôt par les équipes 5/5.

## Limites

- Le format UBL (autre syntaxe européenne) n'est pas lu.
- Les lignes de la facture ne sont pas reprises dans la saisie comptable : seuls l'en-tête et les totaux le sont (l'import d'achats les reprend depuis le lot FX3).
- La réception par une plateforme agréée n'est pas branchée : la pièce est déposée à la main.

## Lot PA1 — transmission par la plateforme agréée Super PDP (16/12/2026)

**Ce qui change**
- Sur une facture émise, une carte « Facture électronique — plateforme agréée Super PDP » montre le suivi (déposée, reçue par la plateforme du client, mise à disposition, refusée, encaissée…) et un bouton « Transmettre par la plateforme » tant qu'elle n'est pas déposée. Une confirmation est demandée : la facture électronique a valeur d'original.
- Le PDF Factur-X déposé est le même que celui du bouton « Factur-X ».
- Une pièce déjà déposée n'est jamais renvoyée : la facture déposée porte l'identifiant Planificator (`external_id`), ce qui sert aussi à lire son statut. Aucune table nouvelle, aucune migration.
- XML : règles françaises du flux 2 ajoutées — cadre de facturation BT-23 `S1`, adresses électroniques BT-34/BT-49 au schéma `0225` (SIREN, l'e-mail seulement à défaut), notes codées `PMD` (pénalités), `PMT` (indemnité de recouvrement), `AAB` (escompte) reprises de la mention légale de la société ou, à défaut, du texte légal.
- Vérifié avec le validateur public de Super PDP (XSD CII, EN 16931, BR-FR flux 2) : facture, acompte, avoir, franchise de TVA, autoliquidation, client sans SIREN et PDF Factur-X complet sont valides.

**Réglages (Vercel, projet planificator)**
- `SUPERPDP_CLIENT_ID`, `SUPERPDP_CLIENT_SECRET` : application créée dans l'espace Super PDP (menu Applications), pour l'entreprise réelle. Le secret n'apparaît qu'une fois : le coller directement dans Vercel.
- `SUPERPDP_COMPANY_ID` : identifiant Planificator de la société autorisée.
- `SUPERPDP_API_URL` facultatif (https uniquement).
Sans ces trois réglages, ou pour une autre société, la carte n'apparaît pas.

**Limites**
- Réception des factures fournisseurs par la plateforme : lot suivant (PA2), en s'appuyant sur la lecture Factur-X du lot FX2.
- Statut « encaissée » (fr:212) non encore envoyé par Planificator au paiement de la facture.

## Lot PA2 — une connexion Super PDP par société (16/12/2026)

Planificator est vendu à plusieurs sociétés : chacune transmet avec **son propre** compte Super PDP (et le paie elle-même). Le réglage `SUPERPDP_COMPANY_ID` du lot PA1 disparaît.

**Ce qui change**
- Paramètres de facturation : carte « Facture électronique — plateforme agréée Super PDP » avec « Connecter Super PDP » (ou « Reconnecter » si l'autorisation a expiré) et « Déconnecter ». Réservée à l'administrateur facturation.
- Connexion OAuth 2.1 (code d'autorisation + PKCE S256) : la société est envoyée sur Super PDP avec son SIREN et l'e-mail de l'administrateur pré-remplis, y crée ou choisit son compte, autorise Planificator, puis revient sur les paramètres avec un message.
- L'état de la connexion (10 min) et le vérificateur PKCE sont dans un cookie chiffré (AES-256-GCM, clé dérivée du secret de session), lié à la société, à l'utilisateur et au chemin `/api/integrations/superpdp`. La table `integration_oauth_states` est réservée à Google Agenda par une contrainte : pas de migration.
- L'autorisation durable (refresh token) est chiffrée dans le coffre déjà utilisé pour Gmail et Google Agenda (`integration_connections` de type `superpdp`, une par société ; version PENDING, vérifiée par `companies/me`, puis ACTIVE ; journal d'audit). Le jeton d'accès (≈ 30 min) n'est jamais stocké.
- Chaque appel demande un jeton d'accès frais sous verrou de la connexion ; Super PDP fait tourner l'autorisation à chaque usage et la nouvelle remplace l'ancienne dans la même transaction. Un refus d'accès passe la connexion en erreur : la carte demande de reconnecter.
- Déconnexion : révocation chez Super PDP (au mieux), révocation dans le coffre, connexion désactivée.
- Sur une facture émise : suivi et transmission comme au lot PA1, avec le compte de la société ; si elle n'est pas connectée, la carte renvoie vers les paramètres.

**Réglages (Vercel, projet planificator, une seule fois pour tout Planificator)**
- Dans l'espace Super PDP de l'éditeur : créer une application OAuth avec l'adresse de retour `https://www.planificatorpro.fr/api/integrations/superpdp/callback`.
- `SUPERPDP_CLIENT_ID`, `SUPERPDP_CLIENT_SECRET` : les deux codes de cette application, collés directement dans Vercel.
- `SUPERPDP_API_URL` facultatif (https uniquement). L'adresse de retour suit `NEXTAUTH_URL`.
Sans l'application, la carte des paramètres indique « pas encore disponible » et rien n'apparaît sur les factures.

**Vérifications** : tests `test:billing:einvoice` (30) ; démonstration sur base PostgreSQL locale jetable avec Super PDP simulé : connexion, refus sans cookie, aucun jeton en clair en base, rotation (versions 1 et 2 retirées, 3 active), autre société non connectée, déconnexion avec révocation, reconnexion.

## Lot PA3 — factures fournisseurs reçues par Super PDP (16/12/2026)

**Ce qui change**
- Comptabilité → Factures fournisseurs : bouton « Récupérer les factures reçues (Super PDP) », visible seulement quand la société a connecté son compte Super PDP (lot PA2). Réservé à l'administrateur comptable.
- Chaque facture reçue est téléchargée au format Factur-X (Super PDP convertit celles reçues en UBL ou CII), lue par le lecteur du lot FX2 (XML joint, aucun envoi à la lecture automatique) et enregistrée « À valider » avec sa pièce : fournisseur, SIRET, numéro, date, HT, TVA, TTC, taux unique. La note indique « Reçue par la plateforme agréée Super PDP (n° …) ».
- La nature de l'achat, le compte de charge et la validation restent humains, comme pour une pièce déposée à la main. Les contrôles existants s'appliquent (doublons, montants cohérents).
- Jamais deux fois la même pièce : le fichier stocké s'appelle `superpdp-<id>.pdf`, et l'empreinte du fichier reste unique par société. Une pièce déjà déposée à la main est ignorée.
- 20 factures au plus par clic (les plus anciennes d'abord) ; le message dit combien restent, combien sont illisibles (à récupérer dans l'espace Super PDP) ou en échec.

Ni migration, ni drapeau, ni réglage nouveau.

**Vérifications** : `npm run test:billing:einvoice` (36, dont 6 pour la réception : appels simulés, plan d'import, champs, import complet, refus, câblage) ; `test:accounting:c5` 63/63.

**Limites**
- Récupération au clic (automatique chaque matin depuis le lot PA5).
- Statut « encaissée » (fr:212) toujours pas envoyé au paiement d'une facture émise.

## Lot PA4 — statut « encaissée » envoyé à Super PDP (16/12/2026)

**Ce qui change**
- Quand un paiement enregistré solde une facture déjà transmise par Super PDP, Planificator envoie aussitôt le statut « encaissée » (fr:212), au mieux : une panne de la plateforme ne bloque jamais le paiement.
- Sur la facture, la carte Super PDP l'indique. Si l'encaissement n'est pas encore déclaré (paiement venu d'un rapprochement bancaire, plateforme indisponible…), elle montre « Payée : encaissement pas encore déclaré » et un bouton « Déclarer l'encaissement », avec confirmation.
- Jamais deux fois : le statut n'est pas renvoyé s'il figure déjà dans le suivi de la facture.
- Le montant n'est pas envoyé : Super PDP retient le total de la facture. C'est pourquoi l'envoi est réservé aux factures soldées entièrement par des paiements. Une facture soldée en partie par avoir affiche : « déclarez le montant encaissé dans votre espace Super PDP ».
- Réservé à l'administrateur facturation. Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 41 (5 nouveaux : appel simulé, état du suivi, envoi unique et refus, envoi automatique après paiement, câblage) ; `test:billing` 20, `test:billing:c2` 13, `test:accounting` 139, `test:accounting:c5` 63.

**Limites**
- Envoi automatique seulement depuis l'enregistrement d'un paiement sur la facture. Pour les autres chemins, comme le rapprochement bancaire, c'est le bouton de la carte.
- Acomptes, remboursements d'acompte et montants partiels non déclarés.

## Lot PA5 — passage automatique chaque matin (17/12/2026)

**Ce qui change**
- Chaque jour à 7 h (heure UTC), pour chaque société qui a connecté son compte Super PDP, Planificator fait tout seul ce que font les boutons des lots PA3 et PA4 :
  - **factures fournisseurs reçues** : récupérées et enregistrées « À valider » (20 au plus par passage, le reste le lendemain ou au clic). Elles sont enregistrées au nom de la personne qui a connecté le compte Super PDP, seulement si elle a toujours accès aux factures fournisseurs ; sinon ce passage est sauté et le bouton reste disponible.
  - **encaissements** : les factures soldées depuis 14 jours au plus (y compris par rapprochement bancaire) sont déclarées « encaissées » si elles ont été transmises par Super PDP et payées entièrement par des paiements. Jamais deux fois ; 20 factures examinées au plus par société et par passage ; arrêt pour la société à la première panne de la plateforme.
- Une société en échec n'empêche jamais les suivantes. La réponse de la tâche ne donne que des totaux (sociétés, factures importées, encaissements déclarés, échecs).
- Tâche `/api/cron/superpdp-sync` (Vercel Cron), protégée par `CRON_SECRET` comme les autres. Elle ne fait rien (404) tant que l'application Super PDP de Planificator n'est pas déclarée dans Vercel.

Ni migration, ni drapeau, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 47 (6 nouveaux : sans application, réception par société et personne de référence, encaissements plafonnés et arrêt sur panne, isolement des sociétés, accès de la personne de référence, câblage).

**Limites**
- Acomptes, remboursements d'acompte et montants partiels toujours non déclarés.
- Une facture soldée il y a plus de 14 jours et jamais déclarée reste à déclarer avec le bouton de la carte.

## Lot PA6 — refus d'une facture reçue, transmis au fournisseur (17/12/2026)

**Ce qui change**
- Comptabilité → Factures fournisseurs → une facture reçue par Super PDP (lot PA3 ou PA5) puis **rejetée** : une carte « Facture reçue par la plateforme agréée Super PDP » propose « Refuser auprès du fournisseur ». Le motif est obligatoire. C'est l'un des 13 motifs normalisés du statut « refusée » (norme AFNOR XP Z12-012) : taux de TVA erroné, doublon, transaction inconnue, destinataire erroné… Une confirmation est demandée, car le refus est définitif.
- Planificator envoie le statut « refusée » (fr:210) avec ce motif. Jamais deux fois : le suivi de la facture sur la plateforme est relu avant l'envoi, et l'envoi est tracé dans le journal. Ensuite, la carte affiche « Refus transmis au fournisseur ».
- Pas de refus pour une facture validée puis annulée, ni pour une pièce déposée à la main. Rien n'apparaît si la société n'a pas connecté son compte Super PDP.
- Réservé à l'administrateur comptable. Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 52 (5 nouveaux : appel simulé, motifs, envoi unique et refus, compte non connecté, câblage) ; `test:accounting` 139, `test:accounting:c5` 63, `test:navigation`.

**Limites**
- Les autres statuts de l'acheteur (approuvée, en litige, suspendue) ne sont pas envoyés ; le motif « Autre » n'existe que pour « en litige ».
- Pas de note libre jointe au refus : seul le motif normalisé est transmis.

## Lot PA7 — approbation et paiement transmis au fournisseur (17/12/2026)

**Ce qui change**
- Pour une facture fournisseur reçue par Super PDP (lot PA3 ou PA5), Planificator informe le fournisseur par la plateforme :
  - **« approuvée »** (fr:205) dès que la facture est validée dans Comptabilité → Factures fournisseurs ;
  - **« paiement transmis »** (fr:211) dès qu'elle est payée (rapprochement bancaire).
- Envoi au mieux : une panne de la plateforme ne bloque jamais la validation ni le rapprochement. Le passage automatique de chaque matin (lot PA5) rattrape ce qui n'a pas pu partir : factures validées ou payées depuis 14 jours au plus, 20 au plus par société, au nom de la personne qui a connecté le compte Super PDP.
- Jamais deux fois : le suivi de la facture sur la plateforme est relu avant l'envoi. Jamais après un refus (lot PA6). Rien pour une pièce déposée à la main, une facture à valider, rejetée ou annulée.
- Sur la facture, une ligne indique ce qui a été transmis au fournisseur. Chaque envoi est tracé dans le journal.
- Ni migration, ni réglage nouveau, ni bouton : tout est automatique.

**Vérifications** : `test:billing:einvoice` 58 (6 nouveaux : appel simulé, statuts attendus, envoi unique et ordonné, cas sans envoi, passage du matin, câblage) ; `test:accounting` 139, `test:accounting:c5` 63, `test:billing` 20, `test:navigation`.

**Limites**
- Statuts « en litige », « suspendue » et « approuvée partiellement » non envoyés.
- Le montant payé n'est pas précisé : Super PDP retient le total de la facture.

## Lot PA8 — litige signalé au fournisseur (17/12/2026)

**Ce qui change**
- Comptabilité → Factures fournisseurs → une facture reçue par Super PDP et encore **à valider** : une carte propose « Signaler un litige au fournisseur ». Le motif est obligatoire : l'un des 24 motifs normalisés (norme AFNOR XP Z12-012) — prix unitaire, quantité, remise, article, livraison incomplète, échéance, coordonnées bancaires, et les 13 motifs du refus. Une confirmation est demandée.
- Planificator envoie le statut « en litige » (fr:207) avec ce motif. La facture reste à valider : une fois l'écart réglé, on la valide (« approuvée » part au fournisseur, lot PA7) ou on la rejette puis la refuse (lot PA6).
- Une seule fois : le suivi de la facture sur la plateforme est relu avant l'envoi ; jamais après un refus. L'envoi est tracé dans le journal et la carte rappelle le motif transmis.
- Rien pour une pièce déposée à la main, ni si la société n'a pas connecté son compte Super PDP. Réservé à l'administrateur comptable. Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 63 (5 nouveaux : appel simulé, motifs, envoi unique et refus, compte non connecté, câblage) ; `test:accounting`, `test:accounting:c5`, `test:billing`, `test:navigation`.

**Limites**
- Le motif « Autre » (qui exige une note libre) n'est pas proposé ; pas de note jointe.
- Un seul litige par facture ; « suspendue » et « approuvée partiellement » ne sont pas envoyés.

## Lot PA9 — alertes du passage du matin (17/12/2026)

**Ce qui change**
- Après le passage automatique de chaque matin (lot PA5), la personne qui a connecté le compte Super PDP reçoit dans la cloche de Planificator :
  - « Factures reçues par Super PDP » : « N factures fournisseurs reçues par la plateforme sont à valider », avec un lien vers Comptabilité → Factures fournisseurs ;
  - « Super PDP à reconnecter » quand l'autorisation de la société a expiré ou a été retirée (plus rien ne passe : ni factures reçues, ni statuts), avec un lien vers Paramètres de facturation. Cette alerte n'est répétée qu'une fois par semaine.
- Notifications internes seulement : aucun e-mail. Si la personne n'a plus accès aux factures fournisseurs, rien n'est envoyé.
- La réponse de la tâche ajoute le total des alertes. Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 67 (4 nouveaux : messages, alerte hebdomadaire de reconnexion, passage du matin, câblage) ; `test:accounting`, `test:accounting:c5`, `test:billing`, `test:navigation`.

**Limites**
- Une seule personne prévenue (celle qui a connecté le compte), pas tous les administrateurs.

## Lot PA10 — client vérifié dans l'annuaire avant la transmission (17/12/2026)

**Ce qui change**
- Sur une facture émise pas encore transmise, la carte Super PDP vérifie le client dans l'annuaire national de la facturation électronique (lu par Super PDP, par le SIREN figurant sur la facture) :
  - inscrit avec une adresse active : « la plateforme pourra lui remettre la facture » ;
  - absent : la plateforme ne pourra pas encore lui remettre la facture ; vérifier son SIREN ou lui envoyer le PDF habituel ;
  - SIREN manquant : compléter la fiche client (SIRET) ;
  - annuaire illisible : message discret.
- Information seulement : le bouton « Transmettre par la plateforme » reste disponible dans tous les cas.
- Le SIREN est celui de l'identité figée de la facture, sinon celui de la fiche client.
- Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 71 (4 nouveaux : lecture de l'annuaire, SIREN de la facture, carte dans les quatre cas, câblage) ; `test:accounting`, `test:accounting:c5`, `test:billing`, `test:billing:c2`, `test:navigation`.

**Limites**
- Une seule lecture à l'ouverture de la carte (recharger la page pour relire) ; les factures déjà transmises ne sont pas concernées.

## Lot PA11 — alertes du matin envoyées à tous les administrateurs (17/12/2026)

**Ce qui change**
- Les deux alertes du passage du matin (lot PA9) partent désormais vers la personne qui a connecté le compte Super PDP, plus tous les administrateurs actifs de la société. Cela couvre :
  - les comptes rattachés à la société avec le rôle administrateur ;
  - les fiches administrateur de la société, quand une même personne gère plusieurs sociétés.
- Ces deux alertes sont « factures reçues à valider » et « Super PDP à reconnecter ».
- Chaque personne ne reçoit qu'une notification, même si elle répond à plusieurs de ces critères.
- L'alerte de reconnexion reste limitée à une fois par semaine pour chaque personne.
- L'alerte de reconnexion part même si la personne qui a connecté le compte n'a plus accès : les administrateurs sont prévenus.
- Le total `alerts` de la tâche compte maintenant les notifications créées.
- Ni migration ni réglage.

**Vérifications** : `test:billing:einvoice` 73 (2 nouveaux : choix des destinataires, une alerte par semaine et par personne ; passage du matin mis à jour).

**Limites**
- Notifications dans Planificator seulement, pas d'e-mail.
- Les accès délégués (salarié avec la coche « Factures fournisseurs ») ne sont pas prévenus.

## Lot PA12 — factures reçues signalées aussi aux accès délégués (17/12/2026)

**Ce qui change**
- L'alerte du matin « Factures reçues par Super PDP » est aussi envoyée aux salariés et chefs d'équipe qui ont la coche « Comptabilité » ou « Factures fournisseurs » (fiche active, compte actif, société active). Ce sont eux qui valident souvent ces factures.
- L'alerte « Super PDP à reconnecter » reste réservée aux administrateurs : eux seuls peuvent reconnecter le compte.
- Une même personne n'est jamais prévenue deux fois. Si la lecture des coches échoue, seuls les administrateurs sont prévenus, sans rien casser.
- Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` (alertes : 7 tests, dont accès délégués, rôle non autorisé ignoré, lecture des coches en échec).

**Limites**
- Notifications dans Planificator seulement, pas d'e-mail.

## Lot FX3 — import d'achats : lignes reprises de la facture électronique (17/12/2026)

**Ce qui change**
- Achats → Importer une facture : quand le PDF déposé est une facture Factur-X ou ZUGFeRD, l'en-tête **et les lignes** (désignation, quantité, prix unitaire HT) sont repris du XML joint. Avant, ce parcours envoyait toujours la pièce à la lecture automatique (OCR).
- Aucun envoi à un service extérieur pour ces pièces, donc pas d'accord IA demandé, et cela fonctionne même quand l'OCR est coupé. Les données sont exactes.
- Prix unitaire : total de la ligne (remises de ligne comprises) divisé par la quantité, s'il tombe juste au centime ; sinon le prix net de la pièce (rapporté à sa quantité de base). Sinon la case reste vide : jamais un prix arrondi inventé.
- La destination de chaque ligne (article du stock, nouvel article, matériel…) est proposée comme avant, par la référence du vendeur ou la désignation. Tout reste à vérifier avant de créer l'achat ; le message l'indique (« Facture électronique lue »).
- Sans XML exploitable (PDF simple, devise étrangère, fichier abîmé) : parcours habituel avec la lecture automatique.
- Ni migration, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` (lecture : 9 tests, dont lignes d'une facture produite par Planificator, remise de ligne, autre logiciel avec quantité de base, prix inexact laissé vide, plafond de 60 lignes, câblage avant l'accord IA).

**Limites**
- Le format UBL n'est toujours pas lu (les factures reçues par Super PDP arrivent déjà converties en Factur-X).
- La saisie comptable d'une facture fournisseur ne montre toujours que l'en-tête et les totaux.

## Lot PA13 — e-mail aux administrateurs quand Super PDP est à reconnecter (17/12/2026)

**Ce qui change**
- Quand l'autorisation Super PDP d'une société a expiré ou a été retirée, l'alerte « Super PDP à reconnecter » part aussi **par e-mail** à chaque destinataire de la notification (personne de référence et administrateurs). Un administrateur qui ne se connecte pas tous les jours est ainsi prévenu : sans reconnexion, plus aucune facture reçue ni statut ne passe.
- Même rythme que la notification : au plus une fois par semaine et par personne.
- Le message donne le nom de la société et un bouton vers Paramètres de facturation ; ni jeton, ni code technique, ni donnée de facture.
- Un e-mail refusé par le service d'envoi n'empêche ni la notification ni les autres e-mails. La réponse de la tâche du matin compte les e-mails envoyés.
- L'alerte « factures reçues » reste dans Planificator seulement. Ni migration, ni réglage nouveau (service d'envoi Resend déjà en place).

**Vérifications** : `test:billing:einvoice` (alertes : 8 tests, dont rythme hebdomadaire, personne sans adresse, envoi refusé, e-mail jamais pour les factures reçues).

**Limites**
- Les accès délégués (lot PA12) ne reçoivent pas d'e-mail : ils ne peuvent pas reconnecter le compte.

## Lot PA14 — encaissement des factures d'acompte déclaré à Super PDP (18/12/2026)

**Ce qui change**
- Une facture d'acompte transmise par Super PDP et payée en totalité se déclare maintenant « encaissée » (fr:212), comme une facture ordinaire depuis le lot PA4 :
  - automatiquement quand le paiement enregistré la solde ;
  - au passage du matin, pour un acompte soldé ces 14 derniers jours par un autre chemin ;
  - avec le bouton « Déclarer l'encaissement » de la carte Super PDP.
- Le statut part sans montant : Super PDP retient alors le total de la pièce, c'est-à-dire le montant de l'acompte (comportement documenté par Super PDP). Aucun format nouveau n'est utilisé.
- La facture de solde déduit déjà les acomptes : son total est le reste à payer, et elle se déclare comme avant.
- Un avoir ne se déclare jamais « encaissé » (refus explicite).

Ni migration, ni drapeau, ni réglage nouveau.

**Vérifications** : `test:billing:einvoice` 79 (1 nouveau : acompte payé à déclarer puis déclaré sans montant, acompte non soldé, avoir refusé ; le passage du matin inclut les acomptes, jamais les avoirs).

**Limites**
- Les montants partiels (paiement en plusieurs fois déclaré au fil de l'eau) ne sont toujours pas déclarés : seule la pièce soldée l'est.
- Une facture soldée en partie par avoir reste à déclarer à la main dans l'espace Super PDP.
