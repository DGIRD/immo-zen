# Création de SCI en ligne : statuts types

Page `#/creer-sci` (menu Prospection), ouverte à tous les comptes depuis le 19/12/2026 : le modèle a été validé par un avocat. Toute modification du texte des statuts doit lui être soumise à nouveau avant mise en ligne, puis `STATUTES_MODEL_VERSION` mis à jour.
Code : `src/domain/sciStatutes.ts` (modèle, contrôles), `src/domain/sciDossier.ts` (étapes de la frise, informations du guichet unique, bénéficiaires effectifs, pièces, annonce légale, fiche du dossier), `src/pages/SciStatutes.tsx` (dossier en écrans, PDF, ajout aux sociétés).

## Parcours (21/12/2026)
Écrans successifs avec une frise à gauche, de la saisie jusqu'au Kbis : projet (statuts types ou « J'ai déjà mes statuts », PDF déposé dans les documents), société, siège et activité, associés et apports (personnes ou sociétés, parts démembrées), gérance (filiation des gérants), règles (statuts types seulement), bénéficiaires effectifs, statuts, puis formalités à cocher (apports, notaire si apport d'immeuble, signature, annonce légale avec texte prêt, guichet unique avec pièces à cocher, Kbis et SIREN). Brouillon dans le navigateur et dans `user_settings.ui_prefs.dossier_sci` (repris sur un autre appareil).

## Clauses en attente de validation par l'avocat
`EXTENDED_CLAUSES_PENDING = true` : associé personne morale (comparution, signature par le représentant), parts démembrées (apport conjoint, numérotation, attribution des bénéfices et réserves) et option de vote « usufruitier pour les décisions ordinaires ». Tant que le drapeau est vrai, ces statuts ne se génèrent que pour l'administrateur. Exemples fictifs couvrant toutes les options (dont les clauses à valider) : `npm run statuts:exemples [dossier]`, copie du 21/12/2026 dans `statuts/exemples-2026-12-21/` des fichiers du projet. Les statuts sont rendus en mise en page aérée (`airy` de `buildDocPdf`).

**Audit de l'avocat du 21/12/2026** : corrections intégrées (démembrement chiffré avec barème 669, origine des fonds et mandataire commun ; intervention du conjoint ; agrément 1862/1863 ; gérance 1846/1847/1851, cogérance, gérant tiers identifié ; convocations par e-mail sur accord écrit ; premier exercice explicite ; notification de l'option IS ; trésorerie disponible ; médiation ; annexe limitée aux actes réels ; apport d'immeuble produit en « Projet de statuts » pour le notaire). Contrôles : capital et numérotation (`numbering`), gérant = associé ou gérant tiers, accords en genre, `votingPower` / `controlWarnings` (tableau « Qui décide ? » à l'étape Règles). Réponse point par point : `docs/STATUTS-SCI-AUDIT-2026-12-21.md` (copie `REPONSE-AUDIT.md` à côté des exemples). Le texte corrigé doit être revalidé par l'avocat.

## Principe (modèle « legaltech »)
- Un **modèle unique** de statuts, complété par les réponses du client, avec des **options fermées** : pas de rédaction sur mesure.
- Le client relit, signe et dépose lui-même (ou mandate Immo-Zen pour le dépôt au guichet unique).
- Aucune recommandation personnalisée : le choix IR / IS renvoie vers le comparateur et les guides.
- Loi n° 71-1130 du 31 décembre 1971, art. 54 et suivants : la rédaction d'actes pour autrui est réservée. Le modèle doit être **rédigé ou validé par un avocat**, et le site ne doit pas parler de « conseil juridique ».

## Options proposées au client
| Sujet | Choix |
|---|---|
| Régime fiscal | IR (objet limité à la location nue) ou option IS (art. 206-3 et 239 du CGI, révocable jusqu'au 5e exercice) |
| Apports | numéraire ; apport d'un immeuble (acte notarié obligatoire, signalé) |
| Époux communs en biens | clause art. 1832-2 du Code civil (le conjoint renonce ; s'il revendique, il faut l'ajouter comme associé) |
| Cessions | libres entre associés / libres en famille / agrément pour toutes |
| Décisions extraordinaires | 2/3, 3/4 ou unanimité |
| Gérance | associés et/ou un tiers ; gratuite ou rémunérée ; plafond d'emprunt sans accord des associés |
| Comptes courants | sans intérêt, préavis de remboursement en mois |

## Points soumis à l'avocat (modèle validé le 19/12/2026)
1. La rédaction de chaque article, en particulier l'agrément (art. 1861 à 1863), la transmission par décès et le démembrement des droits de vote.
2. La clause sur l'option IS : délai de notification et rédaction de la révocation.
3. Le traitement de l'apport en nature : faut-il le renvoyer systématiquement vers un notaire, sans le générer ?
4. Les mentions du PDF (pied de page, avertissement) et les conditions générales du service.
5. Le mandat de dépôt au guichet unique, si Immo-Zen dépose pour le client.

Exemples générés : `statuts-type-sci-ir.pdf` et `statuts-type-sci-is.pdf` (dossier du projet `statuts/`).

## Création clé en main (21/12/2026)
Choix de David : Immo-Zen dépose le dossier pour le client, **au même prix** (99 € HT, 79 € HT avec Pro), plus un **forfait de frais légaux de 290 € HT (348 € TTC)** encaissé par Stripe (plan `frais_legaux_sci`). Le forfait est pris haut pour couvrir l'annonce légale (forfait SCI 2026 : 191 € HT), le greffe (60,38 €) et le dépôt des bénéficiaires effectifs. Un forfait n'est pas un débours : il est facturé avec TVA.

- Client : étape « Envoi du dossier à Immo-Zen ». Il télécharge le pouvoir et la déclaration de non-condamnation préremplis, dépose les pièces signées (rangées dans ses documents), puis clique sur « Payer et envoyer le dossier ». La fonction `platform`, action `envoi_sci`, facture les frais légaux, plus la création si elle n'est pas déjà payée pour cette SCI. Le webhook appelle `iz_sci_dossier_paid` : le dossier passe à « envoyé » et le support est prévenu par e-mail.
- Administrateur : rubrique Administration › Dossiers et achats › Dossiers SCI. Il y trouve les pièces (lisibles seulement pour un dossier envoyé), la fiche PDF, le texte de l'annonce à copier et les étapes « annonce », « déposé », « régularisation », « immatriculée » (avec SIREN) et « clos ». `iz_admin_sci_dossier` envoie un e-mail au client à chaque étape, et la frise du client se met à jour.
- Table `sci_dossiers`, migration `20261221000100_dossiers_sci.sql`.
- Automatisation à venir : API du guichet unique de l'INPI (compte e-procédures, contrat d'interface), et partenaire d'annonces légales avec API.

**Capital versé sur appel (21/12/2026)** : `cashPaid: 'appel'` (choix « Versement du capital en numéraire » à l'étape Associés, statuts types seulement). Le greffe n'exige ni dépôt ni attestation pour une SCI. Les statuts prévoient une libération sur appel de la gérance (préavis de 15 jours, intérêt au taux légal, art. 1843-3) ; ni attestation du dépositaire, ni dépôt dans l'annexe, ni pièce « fonds ». La clause est nouvelle : elle figure dans `pendingClauses` (réservée à l'administrateur) jusqu'à la validation de l'avocat (exemple 08).

**Validation du 21/12/2026** : l'avocat a validé le texte corrigé (audit, associé personne morale, démembrement, capital sur appel) : `EXTENDED_CLAUSES_PENDING = false`, toutes les options sont ouvertes aux clients. Toute nouvelle modification du texte doit lui être resoumise (remettre le drapeau à vrai pour les clauses nouvelles).

**Confidentialité du domicile** (loi n° 2024-537 du 13 juin 2024) : case « ne pas publier mon domicile » par associé (et gérant non associé). Les statuts signés gardent l'adresse ; `buildStatutes(i, { occulted: true })` produit la version à adresses masquées déposée pour la publication ; la fiche du dossier rappelle la demande à cocher au guichet unique.

## Pièces au fil des étapes et lecture automatique (21/12/2026)

- Chaque pièce porte l'étape où elle est demandée (`requiredPieces(d)[].step`) : justificatif du siège à « Siège et activité », pièces d'identité et Kbis des associés à « Associés et apports », pièce du gérant non associé, déclaration de non-condamnation et pouvoir (avec leur modèle PDF) à « Gérance », attestation de dépôt (facultative) à « Dépôt des apports ».
- Les pièces obligatoires de chaque étape sont des champs obligatoires (`dossierErrors` : « Pièce à déposer : … ») : tant qu'il en manque une, les statuts ne peuvent pas être générés (choix de David du 21/12/2026). À l'étape « Signature des statuts », toutes les pièces sauf les statuts signés doivent être déposées (`missingBeforeSigning`) : le bouton « Statuts signés » n'apparaît qu'ensuite. À l'envoi, il ne reste que les statuts signés.
- Une pièce d'identité par personne, clé `id-<nom>` (les anciennes clés `id-g-` / `id-a-` sont reprises par `migratePieceKeys`).
- Bouton « Remplir depuis une pièce d'identité ou un justificatif de domicile » sur chaque personne (associé, gérant non associé, bénéficiaire effectif) et « Remplir depuis le Kbis » sur une société associée. Lecture par la fonction `justificatif` avec `kind: 'piece'` (même modèle et même quota que les tickets), format imposé et valeurs vérifiées dans `supabase/functions/_shared/identityDoc.ts`. Seuls les champs trouvés sont remplis ; le document lu n'est pas conservé (il se dépose dans la liste des pièces).

## Paiement (22/12/2026)

- **Création (99 € HT, 79 € HT en Pro)** : payée avant le téléchargement des statuts, même pendant la phase de lancement (migration `20261222000100_paiement_sci.sql`, `iz_use_sci_credit` sans exception « lancement » ; seul l'administrateur télécharge sans payer). Les PDF ne portent plus la mention « modèle Immo-Zen … » en bas de page.
- **Frais légaux (290 € HT)** : au choix, à l'envoi du dossier (« Payer et envoyer le dossier », création comprise si elle n'est pas réglée), ou d'avance à l'étape Statuts (« Tout payer maintenant » : `envoi_sci` avec `etape: 'avance'`, `sci_dossiers.fees_paid_at` renseigné par le webhook, dossier encore en brouillon). Le dossier part alors par « Envoyer le dossier à Immo-Zen » (`iz_sci_submit`), sans nouveau paiement ; un brouillon payé ne peut plus être supprimé. Chaque paiement et chaque envoi prévient le support par e-mail.
- Mise en service : appliquer la migration, puis redéployer `platform` et `stripe-webhook`.

## Contact, documents et traces (22/12/2026)

- En haut de « Créer une SCI », deux boutons :
  - **💬 Contact** : fil de messages du dossier (table `sci_messages`). Chaque message du client part par e-mail à `app_config.support_email` (contact@immo-zen.fr), avec `reply_to` = e-mail du client. Limite : 20 messages par heure. Immo-Zen répond dans Administration › Dossiers et achats › Dossiers SCI (`iz_admin_sci_message`) et le client est prévenu par e-mail. Un brouillon qui a écrit apparaît dans l'administration, avec la messagerie seule.
  - **📁 Documents** : statuts et version masquée, fiche du dossier, pouvoir, déclarations des gérants, pièces déposées, et documents reçus d'Immo-Zen (attestation de parution, Kbis : documents du compte qui portent le nom de la SCI).
- **Traces** : chaque étape enregistrée par Immo-Zen (`iz_admin_sci_dossier`) envoie un e-mail « [Trace SCI] » au support (date, auteur, statut, note).
- Migration : `20261222000200_messages_sci.sql`, à appliquer après `20261222000100_paiement_sci.sql`.

## Automatisations après l'envoi (22/12/2026)

- **Lien direct** : chaque e-mail à contact@ (dossier à traiter, message du client, traces) contient `#/admin?onglet=dossiers&dossier=<id>`. Ouvrir le lien ne commande rien : l'annonce légale se commande toujours par « Calculer le devis » puis « Commander l'annonce ».
- **Contrôle des pièces** (`src/domain/pieceCheck.ts`) : à chaque dépôt, la lecture assistée (fonction `justificatif`, dates d'expiration et de document en plus) vérifie le type, le nom, la validité de la pièce d'identité et l'âge du Kbis ou du justificatif (3 mois). Le résultat est gardé avec la pièce (`pieces.<clé>.check`) et résumé dans l'e-mail « dossier à traiter ». En administration, « Contrôler les pièces automatiquement » relit tout sans rien enregistrer. Le contrôle ne refuse rien tout seul.
- **Refus d'une pièce** : `iz_admin_sci_piece_refuse` (motif → `sci_dossiers.refused`, message dans le fil, e-mail au client, trace à contact@). Le client dépose une nouvelle version depuis l'étape « Envoi » (`iz_sci_piece_replace`, support prévenu).
- **Relances** (`iz_sci_followups`, cron `immozen-suivi-sci` à 7 h 30 UTC) : pièce refusée non remplacée depuis 3 jours → rappel au client ; dossier sans avancée depuis 3 jours (envoyé, annonce, déposé, régularisation) → alerte « [Suivi SCI] » à contact@.
- **Dossier INPI (zip)** : fiche préremplie, texte de l'annonce et toutes les pièces numérotées, liste des pièces manquantes le cas échéant.
- **Kbis reçu** : l'administration dépose le PDF (fonction `annonce-legale`, action `kbis`), rangé dans les documents du client et dans `pieces.kbis`. À l'étape « Immatriculée », la SCI est ajoutée aux sociétés du client (IR/IS, SIREN, parts), sauf limite de formule : le client est alors invité à l'ajouter lui-même.
- **Documents périmés** : l'empreinte du texte signé (`signPrints`) est gardée pour les statuts, le pouvoir et les déclarations. Si le dossier change ensuite, le document est signalé, la signature en cours peut être annulée et relancée sur la version à jour, et l'envoi est bloqué. Le lieu de signature ne périme pas le pouvoir ni les déclarations.
- **Pièce d'identité lue** pour remplir un associé ou le gérant non associé : rangée aussi comme pièce du dossier (pas de second dépôt).

Mise en ligne : appliquer la migration `20261222000400_automatisations_sci` AVANT la fusion, puis redéployer les fonctions (`annonce-legale`, `justificatif`).

## Ajouts inspirés des statuts Legalstart (22/12/2026, validés par l'avocat selon David)

Neuf clauses ajoutées au modèle (comparaison avec les statuts de la SASU Immo-Zen rédigés par Legalstart) :
1. acceptation des fonctions par le gérant associé (Gérance) et mention « … et des fonctions de gérant » à la signature ;
2. mandat déterminé pour les engagements avant le Kbis (compromis, prêt, assurance), seulement si le client décrit le projet (`preMandate` : adresse, prix maximum, prêt facultatif) — décret 78-704, art. 6 ;
3. fin des fonctions et société sans gérant (Gérance) ;
4. droit de préférence en cas d'augmentation de capital en numéraire (Capital social) ;
5. registre des procès-verbaux électronique possible et copies certifiées par un gérant (Décisions collectives). La signature simple d'Immo-Zen ne sert pas à signer des procès-verbaux ;
6. assemblée sans délai si tous les associés sont présents ou représentés ;
7. délégation de pouvoirs du gérant, écrite et limitée ;
8. mise à jour des statuts après transfert du siège ;
9. retrait des clauses de constitution à la première mise à jour.

STATUTES_MODEL_VERSION passe au 22/12/2026. Exemple : /mnt/project-files/statuts/exemple-statuts-ajouts-2026-12-22.pdf (hors dépôt).
