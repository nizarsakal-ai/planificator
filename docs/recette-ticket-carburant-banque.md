# Recette locale — ticket carburant du chauffeur × relevé bancaire

Date : 24/11/2026. Reprise du travail engagé par Codex, sur `main` à jour (`fe0f567`), branche locale
`recette/ticket-carburant-local`. Ce travail n'a été ni poussé ni déployé.

**Périmètre**
- Lecture automatique des tickets carburant.
- Mode manuel.
- Rapprochement avec un relevé bancaire CSV.
- Absence de doublon, côté véhicule et côté facture fournisseur.

**Hors périmètre** : ticket de péage (suivi ailleurs).

**Contraintes respectées**
- Données 100 % fictives : enseignes, adresses, cartes et montants inventés.
- Base PostgreSQL locale jetable.
- Pièces stockées en mémoire.
- Aucun service externe.
- Aucun accès aux données réelles.
- Aucun drapeau de déploiement modifié : les drapeaux de lecture et de comptabilité sont activés **dans le processus de test uniquement**.

## 1. Rejouer la recette

```bash
sudo -u postgres psql -c "create database recette_ticket_test owner test"
DATABASE_URL=postgresql://test:test@127.0.0.1:5432/recette_ticket_test npx prisma migrate deploy
RECETTE_DATABASE_URL=postgresql://test:test@127.0.0.1:5432/recette_ticket_test RESEND_API_KEY=re_test_dummy npm run test:recette:ticket-carburant
```

La commande enchaîne quatre étapes :
1. Elle empaquette le lecteur local (Tesseract isolé).
2. Elle exécute R1 à R4 sur la base jetable : celle-ci est refusée si l'hôte n'est pas local ou si son nom ne contient pas « test ».
3. Elle exécute R5, l'écran du chauffeur sur iPhone simulé.
4. Elle écrit, en option, un rapport JSON et des captures si `RECETTE_REPORT_DIR` est défini.

Cette recette n'est pas branchée sur la CI : elle requiert Chromium et une base locale.

**Fichiers** (`tests/vehicules/v3/recette/`) :

| Fichier | Rôle |
|---|---|
| `generate-tickets.cjs` | génère les 5 tickets fictifs (JPEG) et la vérité attendue (`tickets/expected.json`) |
| `ocr-tickets.recette.test.ts` | R1 — lecture réelle |
| `bank-reconciliation.recette.test.ts` | R2/R3 — relevé CSV × tickets, facture fournisseur |
| `manual-mode.recette.test.ts` | R4 — mode manuel |
| `ui/run.cjs` | R5 — écran chauffeur |

## 2. Résultats

**Résultat global : 4/4 tests sur base jetable et 4/4 scénarios d'écran passent.** Avant correction, deux défauts produit, décrits au § 3, faisaient échouer R1 et R2.

### R1 — Lecture réelle par le moteur local (5 tickets fictifs)

Critère retenu : **aucune valeur proposée fausse**. Une valeur absente est acceptable, puisque le chauffeur la saisit.

| Ticket fictif | Montant | Litres | Date | Km | Carburant | Remboursement | Durée |
|---|---|---|---|---|---|---|---|
| t1 gazole, ticket net | — (lecture incohérente, retenu) | — | ✔ 05/11 | ✔ 123456 | ✔ | non ✔ | 6,5 s |
| t2 gazole, photo de travers, floue | ✔ 78,40 | ✔ 42,85 | ✔ | — | ✔ | non ✔ | 5,2 s |
| t3 SP95-E10 | ✔ 54,90 | ✔ 30,00 | ✔ | — | ✔ | non ✔ | 6,5 s |
| t4 épicerie (non carburant) | ✔ 12,40 | — ✔ | ✔ | — | non ✔ | non ✔ | 6,4 s |
| t5 avoir / remboursement | — ✔ (jamais repris) | — ✔ | ✔ | — | ✔ | **oui ✔** | 6,2 s |

**Aucune valeur fausse n'a été proposée.** Sur t1, le moteur lit « 95,950 » et « 19,98 » au lieu de 95,50 et 79,58. L'analyse détecte l'incohérence entre les montants et ne propose rien : le chauffeur saisit le montant.

### R2/R3 — Relevé CSV fictif × tickets (deux camions partis le même jour)

**Scénario**
- Camions A (carte X1111) et B (carte X2222), en tournée du 02 au 14/11 sur deux chantiers fictifs.
- Relevé fictif de novembre : 7 lignes, dont 2 virements et 1 crédit.
- Puis un relevé chevauchant, exporté plus tard.

| Étape | Attendu | Résultat |
|---|---|---|
| Tickets A (05/11) et B (06/11) envoyés à la pompe | 2 pleins « à valider » avec justificatif | ✔ |
| Rejeu réseau du même envoi (même clé) | rien de nouveau | ✔ |
| Import du relevé, puis enregistrement automatique | cartes apprises grâce aux tickets ; pleins sans ticket du 09/11 (A) et du 10/11 (B) créés seuls, sur le bon camion ; lignes des tickets non recréées | ✔ (2 créés) |
| Carte X3333 inconnue, deux camions en route, ville hors tournée | proposée aux deux camions, jamais créée seule | ✔ |
| Ticket du 09/11 photographié **après** le relevé | complète le plein du relevé (litres + justificatif), pas de second plein | ✔ |
| Confirmation manuelle de X3333 sur A, avec double clic | 1 seul plein ; ligne retirée des propositions de B | ✔ |
| Réimport du même fichier | refusé (« déjà importé ») | ✔ |
| Relevé chevauchant (09/11 répété, 18/11 nouveau) | 18/11 créé (carte reconnue) ; 09/11 = collision à trancher en comptabilité, aucun plein | ✔ |
| Relance de l'enregistrement automatique | 0 création | ✔ |
| Coûts par chantier | A : 233,50 € sur son chantier + 54,90 € hors tournée ; B : 139,60 € | ✔ |
| Facture fournisseur issue du ticket (comptabilité activée dans le test) | 1 seule facture « à valider » malgré le rejeu et un second envoi du même plein avec une autre photo | ✔ |

### R4 — Mode manuel (service)

| Cas | Résultat |
|---|---|
| Lecture désactivée | l'écran est averti (`recognitionEnabled: false`) ; un appel direct est refusé (`RECOGNITION_DISABLED`) sans rien écrire ✔ |
| Lecture activée, moteur absent | `RECOGNITION_UNAVAILABLE`, rien d'écrit ✔ |
| Saisie manuelle (virgules françaises, compteur facultatif) | justificatif + plein « à valider » ✔ |
| Ticket du jour, quelle que soit l'heure | accepté (non-régression #156) ✔ |
| Litres illisibles, montant nul ou négatif, date future | refusés, aucun fichier stocké ✔ |

### R5 — Écran chauffeur (iPhone 13 simulé, API simulée, tickets fictifs comme photos)

| Scénario | Résultat |
|---|---|
| Lecture désactivée | aucune demande de lecture ; champs vides ; saisie puis envoi ✔ |
| Lecture en panne (503) | message « saisissez les montants » ; saisie puis envoi ✔ |
| Lecture puis correction par le chauffeur | champs préremplis ; la correction des litres est bien envoyée ✔ |
| Coupure réseau pendant l'envoi, puis renvoi | même clé d'envoi les deux fois : jamais deux enregistrements ✔ |

## 3. Défauts trouvés pendant la recette, corrigés en local (non poussés)

1. **Litres jamais lus sur la présentation courante des tickets.** Le volume figure souvent sous le nom du carburant (« GAZOLE » puis « 42,85 L x 1,830 EUR/L »). Or la règle ne regardait que la ligne du carburant ou une ligne « VOLUME/QTE ».
   - **Correction** (`document-recognition-domain.ts`) : la ligne du **prix au litre** (`EUR/L`, `€/L`) est aussi candidate.
   - **Garde-fous inchangés** : l'unité reste obligatoire et le ticket doit nommer un carburant ; une bouteille d'eau de 1,5 L n'est jamais prise.
   - **Tests** : `document-recognition.test.ts` (70/70).
2. **Plein d'une station sans enseigne reconnue invisible sur le relevé.** Les aires d'autoroute et stations de grande surface (« CARTE X2222 AIRE DES CORBIERES ») ne contiennent ni Total, ni Esso, ni « STATION ». La carte n'était donc pas apprise et le relevé « ne voyait » pas ce plein.
   - **Correction** (`bank-fuel-domain.ts` `statementFuelLines`, `bank-fuel-service.ts`) : un paiement carte qui correspond exactement à un ticket carburant déjà enregistré (même montant, à ± 1 jour) est un plein. Il sert à reconnaître la carte et n'est **jamais** recréé.
   - **Tests** : `bank-fuel.test.ts` (3 cas ajoutés).

**Non-régression**
- `npm run test:vehicules:v3` : 365/366. L'échec R2 de `fuel-estimate` existe aussi sur `main` sans ces changements.
- `driver-fuel-ticket.pg` : 2/2.
- `tsc` : 54 erreurs, identiques à `main`.
- `test:vehicules:v3:ocr` : 35/36. L'échec R4 « scripts npm » existe aussi sur `main`.

## 4. État des travaux livrés (sur `main`)

| PR | Contenu | Couvert par la recette |
|---|---|---|
| #151 | coûts par chantier automatiques | R2 (coûts) |
| #152 | cartes bancaires : détection des pleins, carte → camion, enregistrement automatique à l'import | R2/R3 |
| #153 | ticket photographié par le chauffeur : justificatif + plein complété ou créé | R1, R2, R4, R5 |
| #154 | km estimés automatiques, consommation mesurée, compteur lu sur le ticket | R1 (km lu), R4 (km saisi) |
| #156 | ticket du jour plus refusé comme « dépense future » | R4 |
| #160 | ticket de péage | **hors périmètre** |
| #164 | facture fournisseur « à valider » depuis le ticket, sans doublon | R2 |
| #166 | doublons de factures fournisseurs signalés | non rejoué (comptabilité) |

L'état de la production (drapeaux, déploiement) n'a pas été vérifié : ce n'était pas autorisé dans ce cadre.

## 5. Ce qui reste

**À faire avant de compter sur la lecture automatique en production**
1. **Calibrer sur de vrais tickets.** Sur le ticket fictif le plus net, le moteur confond encore des chiffres en police à chasse fixe (« 95,950 », « 52,30 LL »). Sans danger, puisqu'aucune valeur fausse n'est proposée, mais le chauffeur doit alors saisir. Pour aller plus loin, il faut quelques photos de vrais tickets, anonymisées et fournies par l'exploitation, ajoutées au jeu de recette.
2. **Vérifier les drapeaux de production**, côté exploitation (non vérifié ici, aucun changement fait) :
   - `PLANIFICATOR_VEHICLE_DOCUMENT_RECOGNITION_ENABLED` : lecture des tickets ;
   - `ACCOUNTING_MODULE_ENABLED` : facture fournisseur et import bancaire.
3. **Capacité de lecture** : une lecture à la fois par instance, environ 6 s par ticket. Plusieurs chauffeurs au même moment reçoivent « lecture en cours » et peuvent saisir à la main. À surveiller au premier départ groupé.

**Risques de doublon résiduels**, chacun avec une proposition :
4. **Montant mal saisi par le chauffeur** (ex. 95,05 au lieu de 95,50). Le relevé ne retrouve pas le ticket (montant exact exigé) : un second plein « à valider » apparaît, et l'alerte de doublon du registre ne le signale pas (même montant exigé). Proposition : signaler « doublon possible » quand un plein du relevé et un ticket du même camion, le même jour, diffèrent de moins de 1 €.
5. **Relevés qui se chevauchent sans identifiant bancaire.** La ligne répétée est conservée comme « collision » à trancher en comptabilité. Si on la déclare « opération distincte » par erreur, un second plein sera créé. Préférer des exports avec identifiant d'opération, ou des périodes qui ne se chevauchent pas.

**Limites connues**
6. **Pleins sans enseigne et sans ticket** (aire d'autoroute, grande surface) : ils ne sont toujours pas reconnus sur le relevé. Ils n'entrent dans les coûts qu'avec le ticket du chauffeur. Proposition : liste blanche de stations de grande surface, ou repérage par le bureau.

**Non couvert par cette recette**
7. **Rapprochement comptable banque ↔ facture fournisseur issue du ticket** (`autoReconcile`, factures à valider puis validées). À rejouer dans la recette comptabilité.
8. **Échecs de tests préexistants sur `main`**, sans lien avec ce travail : `fuel-estimate` (R2) et `ocr-packaging` (R4, scripts npm).

**Livraison**
9. Les deux correctifs du § 3 et la recette sont sur la branche locale `recette/ticket-carburant-local`, **non poussée**. Ils attendent la revue et la décision de publication.
