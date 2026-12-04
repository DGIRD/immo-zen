# Gestion déléguée (administrateur seul)

Activité d'administrateur de biens préparée dans Immo-Zen, en attendant la carte professionnelle « gestion immobilière » (loi Hoguet). **Réservée à l'administrateur** : menu Administration → Gestion déléguée (`#/gestion`). Rien n'est présenté aux abonnés ni sur le site vitrine.

## Garde-fous

- Base : les quatre tables `management_*` exigent à la fois d'être propriétaire de la ligne **et** administrateur (`iz_is_admin()`). Un abonné ne voit rien et ne peut rien créer, même sur ses propres biens (tests SQL `99i_gestion_deleguee`).
- Écran : rubrique `adminOnly` du menu ; la page refuse l'affichage à un autre compte.
- Réglementation : n'encaissez aucun loyer pour le compte d'un tiers avant la carte G, la garantie financière et le compte séquestre. Le mandat PDF indique « carte en cours de délivrance » et « garantie en cours de souscription » (`AGENCY_PENDING` dans `src/domain/managementDoc.ts`) : à remplacer avant toute signature réelle, avec le médiateur de la consommation.

## Données

| Table | Contenu | Règles |
|---|---|---|
| `management_mandates` | Mandat : bien, mandant, missions, honoraires, durée, annonce, statut | numéro chronologique attribué par le serveur et non modifiable ; brouillon seul supprimable ; résiliation datée ; bien du même compte |
| `management_applications` | Candidatures : revenus, garantie, dossier complet, statut | motif de refus obligatoire |
| `management_requests` | Demandes : type, catégorie, urgence, devis comparés, décision, coût final | rattachées à un mandat du même compte |
| `management_statements` | Relevés arrêtés par mois : appelé, encaissé, honoraires, travaux, versement, lignes | un par mandat et par mois ; versé = verrouillé |

Les loyers, paiements, baux et documents restent ceux de la gestion locative existante (Loyers et paiements, Locataires et baux, Documents) : le mandat s'appuie sur eux.

## Calculs (`src/domain/management.ts`)

- **Honoraires de gestion** : taux × sommes encaissées dans le mois, minimum mensuel s'il y a eu un encaissement, jamais plus que l'encaissé. GLI : taux × encaissé. Mise en location : taux × loyer charges comprises, le mois d'entrée du locataire.
- **Relevé** : encaissé − honoraires − interventions terminées à la charge du propriétaire − solde débiteur reporté. Un solde négatif n'est pas réclamé : il est reporté sur le mois suivant. Les relevés s'arrêtent dans l'ordre ; un relevé arrêté fait foi pour le report. Le dépôt de garantie n'entre pas dans les relevés.
- **Versement** : au plus tard n jours ouvrés après la fin du mois.
- **Référence de comparaison** : sur un lot à 1 050 € charges comprises, 4,9 % (gestion) + 2,5 % (GLI) donnent 77,70 € et un versement de 972,30 €, comme le relevé Manda observé.
- **Rentabilité** : rendement brut (loyer HC × 12 / coût d'acquisition), net de charges et d'honoraires, cash-flow mensuel après crédit, vacance et manque à gagner sur l'année.
- **Candidatures** : taux d'effort ≤ 33 % ou garantie solide (Visale, GLI, garant ≥ 3 fois le loyer) ; prévalidation si le dossier est complet et le profil n'est pas « fragile ».
- **Demandes** : devis coché, sinon le moins cher ; sous le seuil du mandat, commande automatique ; au-dessus, accord du propriétaire ; réparation locative à la charge du locataire.

## Améliorations par rapport au benchmark (Manda, juillet 2026)

| Manda | Immo-Zen |
|---|---|
| Versements seulement | Rendement brut et net, cash-flow après crédit, vacance chiffrée |
| Aide fiscale payante (160 € TTC) | Incluse par défaut, lien vers la déclaration |
| Récapitulatif envoyé par e-mail | Relevé consultable, PDF et Excel immédiats |
| 133 refus sur 134 sans motif visible | Grille affichée et motif de refus obligatoire |
| 3 types de demande | Catégories, urgence, devis comparés, seuil de validation |
| Pas de calendrier | Échéances du mandat, du bail, des assurances, du DPE, des versements |
| Champ « [préciser la date] » laissé dans le mandat, reconduction sur 30 ans, photos facturées 500 € | Mandat sans blanc, reconductions limitées (9 par défaut), photos réutilisables gratuitement |

## Limites

- Pas encore d'accès du propriétaire lui-même : l'espace bailleur est une vue préparée, consultée par l'administrateur.
- Pas de compte séquestre ni de virement automatique : le versement se marque à la main.
- Les statistiques de l'annonce (vues) sont saisies à la main.
