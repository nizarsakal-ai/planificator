# Dossier juridique de Planificator (lot 1) : brouillons

**Statut : brouillons à relire par un juriste ou un avocat avant toute mise en ligne.**
Ces textes décrivent ce que fait l'application au 25/11/2026, mis à jour le 09/12/2026 pour les fonctions de la V2 (heures RH, réserves et procès-verbal, connecteurs réels, boutique, Document Studio, relevés bancaires). Ils ont été écrits à partir du code. Ils ne sont pas encore publiés et ne remplacent pas un conseil juridique.

## Les documents

| Fichier | À quoi il sert | Où il ira |
|---|---|---|
| [mentions-legales.md](mentions-legales.md) | Identifier l'éditeur et l'hébergeur (loi LCEN n° 2004-575) | Page publique `/mentions-legales` (lot 2) |
| [politique-de-confidentialite.md](politique-de-confidentialite.md) | Informer toutes les personnes dont l'appli traite les données (RGPD art. 13 et 14) | Page publique `/confidentialite`, lien dans l'appli et dans les fiches des stores |
| [cgu.md](cgu.md) | Contrat d'utilisation entre l'éditeur et chaque société cliente | Page `/cgu` + case « J'accepte » à l'inscription |
| [accord-sous-traitance-dpa.md](accord-sous-traitance-dpa.md) | Contrat RGPD obligatoire (art. 28) quand une société extérieure utilise l'appli | Annexe des CGU |
| [registre-des-traitements.md](registre-des-traitements.md) | Registre obligatoire (RGPD art. 30) | Interne, à garder à jour, à montrer à la CNIL sur demande |
| [note-information-salaries-pointage.md](note-information-salaries-pointage.md) | Informer les salariés du pointage avec position (Code du travail L1222-4, CNIL) | À remettre aux salariés, à afficher, à présenter au CSE s'il existe |
| [modele-aipd-pointage-gps.md](modele-aipd-pointage-gps.md) | Modèle d'analyse d'impact (AIPD, RGPD art. 35) du pointage avec position, prérempli par l'éditeur | À compléter et signer par chaque entreprise cliente avant d'activer le pointage avec position (avis Ordalie du 11/12/2026) |
| [aitd-intelligence-artificielle.md](aitd-intelligence-artificielle.md) | Analyse d'impact des transferts vers Anthropic (IA), avec l'inventaire des données envoyées et l'état DPF des prestataires américains | À fournir aux entreprises clientes qui le demandent ; à revoir chaque année (avis Ordalie du 11/12/2026) |
| [contrat-service-pilote.md](contrat-service-pilote.md) | Contrat du service « Planificator Pilote » (travail administratif fait chaque mois, au forfait), avec ses offres et la fiche de souscription | À signer avec chaque entreprise cliente du Pilote, après relecture par un juriste et souscription de l'assurance responsabilité civile professionnelle |
| [revue-contrat-pilote-2026-12-26.md](revue-contrat-pilote-2026-12-26.md) | Propositions du 26/12/2026 sur le contrat Pilote et l'accord de sous-traitance, avec les décisions et vérifications restantes (pas un avis juridique) | Interne, pour la relecture juridique |

## Ce que Nizar doit fournir (repéré par « [À COMPLÉTER] »)

1. Pour chaque société concernée : raison sociale exacte, forme (SARL, SAS…), capital, SIREN/RCS et ville du greffe, adresse du siège, numéro de TVA.
2. Nom du directeur de la publication (en général le gérant ou le président).
3. ~~Une adresse e-mail de contact pour les questions de données personnelles~~ : **rgpd@planificatorpro.fr** (choisie par Nizar le 10/12/2026). Reste : un téléphone, et vérifier que la boîte existe chez OVH (le domaine reçoit ses e-mails chez OVH).
4. L'éditeur du service : quelle société « vend » ou met à disposition Planificator aux autres sociétés ?
5. Le prix du service, s'il est payant (sinon les CGU disent « gratuit pour l'instant »).
6. La ville du tribunal compétent (en général celle du siège).
7. Y a-t-il un CSE dans chacune des sociétés qui utilisent le pointage ?

## Fournisseurs : vérifiés le 25/11/2026 (détail dans les notes partagées)

Les textes reprennent ces vérifications. Il reste quatre actions :
- ~~**Cloudinary**~~ : réglé. Cloudinary ne fournit pas de DPA pour un compte en libre-service (réponse du 10/12/2026, demande n° 400614). Le stockage des fichiers a donc été déplacé chez **OVH SAS** (Object Storage, conteneur privé à Gravelines, France), dont l'accord de traitement fait partie des conditions OVHcloud. Les fichiers existants ont été copiés chez OVH le 10/12/2026. Cloudinary a été retiré du code (PR #378) et ses réglages supprimés de Vercel ; le compte Cloudinary `doknolw54` a été résilié le 11/12/2026 (désactivé, réactivable jusqu'au 10/01/2027, puis effacement définitif des anciennes copies).
- **Google** : vérifié le 10/12/2026 : toutes les connexions Google de la production (Gmail des réservations, Gmail des consultations, Drive des photos) utilisent des comptes **Gmail grand public** (@gmail.com), pas Google Workspace. Il n'y a donc **ni console d'administration ni avenant CDPA** : ce sont les conditions grand public de Google qui s'appliquent. ⚠️ Point à faire trancher par le juriste : pour des données de salariés et de clients, passer ces boîtes sur Google Workspace (qui offre l'avenant RGPD) est recommandé. **Avis Ordalie du 11/12/2026 :** le RGPD n'impose pas Workspace en soi, mais il est recommandé d'exiger ou de recommander un compte professionnel avec l'avenant accepté pour lire des e-mails et stocker des documents RH. Les CGU le recommandent désormais ; **Fait le 15/12/2026 (décision de Nizar) :** GALYA EVENTS est passée sur Google Workspace (Business Starter, domaine galya-events.fr, comptes contact@ et reservations@), avec l'avenant RGPD de Google (CDPA) accepté dans la console d'administration. Planificator lit désormais les consultations dans contact@ et dépose les photos dans le Drive de contact@ ; l'appli Planificator est autorisée dans la console avec un accès limité (Gmail lecture, Drive, connexion). Reste : les confirmations Booking sont encore lues dans contactgalya1@gmail.com (changement d'adresse refusé par Booking, transfert Gmail refusé), et l'ancienne boîte galyaevents1@gmail.com reste branchée le temps de la transition. Suivi détaillé : Livrables/2026-12-15-galya-passage-google-workspace.
- ~~**Resend**~~ : vérifié le 09/12/2026 sur dataprivacyframework.gov : certification DPF **active** (UE et Royaume-Uni), renouvellement en cours d'examen, valable jusqu'au 03/03/2027. À revérifier avant cette date.
- ~~**Neon**~~ : réglé le 10/12/2026 sur décision de Nizar : offre **Launch** (à l'usage, environ 13 à 15 $ par mois), restauration sur **7 jours**, copie de sauvegarde quotidienne à 00:00 UTC gardée **14 jours**. Avant : offre Build, 6 heures seulement.
- **Neon (transferts des données RH)** : vérifié le 13/12/2026. La certification DPF de Databricks ne couvre pas les données RH. Le DPA Databricks (v3 du 21/07/2023, section 8.1) applique les clauses contractuelles types (modules 2 et 3) à tout transfert non couvert par une décision d'adéquation, donc aux données des salariés ; il autorise aussi les données sensibles (annexe 1(B)). Les données restent à Francfort : le transfert ne concerne que les accès à distance depuis les États-Unis. Ce DPA s'applique sans signature : les conditions Neon (« Product Specific Schedule ») se rattachent au contrat-cadre Databricks (MCSA), qui indique que les termes du DPA y sont « incorporés par référence ». Une copie signée reste possible (formulaire de signature électronique en ligne de Databricks) si un client ou un contrôle en demande une ; ce n'est pas une obligation.
- **Resend (transferts des données RH)** : vérifié le 13/12/2026. Le DPF de Resend ne couvre pas les données RH ; pour celles-ci, les clauses contractuelles types (modules 2 et 3) du DPA Resend s'appliquent automatiquement avec ses conditions (section 6.2, version du 31/12/2025).

Anthropic n'est pas certifié DPF : le transfert repose sur les clauses contractuelles types de son contrat, ce qui est valable.

## Ce que ces textes engagent pour le lot 2 (code)

Les textes promettent certaines choses ; l'appli devra les faire avant la mise en ligne :

- ~~Effacer automatiquement les coordonnées GPS des pointages au bout de **2 mois**, en gardant les heures~~ : **en service** (`TIMECLOCK_GPS_PURGE_ENABLED`, tâche quotidienne vue dans les journaux de production les 12 et 13/12/2026).
- Messagerie interne : suppression des messages au bout d'un an **en service** (`STAFF_MESSAGES_PURGE_ENABLED`, vu dans les journaux le 13/12/2026). Propositions de remplacement terminées : suppression un an après le créneau **en service** (`SHIFT_OFFERS_PURGE_ENABLED`, vu dans les journaux le 13/12/2026). Disponibilités : préférences en cours, sans purge par l'âge.
- E-mails reçus : demandes clients non transformées en chantier, contenu effacé 12 mois après réception **codé et activé en production le 13/12/2026** (`ACQUISITION_EMAILS_PURGE_ENABLED`) ; extraits des réservations Booking effacés 12 mois après la fin du séjour **codé et activé le 13/12/2026** (`BOOKING_SNIPPETS_PURGE_ENABLED`).
- Procès-verbaux de réception et réserves (photos et signature stockées en base) : suppression 10 ans après la dernière réception du chantier **codée, à activer** (`RECEPTION_PV_PURGE_ENABLED`), migration de base `20261231090000_reception_retention_purge` appliquée en production et préproduction le 13/12/2026.
- Heures et pointages des salariés : suppression au-delà de 6 ans (mois entiers, pré-paie clôturée) **codée, à activer** (`HR_HOURS_PURGE_ENABLED`). Titres de séjour : effacement 5 ans après la fin du dernier contrat d'un salarié désactivé **codé, à activer** (`RESIDENCE_PERMIT_PURGE_ENABLED`).
- ~~Afficher un écran d'information et recueillir l'accord avant d'utiliser l'assistant IA (exigence Apple 5.1.2)~~ : fait (accord enregistré par utilisateur, avec sa version ; refus possible).
- ~~Permettre à chaque société de désactiver les fonctions d'IA (le DPA le promet)~~ : fait (réglage « IA activée » par société).
- Envoi réduit des PDF et images à l'IA : **codé, à activer** (`AI_DOCUMENT_MINIMIZATION_ENABLED`, PR #434) après comparaison sur des factures réelles.
- ~~Proposer la suppression du compte et l'export des données~~ : fait au lot 2b (Mon profil, page `/suppression-compte`). Reste à prévoir l'export des données d'une société pendant 30 jours après la fermeture de son espace.
- ~~Configurer la variable `NEXT_PUBLIC_PRIVACY_CONTACT_EMAIL` sur Vercel~~ : fait (présente en production, vérifié le 13/12/2026).
- ~~Ajouter la case d'acceptation des CGU à l'inscription, et les liens vers les pages légales~~ : fait au lot 2a.
- ~~Retirer de l'appli iOS la demande de position « toujours »~~ : fait au lot 2a.

## Réponses de Nizar du 10/12/2026

- **Éditeur :** GALYA EVENTS (SASU, capital 1 000 €, RCS Bobigny 992 885 251, TVA FR38992885251, 17 place du Général de Gaulle, 93100 Montreuil), reprise des informations enregistrées dans Planificator.
- **Directeur de la publication :** Maher Sakal, président.
- **Assistance :** assistance@planificatorpro.fr (redirection OVH vers la boîte de GALYA EVENTS), lundi-vendredi 9 h-18 h.
- **Prix :** abonnement mensuel par société, proposé par Claude le 10/12/2026 : Essentiel 49 € HT (jusqu'à 10 salariés), Pro 99 € HT (jusqu'à 30), Entreprise sur devis ; essai gratuit 30 jours ; sans engagement.
- **Tribunal :** tribunal de commerce de Bobigny.
- **Paie :** faite par l'entreprise cliente (son service paie ou son expert-comptable), éventuellement avec le module de pré-paie de Planificator.
- **Pointage :** chaque entreprise cliente est responsable de ses propres salariés (CSE, information, registre) : la note aux salariés reste un modèle à compléter par chaque société.
- **CSE :** un CSE ne se « crée » pas par l'éditeur : il est élu par les salariés, et obligatoire dès 11 salariés pendant 12 mois consécutifs (Code du travail L2311-2). Chaque société cliente coche l'une des deux phrases de la note.
- **Juriste :** pas encore désigné. Questions prêtes pour Ordalie dans les Livrables (2026-12-10-planificator-questions-ordalie).

## Nouveaux points de la V2 à faire valider (09/12/2026)

- **Signatures :** le PV de réception et le Document Studio enregistrent une signature dessinée ; le contrat de travail est accepté par le nom retapé et la date. C'est une signature électronique simple : vérifier qu'elle suffit pour chaque usage. Revue Ordalie du 11/12/2026 : le nom retapé seul ne prouve pas qui a signé, et le CDD comme le temps partiel doivent être signés des deux parties (L1242-12, L3123-6) et le CDD remis sous deux jours ouvrables (L1242-13). Réponse (drapeau `CONTRACT_SIGNATURE_OTP_ENABLED`, éteint par défaut) : code à usage unique par e-mail pour le salarié, signature de l'employeur par un administrateur, remise du PDF signé par e-mail avec sa date, alerte sur les CDD non remis à temps. Reste une signature électronique simple (pas qualifiée).
- **Distance au chantier :** le responsable voit si un pointage a été fait à plus de 300 m du chantier. C'est un usage de la position à présenter au CSE et à mentionner dans la note aux salariés (fait).
- **Connecteurs :** Shopify, Mailchimp, Slack et Google Agenda reçoivent l'accès de la société elle-même ; la société reste responsable des données de ses clients et abonnés.
- **Annuaire des entreprises :** service public, aucune donnée de personne physique n'y est envoyée hors le nom d'un fournisseur.

## Points à trancher avec le juriste

Réponses d'Ordalie du 11/12/2026 (détail dans les Livrables, `REPONSES-ORDALIE.md`) :
- ~~**Rôle de l'éditeur**~~ : confirmé (chaque société responsable pour ses salariés ; l'éditeur sous-traitant pour les sociétés clientes).
- ~~**Analyse d'impact (AIPD)**~~ : nécessaire pour le pointage avec position ; elle est faite par chaque société cliente, l'éditeur fournit le modèle (`modele-aipd-pointage-gps.md`).
- ~~**Durées de conservation**~~ : heures 6 ans, titres de séjour 5 ans après le départ, PV 10 ans après la réception ; effacements codés (voir plus haut).
