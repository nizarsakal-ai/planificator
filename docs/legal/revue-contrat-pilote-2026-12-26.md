# Contrat Pilote et accord de sous-traitance : propositions du 26/12/2026

**Ce document n'est pas un avis juridique.** Il répond aux sept réserves d'une relecture préliminaire faite par IA, qui n'est pas non plus un avis d'avocat. Nizar n'a pas validé le contrat. Les formulations proposées ont été écrites dans `contrat-service-pilote.md` et `accord-sous-traitance-dpa.md`, avec la mention « [À VALIDER : proposition du 26/12/2026, pas un avis juridique] ». Toutes les mentions « [À VALIDER] » déjà présentes sont gardées.

Sources lues le 26/12/2026 :
- article 28 et article 33 du RGPD, sur le site de la CNIL : https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre4#Article28 ;
- délais de paiement entre professionnels, Service Public Entreprendre, fiche F23211, vérifiée le 07/08/2026 : https://entreprendre.service-public.gouv.fr/vosdroits/F23211.

Ce qui vient d'ailleurs, notamment l'article 48 du Code de procédure civile et les articles 1170, 1171 et 1231-4 du Code civil, a été écrit sans relire le texte officiel. Il faut le vérifier sur Légifrance.

Attention : l'accord de sous-traitance est aussi l'annexe des CGU, donc il vaut pour **tous** les clients de Planificator, pas seulement pour ceux du Pilote. Les CGU elles-mêmes (article 10 sur la responsabilité, article 11 sur le sort des données, article 13 sur les litiges) n'ont pas été modifiées. Il faudra les aligner si ces propositions sont retenues.

---

## 1. Mise en route : point de départ et conditions (articles 5 et 7 du contrat)

**Problème :** l'article 5 faisait partir la mise en route « de la signature et de la remise des accès ». L'article 7 la faisait commencer « après le paiement ». Les deux textes ne disaient pas la même chose.

**Proposition :** l'article 5 fixe un seul point de départ. C'est le premier jour ouvré où les trois conditions sont toutes remplies :
1. le contrat est signé ;
2. les frais de mise en route sont payés ;
3. les accès sont remis.

L'article 7 renvoie à l'article 5. Il précise que le paiement ne suffit pas à lui seul. Le service mensuel, et donc la première facture du forfait, commence au plus tôt le lendemain de la fin de la mise en route. Le Prestataire confirme cette fin par e-mail.

Deux ajouts à l'article 7, repris de la fiche F23211 :
- la date d'échéance figure sur chaque facture ;
- les pénalités sont dues dès le lendemain de l'échéance, et l'indemnité de 40 € est due une fois par facture.

La fiche permet un paiement comptant, donc la règle « payable à réception » est possible. Le taux retenu, celui de la BCE majoré de 10 points, est au-dessus du minimum légal (3 fois le taux d'intérêt légal).

**Décisions à prendre :**
- Premier mois : on le facture au prorata des jours, ou on fait toujours commencer le service le 1er du mois ?
- La durée de 5 jours ouvrés pour la mise en route, et sa prolongation quand le Client tarde à répondre, conviennent-elles ?

## 2. Fin du contrat : restitution ou suppression (article 9 du contrat, article 9 de l'accord)

**Problème :** l'article 28.3.g du RGPD laisse au responsable du traitement, ici le Client, le choix entre supprimer les données et les lui renvoyer, avec la destruction des copies. Les deux textes prévoyaient seulement « export pendant 30 jours, puis effacement ».

**Proposition :** le Client choisit par écrit entre deux options :
- la restitution : ses données lui sont remises dans des formats courants, puis supprimées ;
- la suppression, sans restitution.

La suppression vise toutes les copies, y compris les sauvegardes, effacées au terme de leur cycle. Une seule exception : les données que le droit de l'Union ou le droit français oblige à conserver, pour la durée imposée et avec un accès limité. La suppression est confirmée par écrit.

**Décision à prendre :** que se passe-t-il si le Client ne répond pas ? La proposition : l'export reste ouvert 30 jours, puis les données sont supprimées.

**Vérifications sur pièces :**
- la durée réelle des sauvegardes chez Neon (7 jours de restauration et 14 jours d'instantanés) ;
- la durée de conservation chez OVH (copies, versions), chez Resend (journaux d'envoi) et dans les journaux Vercel ;
- les obligations légales de conservation qui pèsent sur GALYA EVENTS elle-même, s'il y en a.

## 3. Notification d'une violation de données (article 3.6 et annexe 1 de l'accord)

**Problème :** l'article 3.6 disait « dans les 48 heures », alors que l'annexe 1 disait « sans délai injustifié, au plus tard 48 heures ». Or l'article 33.2 du RGPD demande au sous-traitant de notifier « dans les meilleurs délais ».

**Proposition :** même phrase aux deux endroits : « dans les meilleurs délais et sans délai injustifié […], et au plus tard 48 heures après ». Une phrase ajoutée dit que ces 48 heures sont un maximum, pas un délai d'attente. Elle précise aussi que les informations manquantes sont envoyées ensuite au fur et à mesure (article 33.4 du RGPD).

**Décision à prendre :** garder 48 heures comme plafond, ou choisir un délai plus court, par exemple 24 heures, si l'organisation réelle le permet.

## 4. Audits (article 3.9 de l'accord)

**Problème :** l'article 28.3.h du RGPD demande au sous-traitant de permettre des audits, « y compris des inspections », par le responsable ou par un auditeur qu'il mandate, et d'y contribuer. Le texte d'avant posait trois limites fermes : « une fois par an au plus », « à la charge du Client », « préavis de 30 jours ». Ces limites pouvaient empêcher un audit justement quand il est le plus utile, par exemple après une violation ou à la demande de la CNIL.

**Proposition :**
- en principe, un audit par an, annoncé 30 jours avant ;
- ces limites ne s'appliquent pas après une violation, en cas de manquement sérieux signalé par écrit, ou à la demande d'une autorité de contrôle ;
- l'auditeur est tenu au secret et ne peut pas être un concurrent direct ;
- l'audit ne donne pas accès aux données des autres clients ;
- l'Éditeur peut d'abord fournir des documents, sans que cela empêche l'audit ;
- les frais sont à la charge du Client, sauf si l'audit révèle un manquement.

Une autre phrase a été alignée sur le RGPD : l'Éditeur « informe immédiatement » le Client si une instruction lui paraît contraire aux règles de protection des données.

**Décisions à prendre :** l'exclusion des concurrents directs comme auditeurs, et la prise en charge des frais quand l'audit révèle un manquement.

## 5. Tribunal compétent (article 12 du contrat)

**Problème :** une clause qui choisit le tribunal n'est valable que si les deux parties ont toutes deux contracté comme commerçants, et seulement si la clause est très visible (article 48 du Code de procédure civile, à relire sur Légifrance). Un client du Pilote peut ne pas être commerçant : artisan, profession libérale, association, société civile. Dans ce cas, la clause « Bobigny » serait réputée non écrite. Le tribunal de commerce ne serait pas non plus forcément le bon tribunal.

**Proposition :**
- si le Client a contracté comme commerçant, le tribunal de commerce de Bobigny est seul compétent ;
- sinon, ce sont les règles ordinaires qui s'appliquent ;
- la clause est écrite en gras et rappelée au-dessus des signatures de la fiche de souscription, avec une case « qualité du Client » et un paraphe.

**Vérifications :**
- pour chaque client, sa qualité de commerçant, sur son extrait Kbis ou sa fiche au registre national des entreprises ;
- le fait que le tribunal de commerce de Bobigny couvre bien Montreuil, le siège de GALYA EVENTS ;
- le nom exact de ce tribunal à la date de signature : certains tribunaux de commerce sont remplacés, à titre d'essai, par des « tribunaux des activités économiques ».

## 6. Manque à gagner (article 10 du contrat)

**Problème :** le contrat rangeait toute « perte de chiffre d'affaires » parmi les dommages indirects, donc sans réparation. Or pour un service de facturation, une facture que le Prestataire devait émettre et n'a pas émise cause une perte qui peut être un dommage direct. L'exclure entièrement pourrait vider de son sens l'obligation principale du contrat. Les textes en jeu sont l'article 1231-4 du Code civil (les suites « immédiates et directes ») et l'article 1170 du même Code (une clause qui prive de sa substance l'obligation essentielle est réputée non écrite). Les deux sont à relire.

**Proposition :** les dommages indirects restent exclus. Le manque à gagner qui est la suite immédiate et directe d'un manquement du Prestataire est réparé, dans la limite du plafond (le montant payé sur les 12 derniers mois).

**Décisions à prendre :**
- le niveau du plafond ;
- le fait qu'il soit couvert par l'assurance responsabilité civile professionnelle, qui n'est pas encore souscrite ;
- l'alignement de l'article 10 des CGU.

## 7. Sécurité, transferts et sous-traitants : à vérifier sur pièces avant de les garantir

**Proposition :**
- en tête de l'annexe 1, une phrase dit que les mesures décrivent l'état du service à une date donnée, sans garantie de résultat, et que le Client est prévenu avant tout changement qui baisserait la protection ;
- en tête de l'annexe 2, une phrase dit que les bases de transfert reprennent des vérifications datées, à refaire sur pièces avant chaque signature et au moins une fois par an.

**Ce qui a été regardé dans le code le 26/12/2026 :** c'est un premier repérage, pas une preuve.

| Affirmation de l'annexe 1 | Ce que j'ai trouvé |
|---|---|
| Mots de passe en empreinte bcrypt | bcrypt est utilisé (`src/auth.ts`, actions de profil) |
| Clés d'accès des services connectés chiffrées avec une clé distincte | chiffrement AES-256-GCM (`src/lib/encryption.ts`, `src/lib/integration/secrets/envelope.ts`) ; clé dans une variable d'environnement séparée |
| Traçabilité des documents RH, pièces jointes et accès automatisés | les tables de journal existent (`HrDocumentAccess`, `AcquisitionAttachmentAccessLog`, `AgentAccessLog`, `HistoryLog`, `IntegrationSecretAuditLog`) |
| « Les tentatives répétées de connexion […] sont limitées » | **non retrouvé** pour la connexion par mot de passe. Des limites existent pour l'agent et pour certains services connectés. À vérifier, ou à retirer du texte |
| Double authentification non proposée | confirmé (rien trouvé) |

**Vérifications sur pièces encore à faire, aucune n'est faite :**
- **Neon :** chiffrement au repos AES-256 et région Francfort, d'après la documentation Neon et les réglages du projet ; durée des sauvegardes.
- **Vercel :** région de calcul Francfort, d'après les réglages du projet ; certification Data Privacy Framework couvrant les données RH, sur dataprivacyframework.gov ; DPA accepté.
- **Databricks/Neon :** inscription au Data Privacy Framework ; clauses contractuelles types du DPA pour les données RH.
- **Resend :** certificat Data Privacy Framework, dont le renouvellement était « en cours d'examen » et qui était valable jusqu'au 03/03/2027 ; clauses contractuelles types pour les données RH.
- **Anthropic :** clauses contractuelles types (module 3), durée de conservation (30 jours) et absence d'entraînement sur les données, d'après les conditions commerciales en vigueur ; analyse d'impact des transferts du 13/12/2026.
- **OVH :** accord de traitement des conditions OVHcloud ; conteneur privé à Gravelines.
- **Super PDP et Google :** contrats du Client ; certification Data Privacy Framework de Google LLC.
- **OpenStreetMap (Royaume-Uni) :** que la décision d'adéquation de l'Union pour le Royaume-Uni est toujours en vigueur à la date de signature.
- **Confidentialité des personnes qui font le contrôle humain :** un engagement écrit existe-t-il ? Article 11 du contrat et article 3.3 de l'accord.

---

## Toujours en attente

- Le délai de 3 jours ouvrés pour les informations de pré-paie reçues après le 20 (article 6) : à confirmer par Nizar.
- Toutes les mentions « [À VALIDER] » et « [À COMPLÉTER] » restent en place jusqu'à la relecture juridique.
- L'assurance responsabilité civile professionnelle n'est pas encore souscrite.
