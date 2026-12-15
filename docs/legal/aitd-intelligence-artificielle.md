# Analyse d'impact des transferts (AITD) : fonctions d'IA de Planificator vers Anthropic

*Document du 13/12/2026, établi par l'éditeur de Planificator (exportateur, sous-traitant des entreprises clientes), à relire par un juriste. Base : RGPD art. 28, 44 à 46 ; décision d'exécution (UE) 2021/914 (clauses contractuelles types) ; guide pratique CNIL « Analyse d'impact des transferts de données » (version finale du 09/07/2025) ; recommandations 01/2020 du CEPD. Avis Ordalie du 11/12/2026 (question 6).*

*À revoir chaque année, et à chaque changement important : nouveau prestataire, nouvelle fonction d'IA, changement du contrat Anthropic ou du droit américain.*

---

## 1. Le transfert en bref

| Élément | Réponse |
|---|---|
| Exportateur | L'éditeur de Planificator, sous-traitant de chaque entreprise cliente (responsable du traitement). |
| Importateur | **Anthropic PBC** (États-Unis), sous-traitant ultérieur. |
| Pays de destination | États-Unis. |
| Outil de transfert | **Clauses contractuelles types** de la Commission (décision 2021/914), intégrées à l'accord de traitement (DPA) d'Anthropic, qui fait partie de ses conditions commerciales. Module applicable : **module 3** (sous-traitant vers sous-traitant ultérieur). *À confirmer en lisant le DPA signé : les sources secondaires indiquent que le DPA d'Anthropic intègre les modules 2 et 3.* |
| Inscription au Data Privacy Framework | **Non** : Anthropic n'apparaît pas sur la liste officielle (vérifié sur dataprivacyframework.gov le 13/12/2026). Le transfert ne peut donc pas reposer sur la décision d'adéquation 2023/1795 ; il repose sur les clauses types. |
| Accord des entreprises clientes | Le recours à Anthropic est annoncé dans l'accord de sous-traitance (annexe « sous-traitants ultérieurs ») ; chaque entreprise peut couper l'IA pour toute sa société (Paramètres). |
| Accord des utilisateurs | Chaque utilisateur accepte l'IA avant la première utilisation. **Cet accord ne remplace ni les clauses types ni la présente analyse** (avis Ordalie) ; il sert d'information et de garde-fou. |

## 2. Ce qui est envoyé (inventaire du code au 13/12/2026)

Anthropic est le **seul** prestataire d'IA. Les documents des véhicules et des RH sont lus **sur nos serveurs** (Tesseract), sans IA externe.

| Fonction | Déclencheur | Données envoyées |
|---|---|---|
| Assistant IA (copilote) | Utilisateur | Conversation, photo éventuelle, résultats de recherche dans la base (chantiers, clients, factures, salariés : nom et fonction ; absences **sans leur motif**) |
| Résumé d'une demande client | Utilisateur | Objet et texte de l'e-mail (12 000 caractères au plus, nettoyé des secrets) |
| Lecture des factures fournisseurs, des factures importées et des lignes d'achat | Utilisateur | Le document entier (PDF ou photo) : fournisseur, adresse, SIRET, coordonnées bancaires, montants |
| Lecture des relevés bancaires scannés | Utilisateur | Le relevé entier : titulaire, IBAN, opérations (dont salaires) |
| Logements (texte collé, réservations Booking) | Utilisateur ou tâche automatique | Texte de réservation : adresse, code d'accès, nom du loueur et du salarié hébergé, noms des équipes |
| Extraction des demandes clients reçues par e-mail | Tâche automatique ou administrateur | Objet, texte, extraits et jusqu'à 5 pièces jointes (plans, photos) |
| Import d'adresses pour les véhicules | Utilisateur, case à cocher | Le document entier, s'il n'a pas de texte lisible |

**Catégories de personnes :** salariés, clients et prospects des entreprises, fournisseurs, loueurs de logements, utilisateurs.
**Catégories de données :** identité et coordonnées, adresses, données professionnelles, données financières et bancaires, contenu d'e-mails et de pièces jointes. **Aucune donnée de santé n'est envoyée** depuis la correction de décembre 2026 (motifs d'absence retirés de l'assistant).
**Fréquence :** régulière, à chaque usage des fonctions.

## 3. Garanties de l'importateur

- **Pas d'entraînement** : les conditions commerciales d'Anthropic (en vigueur depuis le 17/06/2025) interdisent d'entraîner ses modèles avec le contenu des clients.
- **Conservation** : par défaut, les données envoyées par l'API sont **supprimées dans les 30 jours** ; une conservation plus longue s'applique seulement aux contenus signalés pour violation de la politique d'usage. Une conservation zéro (« zero data retention ») peut être demandée à Anthropic.
- **Traitement sur instructions** : le DPA limite le traitement à la fourniture du service, sur instructions documentées.
- **Sécurité** : chiffrement des échanges (HTTPS) ; certifications annoncées par Anthropic (à vérifier sur son centre de confiance).

## 4. Évaluation du droit américain

Le risque principal est l'accès des autorités américaines (FISA section 702, décret 12333). Depuis le décret présidentiel 14086 du 07/10/2022, ces accès sont limités à ce qui est nécessaire et proportionné, et un recours existe pour les personnes de l'Union (Data Protection Review Court). La Commission a jugé ces garanties suffisantes dans la décision d'adéquation 2023/1795 ; le CEPD a indiqué que ces garanties s'appliquent à **tous** les transferts vers les États-Unis, quel que soit l'outil utilisé, et peuvent être prises en compte dans une AITD fondée sur les clauses types.

Anthropic, fournisseur de services de communications électroniques au sens de la loi américaine, peut être concerné par la section 702. Les données envoyées sont toutefois **de nature professionnelle courante**, sans intérêt particulier pour le renseignement, et **conservées 30 jours au plus**.

**Conclusion de l'éditeur :** avec les clauses types, les garanties du décret 14086 et les mesures complémentaires ci-dessous, le niveau de protection est **essentiellement équivalent** à celui de l'Union pour ces transferts. *Conclusion à confirmer par un juriste.*

## 5. Mesures complémentaires

**En place :**
- double verrou : interrupteur IA de la société et accord de chaque utilisateur ; les extractions manuelles de demandes clients demandent aussi l'accord *(correction de décembre 2026)* ;
- adresse du service figée dans le code (impossible de rediriger les données ailleurs par une variable) ;
- textes tronqués (e-mails, conversation, texte de logement limité à 8 000 caractères) ;
- secrets retirés des e-mails avant envoi (mots de passe, clés) ;
- motifs d'absence (santé) jamais envoyés ;
- aucune conversation de l'assistant enregistrée chez nous (seulement un compteur) ;
- *(13/12/2026)* IBAN, BIC, adresses e-mail, numéros de téléphone et numéros de carte masqués avant envoi dans les textes libres, quand la fonction n'en a pas besoin : résumé d'une demande client (tout masqué) ; extraction des demandes clients (e-mail et téléphone du contact gardés car ce sont des champs à remplir, IBAN, BIC et cartes masqués) ; réservations Booking et texte libre d'un logement (téléphone de l'hôte, adresse et code d'accès gardés car extraits, le reste masqué) ;
- *(13/12/2026)* facture d'achat importée envoyée une seule fois : l'en-tête et les lignes sont lus dans la même réponse (au lieu de deux lectures en parallèle du même fichier) ;
- *(13/12/2026)* photo jointe à l'assistant : métadonnées (EXIF, dont la position GPS, la date et l'appareil) retirées sur notre serveur avant l'envoi ;
- *(13/12/2026, activé le 13/12/2026)* durées pour les extraits d'e-mails stockés : demandes clients non transformées en chantier effacées 12 mois après réception (`ACQUISITION_EMAILS_PURGE_ENABLED`), extraits des réservations Booking effacés 12 mois après la fin du séjour (`BOOKING_SNIPPETS_PURGE_ENABLED`) ; les deux interrupteurs sont allumés en production ;
- *(13/12/2026, prévu, interrupteur à allumer)* documents (PDF et photos) réduits avant envoi, derrière l'interrupteur `AI_DOCUMENT_MINIMIZATION_ENABLED` (éteint par défaut, pour comparer la qualité de lecture avant de l'allumer). Une fois allumé :
  - **factures fournisseurs (lecture de l'en-tête : fournisseur, SIRET, numéro, date, totaux)** : un PDF qui contient du texte n'est plus envoyé ; on envoie son texte, lu sur notre serveur (lignes et colonnes reconstituées), limité aux 2 premières pages et à la dernière, avec IBAN, BIC, e-mails, téléphones et numéros de carte masqués (aucun de ces champs n'est demandé) ;
  - **factures importées** : un PDF avec du texte est déjà lu sur notre serveur sans IA ; un PDF scanné part en PDF, réduit aux 2 premières pages et à la dernière ;
  - **lignes d'achat (achat importé : en-tête et lignes d'articles)** : le PDF est gardé, car la lecture du tableau d'articles dépend de la mise en page ; il est réduit aux 9 premières pages et à la dernière (10 pages ; les lignes lues sont plafonnées à 60, soit 2 à 4 pages sur une facture courante) ;
  - **photos** (factures, relevés bancaires, pièces jointes des demandes clients, import d'adresses des véhicules) : métadonnées retirées sur notre serveur (EXIF : position GPS, date, appareil) ; une photo illisible n'est pas envoyée ;
  - **import d'adresses des véhicules** : un PDF avec du texte part en texte masqué (adresses gardées, coordonnées bancaires, e-mails et téléphones masqués) ;
  - un PDF réduit est un nouveau fichier : les métadonnées du document d'origine (auteur, titre, logiciel) ne sont pas recopiées.

  **Ce qui n'est pas couvert :** les PDF scannés (sans texte) partent tels quels, sans masquage possible (seul le nombre de pages est réduit pour les factures) ; les relevés bancaires scannés partent entiers et sans masquage (toutes les opérations sont demandées et le sens débit/crédit dépend des colonnes) ; les plans et documents scannés joints aux demandes clients partent tels quels (déjà limités à 5 pièces et 10 pages) ; le contenu visible d'une photo (IBAN, nom, adresse imprimés) n'est pas masqué, seules ses métadonnées sont retirées. **Risque sur la qualité :** pour l'en-tête des factures, le texte reconstitué peut être moins bien compris que le PDF quand la mise en page est complexe (totaux dans des cadres) ; les montants restent toujours vérifiés par l'utilisateur et la cohérence HT + TVA = TTC est contrôlée. Comparer sur des factures réelles avant d'allumer l'interrupteur.

**À mettre en place (par ordre de priorité) :**
1. Demander à Anthropic la **conservation zéro** et l'inscrire dans le registre.
2. Allumer l'interrupteur de réduction des documents (`AI_DOCUMENT_MINIMIZATION_ENABLED`, voir « En place », prévu) après comparaison sur des factures réelles.

## 6. Information des personnes

Les entreprises clientes informent leurs salariés et clients (politique de confidentialité, note aux salariés) : finalité, destinataire **Anthropic (États-Unis)**, garantie **clauses contractuelles types**, et possibilité d'en obtenir une copie auprès de l'éditeur (rgpd@planificatorpro.fr). L'éditeur fournit ces informations aux entreprises (accord de sous-traitance, présente analyse).

## 7. Autres prestataires américains (rappel)

Vérification sur dataprivacyframework.gov le 13/12/2026 :

| Prestataire | Inscription DPF | Données RH couvertes ? | Conséquence |
|---|---|---|---|
| Vercel Inc. (hébergement) | Active (UE, Suisse, Royaume-Uni) | **Oui** | Transfert couvert par l'adéquation |
| Databricks, Inc. (service Neon, base de données ; entité Neon, LLC couverte) | Active | **Non** (données non RH seulement) | Pour les données des salariés, s'appuyer sur les **clauses types du DPA de Databricks/Neon** — *à vérifier dans ce DPA* |
| Resend (envoi d'e-mails) | Active, renouvellement en cours d'examen | **Non** (données non RH seulement) | Pour les e-mails aux salariés, s'appuyer sur les **clauses types du DPA de Resend** — *à vérifier dans ce DPA* |
| Anthropic PBC (IA) | **Non inscrit** | — | Clauses types (présente analyse) |

---

Fait le 13/12/2026, pour l'éditeur de Planificator. Prochaine révision : au plus tard le 13/12/2027.
