# Registre des activités de traitement (RGPD art. 30)

*Brouillon du 25/11/2026, mis à jour le 09/12/2026 pour les fonctions de la V2 (heures RH, réserves, connecteurs, boutique, Document Studio). Établi à partir du code de Planificator. À relire par un juriste et à tenir à jour à chaque nouvelle fonction.*

Il y a deux registres :
- **Partie A**, pour chaque société qui utilise Planificator avec ses propres salariés (par exemple les sociétés de Nizar). Elle est **responsable** des traitements. Une copie doit être tenue par société.
- **Partie B**, pour l'Éditeur, en tant que **sous-traitant** des sociétés extérieures (art. 30.2).

**Responsable (copie de GALYA EVENTS ; chaque autre société reporte ici ses propres informations) :** GALYA EVENTS, SASU au capital de 1 000 €, 17 place du Général de Gaulle, 93100 Montreuil, SIREN 992 885 251 (RCS Bobigny), représentée par Maher Sakal, président
**Contact données personnelles :** rgpd@planificatorpro.fr
**DPO :** non désigné (contact : rgpd@planificatorpro.fr)

Les durées marquées « *proposée* » sont à valider avec le juriste.

---

## Partie A : traitements dont la société est responsable

### A1. Gestion des comptes et des accès
- **Finalité :** donner accès à l'application selon le rôle.
- **Base légale :** exécution du contrat de travail ou du contrat commercial ; intérêt légitime (sécurité).
- **Personnes :** salariés, dirigeants, clients ayant un espace client.
- **Données :** nom, e-mail, empreinte du mot de passe, rôle, société, invitations, demandes de réinitialisation, journaux de connexion. Connexion avec Google (si la société l'utilise) : Google confirme l'adresse e-mail d'un compte qui existe déjà ; à l'inscription avec Google, l'adresse et le nom affichés par Google servent à créer le compte de l'administrateur ; aucun jeton, aucune photo ni aucun identifiant Google n'est gardé.
- **Destinataires :** administrateurs de la société ; prestataires techniques (annexe).
- **Durée :** compte actif, puis 30 jours ; journaux 1 an.
- **Transferts hors UE :** voir l'annexe.
- **Sécurité :** voir l'annexe sécurité du DPA.

### A2. Planning des chantiers, équipes, matériel
- **Finalité :** organiser les interventions.
- **Base légale :** intérêt légitime ; exécution du contrat de travail.
- **Personnes :** salariés, chefs d'équipe, clients (adresse du chantier).
- **Données :** nom, poste, téléphone, photo, équipes, affectations, chantiers, réservations de matériel, logements des équipes, tâches.
- **Destinataires :** encadrement, salariés concernés, assistant IA (si accord).
- **Durée :** *proposée* 3 ans après la fin du chantier.

### A3. Pointage des heures avec position
- **Finalité :** décompter le temps de travail ; prouver la présence sur le chantier.
- **Base légale :** obligation légale (Code du travail L3171-2 et suivants) ; intérêt légitime.
- **Personnes :** salariés.
- **Données :** heures de chaque arrivée et de chaque départ (plusieurs allers-retours possibles dans la journée), chantier, **position GPS au seul instant d'un pointage par téléphone** (pas de suivi en continu), commentaire, journée validée par le responsable (heures prévues, heures faites, retard). Un pointage erroné est annulé avec un motif, jamais effacé.
- **Autres moyens de pointage, sans position :**
  - **tablette partagée** sur le chantier : le salarié choisit son nom et tape un code personnel de 4 à 6 chiffres (enregistré sous forme chiffrée irréversible ; blocage 15 minutes après 5 erreurs) ;
  - **import des relevés d'une pointeuse à badge** : numéro de badge du salarié sur l'appareil ; le fichier importé n'est pas conservé.
- **Zone du chantier :** pour un pointage par téléphone, l'application calcule la distance entre la position et le chantier choisi. Le responsable voit seulement « Dans la zone du chantier » ou « Hors zone (plus de 300 m) » et la mention « Loin du chantier » ; ni la distance exacte ni la position ne sont affichées (carte retirée le 13/12/2026). C'est un signalement : rien n'est refusé ni sanctionné automatiquement.
- **Destinataires :** encadrement, service paie, inspection du travail sur demande.
- **Durée :** position **2 mois** (recommandation CNIL), effacée automatiquement chaque nuit depuis le 10/12/2026. Heures de pointage : **6 ans** (Code de la sécurité sociale L243-16 : pièces justificatives des cotisations ; Code du travail D3171-16 : 1 an minimum, 3 ans pour les forfaits jours), dont les 5 dernières années en archive à accès restreint. Au-delà de 6 ans (mois entiers), suppression automatique des pointages (arrivées et départs, y compris l'ancien pointage) et des journées validées ; un mois dont la période de pré-paie n'est pas clôturée est gardé, et les totaux figés à la clôture de la pré-paie restent (pièces de paie). Effacement automatique codé, à activer (interrupteur `HR_HOURS_PURGE_ENABLED`). ⚠️ L'archive à accès restreint reste à développer (avis Ordalie du 11/12/2026).
- **Préalables :** information individuelle des salariés avant la première utilisation (note fournie) ; consultation du CSE à partir de 50 salariés (Code du travail L2312-8 et L2312-38) ; **AIPD nécessaire** avant d'activer le pointage avec position (modèle fourni : `modele-aipd-pointage-gps.md`).

### A4. Absences et congés
- **Finalité :** gérer les absences et les congés.
- **Base légale :** exécution du contrat de travail ; obligation légale.
- **Personnes :** salariés.
- **Données :** type, dates (demi-journées possibles), statut, motif facultatif (sans diagnostic médical), commentaire de refus, règles de congés de la société, soldes calculés, ajustements et reports avec leur motif.
- **Destinataires :** encadrement, paie. Le motif n'est jamais transmis à l'assistant IA.
- **Durée :** 5 ans.

### A5. Notes de frais et tickets de carburant
- **Finalité :** rembourser les frais ; tenir la comptabilité.
- **Base légale :** exécution du contrat de travail ; obligation légale comptable.
- **Personnes :** salariés.
- **Données :** montant, date, catégorie, description, photo du justificatif, validation.
- **Destinataires :** encadrement, comptabilité, expert-comptable.
- **Durée :** 10 ans (Code de commerce L123-22).

### A6. Documents RH et pré-paie
- **Finalité :** remettre les documents RH aux salariés ; préparer la paie ; vérifier le droit au travail.
- **Base légale :** obligation légale ; exécution du contrat de travail.
- **Personnes :** salariés, nouveaux embauchés.
- **Données :** bulletins, contrats, attestations, pièce d'identité ou titre de travail (lecture automatique de la bande MRZ pour préremplir la fiche), variables de paie, accusés de lecture, messages RH, journal des consultations.
- **Contrat et paie (heures RH) :** type de contrat, dates, durée hebdomadaire, **taux horaire ou salaire mensuel**, service de l'entreprise, planning à l'heure, matricule de paie, heures complémentaires, acomptes demandés par le salarié et décision, période de pré-paie figée à la clôture.
- **Signature du contrat par le salarié :** texte du contrat figé et son empreinte, nom retapé par le salarié, date et heure de l'accord ou du refus (avec motif). Pas d'image de signature ni d'adresse IP. Le PDF signé est produit à la demande. Quand la signature avec code est activée (drapeau `CONTRACT_SIGNATURE_OTP_ENABLED`) : méthode de signature (code reçu par e-mail ou nom seul), adresse e-mail qui a reçu le code (montrée masquée à l'écran), date et heure de vérification du code ; empreinte du code à usage unique seulement (jamais le code), effacée avec la demande non signée ; signature de l'employeur (administrateur, nom retapé, date et heure) ; date de remise du contrat signé au salarié par e-mail. Base légale : obligation légale (contrat écrit et signé des deux parties pour le CDD et le temps partiel, remise du CDD sous deux jours ouvrables) et exécution du contrat de travail.
- **Export de paie :** fichier CSV (matricule, rubrique, valeur, dates) **téléchargé par l'administrateur** et remis par lui au cabinet ou au logiciel de paie. Aucun envoi automatique.
- **Destinataires :** service RH, salarié concerné, expert-comptable ou prestataire de paie. Fichiers stockés sur le Google Drive de la société.
- **Durée :** bulletins 5 ans (L3243-4) ; copies des titres de travail : **5 ans après le départ du salarié**, avec le registre unique du personnel (Code du travail D1221-24 et R1221-26), en accès très restreint ; autres documents : durée du contrat + 5 ans (*proposée*). Titres de séjour : effacement automatique 5 ans après le départ, la date de départ étant la fin du dernier contrat du salarié, et seulement si sa fiche est désactivée et qu'aucun contrat n'est en cours (sans contrat ou avec un contrat sans date de fin, rien n'est effacé) : fichier sur le Google Drive de la société (toutes ses versions), document et ses traces, échéances du titre, et sur la fiche préremplie la date d'expiration, la fin du numéro et la nationalité. Effacement automatique codé, à activer (interrupteur `RESIDENCE_PERMIT_PURGE_ENABLED`). ⚠️ Aucun effacement automatique n'existe encore pour les autres documents RH (pièces d'identité, passeports, bulletins…).
- **Remarque :** données à risque (identité). Accès restreint et tracé. AIPD conseillée.

### A7. Véhicules, tournées, kilométrage
- **Finalité :** gérer la flotte, l'entretien, les documents obligatoires et les coûts.
- **Base légale :** intérêt légitime ; obligation légale (assurance, contrôle technique).
- **Personnes :** conducteurs.
- **Données :** conducteur, véhicule, relevés kilométriques, tournées et arrêts, dépenses, documents du véhicule, rappels.
- **Destinataires :** encadrement, comptabilité.
- **Durée :** *proposée* 1 an pour les tournées (CNIL : optimisation des tournées) ; 10 ans pour les dépenses (pièces comptables).
- **Remarque :** pas de géolocalisation continue des véhicules.

### A8. Photos de chantier, réserves et procès-verbal de réception
- **Finalité :** suivre et prouver les travaux ; noter et lever les réserves ; signer la réception des travaux.
- **Base légale :** intérêt légitime ; exécution du contrat (réception des travaux).
- **Personnes :** salariés (auteurs) ; intervenants ; signataires côté client et côté société ; éventuellement des personnes visibles sur les photos.
- **Données :** photos, date, chantier, auteur, destinataires des envois. Réserves : titre, description, emplacement, nom de l'intervenant, photos du constat et de la levée (stockées dans la base). Procès-verbal : noms des deux signataires, présents, remarques, **image de la signature dessinée sur l'appareil** et son empreinte, état figé du PV.
- **Destinataires :** encadrement, client du chantier si partage ; stockage OVH (France) ou Google Drive pour les photos de chantier, base de données pour les réserves et le PV.
- **Durée :** **10 ans à compter de la date de réception des travaux** (Code civil 1792-4-1 et 1792-6 : garantie décennale), puis effacement ; au-delà de la phase active, archive à accès restreint. Le délai part de la réception la plus récente du chantier, et attend aussi qu'aucune réserve n'y ait été créée, levée ou annulée depuis 10 ans ; sont alors supprimés les procès-verbaux (signataires, présents, remarques, signature dessinée, état figé), les réserves et leurs photos. Un chantier sans procès-verbal n'a pas de date de réception : ses réserves ne sont pas supprimées. Le chantier et ses photos de chantier restent (hors de ce délai). Effacement automatique codé, à activer (interrupteur `RECEPTION_PV_PURGE_ENABLED`, après la migration de base `20261231090000_reception_retention_purge`).

### A9. Clients, devis, factures, comptabilité, banque
- **Finalité :** gestion commerciale, facturation, recouvrement, comptabilité, TVA.
- **Base légale :** exécution du contrat ; obligation légale.
- **Personnes :** clients, contacts, fournisseurs.
- **Données :** identité, coordonnées, SIREN/TVA, devis, factures, paiements, relances, signature électronique des devis, factures fournisseurs (lecture automatique), relevés bancaires importés (date, libellé, référence ; le fichier d'origine n'est pas conservé), écritures.
- **Destinataires :** comptabilité, expert-comptable, administration fiscale ; envoi des e-mails par Resend ; lecture automatique par Anthropic (si accord) des factures fournisseurs et des relevés bancaires scannés ou photographiés ; recherche du SIRET d'un fournisseur sur l'annuaire public des entreprises (nom et code postal lus sur la facture).
- **Durée :** 10 ans.

### A10. Espace client
- **Finalité :** permettre au client de suivre ses chantiers et documents.
- **Base légale :** exécution du contrat.
- **Personnes :** clients.
- **Données :** nom, e-mail, chantiers, documents partagés.
- **Durée :** durée de la relation commerciale + 3 ans (*proposée*).

### A11. Import des demandes reçues par e-mail (consultations, réservations)
- **Finalité :** transformer les demandes de partenaires en chantiers ou en réservations.
- **Base légale :** intérêt légitime.
- **Personnes :** expéditeurs (partenaires, clients), personnes citées dans les e-mails.
- **Données :** expéditeur, objet, contenu, pièces jointes, journal des décisions.
- **Destinataires :** équipe commerciale ; Google (boîte Gmail de la société) ; Anthropic pour l'extraction (si accord).
- **Durée :** *proposée* 12 mois pour les e-mails non convertis ; ensuite selon A2 ou A9.
  - Demandes clients jamais transformées en chantier (refusées, en échec ou périmées) : 12 mois après la réception, effacement automatique du texte de l'e-mail, de ses métadonnées brutes et des coordonnées proposées dans le brouillon (le message et son statut restent, sans contenu). Rien n'est touché si la demande est devenue un chantier, est en cours de traitement, est reliée à une opportunité commerciale ou si une pièce jointe a été reprise dans un document. Les pièces jointes, l'expéditeur et l'objet ne sont pas encore concernés. Effacement automatique codé, à activer (interrupteur `ACQUISITION_EMAILS_PURGE_ENABLED`).
  - Réservations de logement Booking traitées (confirmées ou ignorées) : 12 mois après la fin du séjour (ou après la détection si la date est inconnue), effacement automatique de l'extrait de l'e-mail ; le séjour reste (coût des chantiers). Effacement automatique codé, à activer (interrupteur `BOOKING_SNIPPETS_PURGE_ENABLED`).
- **Remarque :** l'accès Gmail en lecture exige une vérification Google et un audit de sécurité annuel (CASA) si le service est ouvert à d'autres sociétés.

### A12. Assistant d'intelligence artificielle
- **Finalité :** répondre aux questions, résumer, proposer des actions.
- **Base légale :** intérêt légitime ; **accord préalable de l'utilisateur** (exigence Apple 5.1.2).
- **Personnes :** utilisateurs ; personnes citées dans les données consultées.
- **Données :** questions posées, données de planning et de gestion utiles à la réponse (jamais les motifs d'absence), propositions et journal des actions.
- **Destinataires :** Anthropic (États-Unis).
- **Durée :** *proposée* 1 an pour le journal ; chez Anthropic : 30 jours au plus, sauf exceptions de ses conditions.
- **Remarque :** toute proposition est validée par une personne (pas de décision automatisée, art. 22).

### A13. Prospection, opportunités, marketing et boutique
- **Finalité :** trouver et suivre des clients ; mesurer les campagnes ; enregistrer les commandes de la boutique.
- **Base légale :** intérêt légitime (prospection entre professionnels) ; consentement pour les envois marketing ; exécution du contrat pour les commandes.
- **Personnes :** prospects professionnels, clients.
- **Données :** entreprise, contact professionnel, historique, consentements marketing (date d'accord et de retrait, auteur) ; avis de marchés publics (BOAMP, données publiques) ; commandes de la boutique (client, articles, montants, code promo) et chiffre attribué à chaque campagne.
- **Durée :** 3 ans après le dernier contact (recommandation CNIL).

### A14. Sécurité et journaux
- **Finalité :** sécuriser le service ; tracer les accès sensibles.
- **Base légale :** intérêt légitime ; obligation de sécurité (art. 32).
- **Données :** historique des modifications (dont le journal d'activité RH), journaux d'accès aux documents et pièces jointes, journaux d'accès automatisés, adresse IP. La recherche globale interroge en direct les chantiers, clients (nom, e-mail), devis, factures, articles, matériel et réserves de la seule société de l'utilisateur, sans index séparé ; elle est limitée en nombre de requêtes.
- **Durée :** 1 an (*proposée*, conforme aux recommandations CNIL sur la journalisation).

### A15. Messagerie interne
- **Finalité :** permettre aux salariés d'une même société d'échanger à deux ou en groupe (50 personnes au plus).
- **Base légale :** intérêt légitime (organisation du travail).
- **Personnes :** salariés.
- **Données :** participants, titre du groupe, messages (2 000 caractères au plus), date de dernière lecture. L'auteur peut corriger ou supprimer son message pendant les 15 minutes qui suivent l'envoi : la date de modification est gardée, et le texte d'un message supprimé est effacé de la base. Une pièce jointe par message (PDF ou image, 3 Mo au plus : nom, type, taille et contenu du fichier), ouverte par les seuls participants et effacée avec le message. Une pièce jointe peut contenir des données sensibles (un arrêt de travail, par exemple) : la société rappelle aux salariés de ne pas y envoyer de document médical.
- **Destinataires :** participants de la conversation. Notification dans l'application seulement, sans prestataire.
- **Durée :** *proposée* 1 an : chaque message, avec sa pièce jointe, est supprimé automatiquement un an après son envoi (la conversation reste). Suppression codée, à activer (interrupteur `STAFF_MESSAGES_PURGE_ENABLED`).

### A16. Disponibilités, remplacements et échéances RH
- **Finalité :** connaître les disponibilités, proposer un créneau à remplacer, suivre les échéances (fin de période d'essai, visite médicale, titre de séjour…).
- **Base légale :** exécution du contrat de travail ; obligation légale pour certaines échéances.
- **Personnes :** salariés.
- **Données :** jours et plages de disponibilité, créneaux proposés et réponse, échéances (libellé, date, note, document RH lié), destinataires des rappels. Import de la liste des salariés depuis un fichier Excel (création des comptes avec un mot de passe aléatoire).
- **Destinataires :** encadrement ; rappels d'échéance par e-mail via Resend.
- **Durée :** *proposée* durée du contrat pour les échéances. Disponibilités : préférences en cours, gardées tant que le salarié les maintient. Propositions de remplacement terminées : supprimées automatiquement un an après la fin du créneau (suppression codée, à activer : `SHIFT_OFFERS_PURGE_ENABLED`).

### A17. Connecteurs vers les outils de la société
- **Finalité :** afficher dans Planificator des données venant des outils que la société connecte elle-même, en lecture seule.
- **Base légale :** intérêt légitime de la société.
- **Personnes :** clients de la boutique en ligne, abonnés à la lettre d'information, utilisateurs.
- **Données selon l'outil :** Shopify : commandes et clients (prénom, nom, e-mail, nombre de commandes) ; Mailchimp : abonnés (e-mail, statut de consentement, date d'inscription) ; Slack : noms des canaux et nombre de membres ; Google Agenda : événements de l'agenda principal (titre, lieu, horaires, sans les participants). Les clés d'accès sont chiffrées et leur usage est journalisé.
- **Destinataires :** administrateurs de la société.
- **Durée :** codée dans l'application : une donnée non resynchronisée depuis **365 jours** est supprimée ; une clé révoquée ou en échec depuis **90 jours** est détruite. Un administrateur peut effacer une donnée précise sur demande d'une personne.

### A18. Document Studio
- **Finalité :** produire et faire approuver des documents à partir de modèles.
- **Base légale :** exécution du contrat ; intérêt légitime.
- **Personnes :** clients, salariés signataires.
- **Données :** valeurs saisies dans le modèle, client et chantier liés, approbateur, motif de refus, **nom et image de la signature dessinée** et son empreinte.
- **Destinataires :** personnes habilitées de la société ; aucun prestataire extérieur.
- **Durée :** *proposée* selon la nature du document (10 ans pour une pièce commerciale).

---

## Partie B : registre de l'Éditeur, sous-traitant (art. 30.2)

- **Sous-traitant :** GALYA EVENTS, SASU au capital de 1 000 €, immatriculée au RCS de Bobigny sous le n° 992 885 251, siège social 17 place du Général de Gaulle, 93100 Montreuil
- **Responsables pour le compte desquels il agit :** chaque société cliente inscrite. La liste est tenue dans l'espace super-administrateur.
- **Catégories de traitements :** A1 à A18 ci-dessus, effectués pour le compte des clients.
- **Sous-traitants ultérieurs et transferts :** annexe ci-dessous.
- **Mesures de sécurité :** annexe 1 de l'[accord de sous-traitance](accord-sous-traitance-dpa.md).

L'Éditeur est aussi **responsable** d'un traitement propre : la gestion des comptes de ses sociétés clientes (inscription, contact, facturation du service). Données : nom, e-mail et fonction de l'administrateur, société. Durée : relation commerciale + 3 ans.

---

## Annexe : prestataires et transferts

| Prestataire | Rôle | Données concernées | Lieu | Garantie de transfert | DPA signé ? |
|---|---|---|---|---|---|
| Vercel Inc. | Hébergement | Toutes (en transit) | Francfort ; société US | DPF (données RH comprises, vérifié le 13/12/2026) | DPA intégré aux conditions |
| Databricks, Inc. (Neon) | Base de données | Toutes | Francfort (AWS eu-central-1) ; société US | DPF pour les données non RH ; données RH : clauses contractuelles types modules 2/3 du DPA Databricks v3, section 8.1 (vérifié le 13/12/2026 ; DPA intégré par référence au contrat-cadre Databricks MCSA, auquel se rattachent les conditions Neon : pas de signature séparée nécessaire) | DPA intégré au contrat |
| OVH SAS | Fichiers | Photos, justificatifs, pièces jointes, documents | Gravelines (France) | Aucun transfert hors UE | DPA intégré aux conditions OVHcloud |
| Anthropic PBC | IA | A9, A11, A12 | États-Unis (non inscrit au DPF) | Clauses contractuelles types (module 3) ; AITD du 13/12/2026 (`aitd-intelligence-artificielle.md`) | DPA intégré aux conditions commerciales |
| Plus Five Five, Inc. (Resend) | E-mails | Destinataires et contenu des e-mails envoyés | États-Unis | DPF pour les données non RH (renouvellement en cours d'examen) ; ⚠️ e-mails aux salariés : clauses types du DPA à confirmer (vérifié le 13/12/2026) | DPA automatique |
| Google Cloud France / Google LLC | Gmail, Agenda, Drive | A6, A8, A11 | GALYA EVENTS : Google Workspace (Business Starter) sur galya-events.fr depuis le 15/12/2026 pour les consultations (contact@) et les photos (Drive de contact@) ; les confirmations Booking restent lues dans un compte Gmail grand public (contactgalya1@gmail.com) en attendant le changement d'adresse chez Booking | DPF (Google LLC) ; clauses contractuelles types de l'avenant | Avenant RGPD de Google (Cloud Data Processing Addendum) accepté le 15/12/2026 pour le compte Workspace ; conditions grand public pour le compte Booking restant. Les CGU recommandent un compte professionnel avec CDPA accepté (avis Ordalie du 11/12/2026) |
| Fondation OpenStreetMap | Cartes, géocodage | Adresse IP, adresses recherchées | Royaume-Uni | Adéquation | n/a (service public) |
| Shopify Inc. | Connecteur, seulement si la société le connecte | A17 | Canada / États-Unis | Contrat Shopify de la société | Contrat de la société |
| Intuit Mailchimp | Connecteur, seulement si la société le connecte | A17 | États-Unis | Contrat Mailchimp de la société | Contrat de la société |
| Slack Technologies | Connecteur, seulement si la société le connecte | A17 (noms de canaux) | Selon le contrat Slack | Contrat Slack de la société | Contrat de la société |
| Annuaire des entreprises (État, DINUM) | Recherche du SIRET d'un fournisseur | Nom et code postal du fournisseur | France | n/a | n/a (service public) |
