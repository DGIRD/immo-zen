# Loyers de marché et taux de crédit

Expression de besoin des 29 et 30 octobre 2026. Calculs : `src/domain/marketRent.ts`, `src/domain/marketRentLookup.ts`, `src/domain/loanRates.ts` (tests : `tests/marketRent.test.ts`, `tests/loanRates.test.ts`). Migration : `supabase/migrations/20261030000100_loyers_marche_taux.sql`.

## Loyer de marché

**Source.** Carte des loyers (ANIL, ministère chargé du Logement), millésime chargé par l'administrateur (Administration → Réglages → Données de marché). Loyers d'annonce, charges comprises, location vide, par commune : bas (`lwr.IPm2`), central (`loypredm2`), haut (`upr.IPm2`), en €/m²/mois. Mention affichée : « Estimations ANIL, à partir des données du Groupe SeLoger et de leboncoin ».

**Calcul.** Loyer mensuel CC = indicateur × surface, arrondi à l'euro (bas, central, haut).

| Règle | Contenu |
|---|---|
| Segment | Maison → maisons ; appartement 1-2 pièces → T1-T2 ; 3 pièces et plus → T3+ ; pièces inconnues → appartements (tous). Segment absent : repli sur appartements (tous), signalé. |
| Paris, Lyon, Marseille | Indicateur de l'arrondissement (code postal), sinon de la commune. |
| Meublé | Coefficient 1,15 par défaut (réglable par l'administrateur, modifiable par bien). |
| Hors charges | CC − charges mensuelles du bien (provision ; dans le simulateur, provision saisie ou 80 % des charges de copropriété). Charges inconnues : CC seul, signalé. |
| Fiabilité | Bonne : niveau commune, R² ≥ 0,5, ≥ 30 annonces. Faible : R² < 0,5, < 30 annonces, ou fourchette trop large (haut − bas > 60 % du central, seuil réglable). Moyenne sinon (EPCI, maille). Un cran de moins si la surface s'écarte de plus de 50 % du bien type (37, 52, 72 ou 92 m²) ou en cas de repli de segment. |
| Photographie | Fourchette, millésime, segment, fiabilité et date enregistrés avec le bien (`properties.market_rent`). Recalcul automatique si les caractéristiques changent ; un nouveau millésime est proposé (« Mettre à jour »), jamais appliqué seul. Saisie manuelle possible (le plafond légal ne peut pas être relevé). |
| Reprise | Jamais automatique : « Reprendre bas et haut dans la simulation » (loyers au m² hors charges), « Utiliser le loyer central », ou dans un nouveau bail « Utiliser le loyer central / le plafond légal ». |

**Encadrement.** Dans les 9 territoires encadrés (Paris, Lille-Hellemmes-Lomme, Plaine Commune, Est Ensemble, Lyon et Villeurbanne, Montpellier, Bordeaux, Pays basque, Grenoble-Alpes Métropole), le loyer haut = loyer de référence majoré × surface (hors charges ; CC = plafond + charges). Le plafond est cherché par commune, zone, nombre de pièces (4 = 4 et plus), année de construction, type de location (vide ou meublée) et type de logement (grilles distinctes appartement / maison au Pays basque et en Seine-Saint-Denis). **Zone trouvée d'après l'adresse** : adresse géocodée au numéro (Géoplateforme), point cherché dans les contours des zones (`rent_cap_zones` : quartiers administratifs à Paris, IRIS à Lille, Lyon-Villeurbanne et Bordeaux, secteurs en Seine-Saint-Denis, communes ou parties de communes au Pays basque), relié au plafond par son code (`rent_caps.zone_code`). Dans une commune couverte en partie, une adresse hors des contours est hors zone. Le choix manuel de la zone reste prioritaire ; sans numéro de rue, en limite de contour ou sans contour numérisé (Grenoble-Alpes Métropole), la zone est à choisir. Fin de validité : celle de la grille ; grille la plus récente terminée alors que l'encadrement continue : « nouveaux plafonds non encore publiés », retour au haut de la Carte des loyers ; après la fin de l'encadrement (réglage, 23/11/2028) : plafonds expirés. Commune encadrée sans plafonds chargés : message d'alerte.

**Complément de loyer.** Saisi dans la prospection (`properties.rent_complement`, `rent_complement_reason`), dans le bail et le contrat de bail (`leases.contract.rent_complement`), repris de la prospection vers le bail. Contrôles (`src/domain/rentComplement.ts`, service-public.fr F34413) : le plafond porte sur le loyer de base (loyer hors charges moins le complément) ; complément possible seulement avec un loyer de base au loyer de référence majoré ; caractéristiques justificatives obligatoires (mentionnées au bail) ; interdit pour un logement classé F ou G et affichage des neuf défauts qui l'interdisent (baux signés depuis le 18 août 2022). Le contrat de bail reprend les loyers de référence et de référence majoré de la grille trouvée.

**Où.** Fiche unique prospection/simulation (calcul automatique), fiche du bien (calcul sur demande), nouveau bail (relocation, comparaison au dernier bail), tableau de prospection (colonnes « Loyer de marché central » et « Écart loyer / marché », masquées par défaut, exportées).

## Taux de crédit

| Donnée | Source | Mise à jour |
|---|---|---|
| Barème des taux nominaux hors assurance (10, 15, 20, 25 ans…) | Saisi par l'administrateur (Observatoire Crédit Logement/CSA, courtiers) ; réutilisation automatique de Crédit Logement soumise à son accord | Mensuelle ; « à vérifier » au-delà de 45 jours |
| Taux effectif moyen et taux d'usure par tranche (< 10 ans, 10-20 ans, ≥ 20 ans, variable, relais ; personnes morales) | Banque de France ; 4e trimestre 2026 chargé par la migration | Trimestrielle, saisie avant le 1er janvier, avril, juillet, octobre |

- Taux proposé : interpolation linéaire entre les deux durées voisines du barème (22 ans entre 3,55 % à 20 ans et 3,70 % à 25 ans → 3,61 %) ; hors barème, durée la plus proche (signalé). Repris sur clic (« Utiliser ce taux »).
- TAEG estimé : taux actuariel annuel ((1 + i)¹² − 1) égalisant capital − frais de garantie et de dossier et les mensualités assurance comprise, sans différé. Comparé au taux d'usure de la tranche et de l'emprunteur (particulier ou société, sélection dans le financement) : sous le plafond, proche (< 0,25 point), dépassé (« Financement probablement refusé »).
- Trimestre non chargé : « Plafond non à jour », jamais de valeur périmée.
- Scénarios (simulateur) : cash-flow et rendement brut aux loyers bas, central et haut de marché, et aux taux référence − 0,3, référence, référence + 0,3 point.
- Biens détenus : taux du crédit comparé au barème de la durée restante ; « Renégociation à étudier » au-delà de 0,7 point (réglable).

## Mise à jour automatique (fonction serveur « marche », chaque nuit)

| Donnée | Source interrogée | Publication | Chargement |
|---|---|---|---|
| Carte des loyers | API data.gouv.fr, jeu `carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-AAAA` (année en cours, sinon précédente) | Décembre | Automatique : segment par segment dès qu'un fichier est nouveau ou republié (somme de contrôle) ; reprise la nuit suivante si le temps manque (100 s par exécution) |
| Taux d'usure | Page publique de la Banque de France `taux-dusure-AAAA-qN`, trimestre en cours et suivant | Fin de chaque trimestre | Automatique dès publication ; un trimestre déjà présent (saisi à la main) n'est jamais écrasé |
| Plafonds de Paris | Données ouvertes de la Ville de Paris (`logement-encadrement-des-loyers`, année) | 1er juillet | Automatique : un plafond par quartier administratif (zone = quartier), rangé sous son arrondissement ; validité du 1er juillet au 30 juin, au plus tard à la fin de l'encadrement (réglage) |
| Barème des taux par durée | — (Crédit Logement/CSA : reproduction soumise à accord) | Mensuelle | Saisie par l'administrateur ; rappel par e-mail le 1er du mois |
| Plafonds des 8 autres territoires et contours des zones (Paris compris) | Jeu ouvert « RNLR » de Loyer Conforme sur data.gouv.fr (`encadrement-des-loyers-loyers-de-reference-de-toutes-les-villes-encadrees-depuis-2019`, licence ODbL, d'après les arrêtés préfectoraux) | À chaque nouvel arrêté | Automatique à chaque nouvelle version des fichiers : grilles en vigueur, à venir ou terminées depuis moins d'un an, une ligne par commune de la zone ; fin de validité « fin de l'expérimentation » remplacée par un an de grille ; contours des découpages en vigueur. Rappel quand la grille la plus récente d'un territoire est terminée. Le modèle CSV reste possible pour corriger un territoire. |

- Garde-fous : fichier jugé incomplet (moins de 1 000 communes, moins de 500 plafonds de Paris, tableau d'usure incomplet) : rien n'est remplacé ; chaque source est indépendante ; remplacement en une transaction (plafonds) ou par lots ordonnés (Carte).
- Suivi : Administration → Réglages → Données de marché → « Mises à jour automatiques » (dernier chargement de chaque source) ; journal `job_runs` (« marche ») ; un échec apparaît dans Incidents et est signalé par e-mail, une fois par semaine au plus pour la même erreur.
- Rappel du 1er du mois (adresse de support) : barème à saisir, usure du trimestre manquante, millésime ancien, arrêtés à vérifier, fin de l'encadrement dans moins de 45 jours, et ce qui a été chargé ou a échoué.
- Mise en route : migration `20261030000200_donnees_marche_auto.sql`, workflow « Fonctions serveur Supabase » (fonction `marche`), puis `supabase/scheduling-marche.sql` dans le SQL Editor. Aucune clé d'API.

## Limites

- Formats des sources lus d'après leur publication au 30/10/2026, sans accès réseau depuis l'environnement de développement : testés sur des réponses simulées. Un changement de format est détecté (rien n'est remplacé) et signalé.
- Le jeu ouvert RNLR de data.gouv.fr est figé depuis le 3 décembre 2026 (seule l'API de Loyer Conforme reçoit les nouveaux arrêtés). La grille 2027 de Grenoble est ajoutée au chargement (`supabase/functions/_shared/capsGrenoble2027.ts`). Pays basque : grille de l'arrêté du 24 novembre 2026 à saisir dans Administration.
- Zone d'encadrement non déduite de l'adresse à Grenoble-Alpes Métropole (contours non numérisés dans le jeu ouvert) ni pour une adresse sans numéro de rue : choix manuel.
- Pas de tendance mensuelle des taux au tableau de bord (série MIR1 de la Banque de France non chargée).
- La fourchette ne tient compte ni de l'étage, ni du DPE, ni de l'état, ni des extérieurs.
