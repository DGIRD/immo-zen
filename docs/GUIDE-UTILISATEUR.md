# Guide utilisateur — lots 1 et 2

## Assistant

La barre **Cherchez, ajoutez ou demandez** (en haut, ou Ctrl+K ; bouton **+** en bas sur téléphone) sert à tout : retrouver un bien, un locataire ou une dépense, ajouter un paiement, un bien ou un bail, et poser une question. **Ouvrir l'assistant**, au bas de la liste, ouvre l'assistant d'Immo-Zen. Il montre d'abord **ce qui est à faire sur l'écran ouvert** (loyer en retard, quittance prête, visite, révision…), puis deux ou trois demandes toutes prêtes.

- **Sans clé d'API** (ou en mode démonstration) : il répond à partir de l'aide intégrée (questions proposées selon la rubrique, étapes, boutons pour s'y rendre).
- **Avec l'assistant IA** (API Claude, [MISE-EN-SERVICE](MISE-EN-SERVICE.md) §7) : il répond aux questions formulées librement, tient compte de la conversation et :
  - répond sur **vos données** (lecture seule) : biens détenus et en prospection, baux et locataires, loyers appelés, encaissés et impayés, quittances à émettre, crédits et capital restant dû, cash-flow, révision des loyers (IRL), rendement des projets d'achat, dépenses par catégorie et par bien, documents rangés (« Quels loyers restent impayés ? », « Combien ai-je dépensé en 2026 pour le studio ? ») ;
  - **prépare un projet d'achat** à partir d'un lien d'annonce (lu comme dans « Ajouter depuis une annonce ») ou d'une description : une fiche s'affiche, **Ajouter à mes projets d'achat** la crée (statut « Repéré »), **Lire l'annonce dans la fiche** ouvre la fiche complète remplie depuis l'annonce ;
  - **prépare une dépense** décrite en quelques mots (« 189 € de serrurier le 2 décembre pour le F3 ») : bien, date, montant, catégorie et paiement restent modifiables avant **Ajouter la dépense** ;
  - **prépare un paiement reçu, une quittance, une relance, une révision de loyer ou un bail** (« J'ai reçu 726 € de Léa ») : une fiche résume l'opération, puis l'écran habituel s'ouvre déjà rempli ;
  - donne le **loyer de marché** d'un logement et le plafond d'encadrement ;
  - ajoute sous sa réponse un **bouton vers l'écran concerné** ;
  - **📎 Joindre une facture** (photo ou PDF, plusieurs à la fois) ouvre la lecture des tickets et factures : la dépense est préparée, rattachée au bien reconnu par l'adresse, et le justificatif rangé dans Documents après **Créer**.

L'assistant ne modifie jamais rien lui-même : chaque ajout attend votre clic. Il donne une information générale, pas un conseil fiscal ou juridique personnalisé. Nombre de demandes par jour selon la formule (Découverte 10, Essentiel 30, Patrimoine 60, Pro 100 ; 40 pour tous pendant la phase de lancement) ; chaque lecture automatique d'annonce ou de justificatif compte pour une demande.

## Se connecter

Utilisez le même e-mail et le même mot de passe qu'avec l'ancienne version : vos simulations ont été reprises en biens de prospection. « Mot de passe oublié » envoie un lien de réinitialisation. Sur téléphone ou ordinateur, le navigateur propose d'**installer** l'application (icône sur l'écran d'accueil).

L'indicateur en haut à droite montre l'état : *Synchronisé*, *Enregistrement…*, *Hors connexion* ou *Erreur*. Cliquez dessus pour resynchroniser. Hors connexion, vous consultez la dernière version chargée mais ne pouvez rien modifier.

## Le menu

Cinq entrées, dix pages :

- **Accueil** : la prochaine action conseillée, ce qui vient ensuite (trois lignes, « Tout voir » pour le reste) et trois chiffres. « Tous les chiffres et le graphique » déplie le détail ; ce choix est mémorisé sur l'appareil.
- **Mes biens** : Biens détenus, Projets d'achat (la prospection), Sociétés (avec Choisir la structure et Créer une SCI), Documents (avec Signatures).
- **Locataires** : Locataires et baux, Candidatures.
- **Loyers et dépenses** : Loyers et paiements, Dépenses.
- **Impôts** : Déclaration fiscale.

Le menu de votre nom, en haut à droite, ouvre Mon compte, l'abonnement, les Contacts, les Paramètres et le thème.

## Projets d'achat (prospection)

**Quatre informations suffisent** : « Ajouter un bien » demande si vous pensez l'acheter ou s'il est déjà à vous, puis où il se trouve, sa surface, son prix et le loyer possible (ou le lien de l'annonce, qui remplit la fiche). « Est-ce une bonne affaire ? » montre aussitôt ce qui reste chaque mois et le prix à partir duquel le bien s'autofinance. Le titre est proposé (« Appartement 62 m², Orléans »). Un seul écran pour tous les projets : en haut, le résultat et les curseurs ; dessous, les réglages précis (estimation, acquisition, financement, loyers et charges) dans des rubriques repliées qui affichent leurs montants. On n'ouvre que ce qu'on veut corriger.

**Une seule fiche, un seul écran** : la même fiche regroupe tout : le bien (titre, statut, adresse, type, pièces, DPE, lien de l'annonce), l'**estimation du prix** (ventes DVF), le **suivi** (agence, agent — créables sur place —, prochaine action, date de relance, visite, commentaires, points de vigilance) et la simulation (prix, surface, travaux, loyer, financement, charges). Enregistrer crée le bien en prospection et son scénario. Sur la fiche, **Modifier la fiche et la simulation** rouvre ce même écran : il n'existe plus de second formulaire. Un titre ou une ville suffit pour enregistrer, le reste au fil de l'eau.

La prospection et le simulateur ne concernent que la recherche de nouveaux biens : les biens détenus n'y apparaissent pas.

### Estimation du prix (DVF)

« Estimer avec les ventes DVF » calcule une fourchette à partir des ventes publiques « Demandes de valeurs foncières » (DGFiP / Etalab) des trois dernières années publiées dans la commune : ventes d'un seul appartement ou d'une seule maison, les plus proches de l'adresse (rayon élargi de 300 m à 2 km jusqu'à au moins 16 ventes), surfaces de moitié au double de celle du bien, valeurs extrêmes écartées. Fourchette = 1er et 3e quartiles du prix au m² × surface. Il faut le type, la surface et l'adresse (au moins code postal et ville). Les ventes retenues sont consultables ; la fourchette peut aussi être saisie à la main. Le tableau Projets d'achat affiche l'estimation et l'écart entre le prix proposé et l'estimation médiane. Les données publiées s'arrêtent fin 2025 et ne sont pas indexées : c'est un repère, pas une expertise.

Le tableau se recherche, se trie (clic sur un en-tête), se filtre (en cours, refusés, archivés, statut précis, relances dues), se pagine. **Colonnes** choisit les colonnes affichées (mémorisé sur l'appareil). Cochez des lignes pour changer leur statut, les comparer (2 à 4) ou les exporter. Le menu « ⋯ » de chaque ligne : ouvrir, modifier la fiche et la simulation, dupliquer, marquer comme acquis, archiver, supprimer.

La **fiche** regroupe caractéristiques, éléments de vigilance, commentaires, simulations, historique et échanges (appel, e-mail, visite… avec le contact concerné), tâches à échéance.

**Ajouter un bien depuis une annonce** : dans Projets d'achat, « Ajouter depuis une annonce » demande le lien de l'annonce, puis ouvre une nouvelle fiche déjà remplie (titre, type, prix affiché, surface, pièces, adresse, DPE, charges, taxe foncière, honoraires). Le loyer de marché et l'estimation se calculent ensuite comme pour une saisie à la main. Vérifiez chaque valeur : une annonce peut être incomplète ou ancienne. Sur une fiche existante, « Remplir depuis l'annonce » propose les valeurs trouvées, avec la valeur actuelle en regard, et rien n'est remplacé sans être coché.

Immo-Zen lit les données de la page, puis, si des informations clés manquent, une **lecture assistée** (IA) complète ce qui manque : ces valeurs portent la mention « IA ». Chaque lecture compte dans le quota quotidien de l'assistant.

Certains portails (SeLoger, Leboncoin…) refusent la lecture par le serveur. Avec l'**extension Immo-Zen** pour Chrome et Edge (voir docs/EXTENSION.md), coller le lien suffit : l'annonce est ouverte et lue dans votre navigateur, puis l'onglet se referme. Si le portail demande une vérification, l'onglet s'affiche pour que vous la fassiez. Sans l'extension, deux solutions :
- sur ordinateur, le **favori « Envoyer à Immo-Zen »** (à glisser une fois dans la barre de favoris depuis « Ajouter depuis une annonce ») : sur la page d'une annonce, un clic ouvre Immo-Zen avec une nouvelle fiche remplie. La page est lue par votre navigateur, telle que vous la voyez ;
- partout, **« ou coller le texte, ou déposer une capture »** : collez le texte de la page (Ctrl+A puis Ctrl+C) ou déposez jusqu'à 4 captures d'écran de l'annonce (prix, surface, pièces visibles). Immo-Zen les lit et remplit la fiche. Sur téléphone, c'est le chemin le plus simple : capture d'écran de l'annonce, puis « Ajouter depuis une capture d'écran ».
- avec l'application Android, **« Partager » › Immo-Zen** depuis l'annonce (appli d'annonces ou navigateur) ou depuis la galerie (une ou plusieurs captures) : une nouvelle fiche s'ouvre et se remplit seule. Si le site refuse la lecture du lien partagé (SeLoger, par exemple), partagez plutôt une **capture longue** de l'annonce : capture d'écran, puis « Capturer plus » jusqu'en bas de la page. Immo-Zen la découpe et la lit en entier.

## Passer un bien en « Acquis »

Bouton **Marquer comme acquis** (ou statut « Acquis »). Après confirmation, le bien quitte la prospection et apparaît dans **Mes biens**, avec tout son historique. Les hypothèses de son scénario principal sont figées (« photographie à l'acquisition ») : elles ne changeront plus, même si vous retouchez le scénario. Une erreur ? « Revenir en prospection » dans le menu Plus.

## Adresses

Dans la fiche d'un bien (prospection ou Mes biens), commencez à taper l'adresse : des suggestions de la Base Adresse Nationale s'affichent ; en choisir une remplit le code postal et la ville. Un code postal saisi seul propose sa ou ses communes. Sans connexion au service, la saisie manuelle reste possible.

## Biens détenus

En saisie essentielle, l'adresse, la surface, l'usage et le loyer suffisent ; charges, achat, crédit et fiscalité sont repliés. Les biens détenus, acquis depuis la prospection ou ajoutés directement (**Ajouter un bien détenu**) : mode de détention, régime fiscal renseigné, date et coût d'acquisition, occupation, loyer et provision, et **charges annuelles** (taxe foncière, copropriété, assurance du propriétaire, gestion locative, assurance loyers impayés, autres) avec leur total. **Estimation du prix actuel** : une fourchette (calcul DVF ou saisie manuelle) remplace les prix affiché et proposé de la prospection ; le tableau Mes biens peut afficher la plus-value latente (estimation médiane − coût d'acquisition, avant impôts et frais de vente). Section **Crédit** : montant, taux, durée, date de première échéance, assurance (€/mois) ; la mensualité est calculée, ou saisie si vous la connaissez. Le bouton « Reprendre le crédit de la simulation » recopie le crédit du scénario figé à l'acquisition. Le **cash-flow prévisionnel** du bien (fiche, tableau Mes biens, tableau de bord) = loyer charges comprises (celui du bail en cours, sinon le loyer saisi) − charges annuelles / 12 − mensualité de crédit, avant impôts. Sans loyer ni charge saisis, il reprend la simulation principale. Voir plus bas « Mes biens » pour le suivi locatif.

## Simulateur

Accessible seul ou depuis un bien en prospection ; seuls les biens en prospection y sont proposés. **Le simulateur alimente la prospection** : une simulation enregistrée sans bien choisi crée un bien « Repéré » (donnez-lui un titre), avec les prix, la surface, les travaux et le loyer simulés ; pour un bien déjà en prospection, le scénario principal met à jour ces valeurs sur sa fiche. Les résultats se mettent à jour à chaque saisie. Indiquez si le prix inclut les honoraires d'agence pour éviter de les compter deux fois. Enregistrez plusieurs scénarios par bien ; le premier devient le **scénario principal** (modifiable dans l'onglet Simulations de la fiche), utilisé dans les tableaux et la comparaison. Le tableau d'amortissement s'affiche par année ou par mois et s'exporte en Excel. « Méthode de calcul » détaille les formules. Les valeurs par défaut se règlent dans **Paramètres**.

Le **prix affiché, frais d'agence inclus**, permet de calculer la négociation (en euros et en %) par rapport au prix proposé, frais d'agence compris. Le **loyer hors charges** se calcule à partir de la surface et d'un loyer au m² **bas** ou **haut** (sélecteur), ou se saisit librement ; le **loyer charges comprises** y ajoute la provision. En saisissant les charges de copropriété, la part récupérable et la provision sont proposées à 80 % (arrondies à l'euro supérieur) et restent modifiables. L'assurance PNO est proposée à 99 € par an. Le **cash-flow** n'est simulé qu'une fois le loyer connu (loyer au m² et surface, ou loyer saisi) : sans loyer, il s'affiche « — » au lieu d'un montant négatif fait des seules charges.

**Faire varier le prix et le loyer** : trois vues, en tête d'un projet déjà chiffré.
- **Curseurs** : prix d'achat (frais d'agence inclus), loyer possible et apport, avec des raccourcis (prix demandé, −5 à −15 %, prix d'équilibre, loyers de marché). Un loyer réglé ainsi remplace le loyer calculé au m².
- **Tableau** : ce qui reste chaque mois pour plusieurs prix et plusieurs loyers ; une case cliquée s'applique à la simulation.
- **Objectif** : le montant à garder chaque mois donne le prix à ne pas dépasser, et le loyer qu'il faudrait au prix demandé.

Ces réglages modifient la simulation du bien, enregistrée automatiquement ; « Annuler mes essais » reprend les valeurs de l'ouverture de l'écran.

Les résultats sont avant impôts et ne constituent pas un conseil financier.

## Locataires et baux

**Nouveau bail** : choisissez un bien détenu, cochez le ou les locataires (ou créez-les), indiquez les dates, le loyer hors charges, la provision ou le forfait de charges, le jour de paiement et le dépôt de garantie. Une ligne mensuelle est créée pour chaque mois passé (depuis le début du bail, ou depuis la date choisie dans **Paramètres → Gestion locative**), puis une nouvelle ligne le 1er de chaque mois.

**Logement acheté occupé** : gardez la vraie date de début du bail. Si elle est antérieure à l'achat, les lignes et les quittances commencent au premier mois plein après la date d'achat du bien (achat le 12 mars : première ligne en avril ; achat un 1er : ce mois-là). Le formulaire du bail affiche cette date d'achat et permet de la corriger. Le loyer du mois de l'achat a sa propre ligne, au prorata des jours restants, jour de l'achat compris (achat le 12 mars : 20 jours sur 31). Comme il est souvent versé par le vendeur chez le notaire, cette ligne est « À encaisser » : elle n'est ni un impayé du locataire, ni relancée, ni reportée, et ne donne pas de quittance. Enregistrez-y la somme reçue, ou annulez-la si vous n'en suivez pas.

Colocation : **bail solidaire** (plusieurs locataires sur un même bail, une seule ligne par mois, les virements des colocataires s'additionnent) ou **baux distincts** (un bail par colocataire, une ligne par mois et par bail) ; un logement peut porter plusieurs baux en même temps. Au départ d'un colocataire, indiquez sa date de départ dans l'onglet Locataires. Au départ du locataire, renseignez la fin du bail : les échéances suivantes non réglées sont annulées. Un nouveau bail peut ensuite être créé pour le même bien ; l'historique des anciens baux reste consultable.

La fiche du bail regroupe ses lignes mensuelles (paiements, quittances et reçus), relances, dépôt de garantie, locataires et documents. Pour un bail terminé, le **solde de sortie** rapproche le reste dû du dépôt de garantie détenu.

### Contrat de bail

Sur la fiche du bail, **Contrat de bail** rédige le contrat à signer, avec un aperçu en direct :
- **location vide** ou **meublée** (résidence principale du locataire) : structure et mentions des contrats types officiels (décret n° 2015-587 du 29 mai 2015, annexes 1 et 2), mis à jour : décence énergétique, dépenses annuelles d'énergie, clause résolutoire après six semaines, solidarité en colocation, mobilier minimal (décret n° 2015-981), liste des annexes à joindre ;
- **bail civil** pour une résidence secondaire ou un logement loué à une société (occupant désigné), et **location d'un parking** seul : rédigés d'après les articles 1714 et suivants du Code civil, faute de modèle officiel.

En **saisie essentielle**, l'écran ne montre que l'indispensable ; le reste est replié avec un résumé. Pour un bien déjà loué, le bailleur, le logement et le dernier loyer sont repris du contrat précédent : vérifiez que rien n'a changé.

Loyer, charges, dépôt, dates et révision IRL viennent du bail ; nom et adresse du bailleur, adresse du logement, surface, période de construction, durée, encadrement des loyers, travaux, honoraires et conditions particulières se complètent à l'écran. Les points bloquants empêchent l'édition : dépôt de garantie au-delà d'un mois (vide) ou deux mois (meublé), durée inférieure au minimum légal, forfait de charges en location vide hors colocation, logement classé G, loyer au-dessus du loyer de référence majoré sans complément justifié. **Télécharger le PDF** ou **Enregistrer dans les documents** du bail (et le partager avec le locataire). Le contrat doit être relu par les parties ; il ne remplace pas un conseil juridique.

### Espace locataire

Chaque locataire peut consulter en ligne, en lecture seule, son logement, ses quittances et reçus (PDF) et les documents que vous partagez.
1. Renseignez son adresse e-mail (fiche locataire).
2. **Inviter à l'espace locataire** (liste des locataires, menu « ⋯ », ou onglet Locataires du bail) : un e-mail lui envoie un lien valable 30 jours, utilisable uniquement avec son adresse e-mail. Le lien et le code s'affichent aussi pour lui être transmis autrement.
3. Il crée son compte (ou se connecte) avec cette adresse : son espace s'ouvre.

Partage d'un document : case « Visible dans l'espace locataire » à l'ajout, ou menu « ⋯ » → Partager avec le locataire (document rattaché à son bail). **Aperçu de l'espace locataire** montre exactement ce qu'il voit. **Révoquer l'accès** le ferme immédiatement ; une nouvelle invitation le rouvre. Le locataire ne voit ni vos autres biens, ni vos dépenses, ni les documents non partagés.

## Loyers et paiements

**Un seul tableau, une ligne par bail et par mois.** Colonnes : période, **dû** (total, avec le détail en dessous : loyer + charges + autres sommes + reste dû reporté), **réglé** (avec le détail des paiements en dessous : date, montant, moyen), **reste / écart** (réglé − dû), statut (et « Confirmer la réception » en mode confirmation) et **quittance / suite** (document émis, ou bouton de la prochaine action : Paiement reçu, Émettre la quittance, Qualifier l'écart). La date d'un paiement s'affiche en jour/mois (date complète en infobulle) ; ⇄ signale un paiement rattaché à un autre mois que celui de sa date. Les colonnes détaillées (loyer dû HC, charges dues, autre somme due, date de règlement, reçu) restent disponibles avec le bouton **Colonnes**. Avec « Tous les baux », les lignes sont rangées sous **un bandeau par bail** (bien, locataires, reste dû), repliable d'un clic.

**Indicateurs** : **Loyers impayés** (mois échus non réglés, et réceptions à confirmer), **Quittances à émettre**, **Total dû** et **Reste dû** de la sélection.

**À traiter** est rangé en trois blocs : **Loyers impayés** (avec le reste dû total), **À vérifier** (réceptions à confirmer, excédents à qualifier, paiements hors période ; « Marquer comme reçu » en une fois) et **Quittances à émettre** (« Émettre les N quittances » en une fois ; « Ne plus proposer avant… » écarte les mois réglés plus anciens, réglage repris dans Paramètres → Gestion locative → « Quittances proposées à partir de » ; une quittance reste possible depuis le menu « ⋯ » de la ligne).

- **Colonne « Réglé »** : date et montant de chaque paiement ; le libellé du virement et le commentaire s'affichent au survol de ⓘ (ou du montant).
- **Menu « Afficher »** : six vues ; chaque ligne garde son statut précis (Réglé, Partiel, Partiel reporté, Impayé, À venir, Annulé, Hors période).
  - **À traiter** (par défaut) : mois échus impayés ou partiels, réceptions à confirmer, excédents à qualifier, quittances à émettre, paiements hors période.
  - **Reste dû** : impayés, partiels et partiels reportés.
  - **Réglés** ; **À venir**.
  - **Anomalies** : excédents à qualifier, doublons possibles, paiements datés d'un mois sans loyer (hors période).
  - **Tous** : toutes les lignes ; les loyers annulés seulement avec la case **Inclure les annulés** (cochée d'office dans la fiche d'un bail).
- **Rattachement au mois** : un paiement règle le mois de sa date (un virement du 3 novembre va en novembre). Pour un loyer payé en retard ou en avance, choisissez un autre **mois concerné** à la saisie ou dans l'aperçu de l'import. Plusieurs paiements du même mois s'additionnent.
- **Reste dû** : un mois échu partiellement réglé reporte son reste dû dans « Autre somme due » du mois suivant (« Reste dû MM/AAAA ») ; la ligne d'origine passe en « Partiel reporté » et la dette n'est comptée qu'une fois. Si le mois suivant est aussi partiel, le cumul passe au mois d'après. Au dernier mois du bail, le reste dû reste sur sa ligne et entre dans le solde de sortie. Un paiement règle d'abord le reste dû reporté (la dette la plus ancienne), puis le loyer, puis les autres sommes.
- **Excédent** (réglé supérieur au dû) : précisez s'il s'agit d'une **autre somme due** (ajoutée au mois avec un libellé), d'un **loyer supérieur** (loyer du mois porté au montant reçu ; case à cocher pour l'appliquer au bail pour les mois suivants) ou d'un **trop-perçu** (laissé sur la ligne, ou **reporté en avance** sur le mois suivant). Le choix peut être fait à la saisie, à l'import, ou plus tard avec **Qualifier l'écart** (vue « Anomalies »).
- **Reçu** : selon le réglage général (Paramètres → Gestion locative), la colonne se coche automatiquement d'après le relevé ou la saisie, ou après votre confirmation (**Confirmer**, ou **Marquer comme reçu** pour plusieurs lignes).
- **Paiement reçu** (mois échu) : la date du jour est proposée par défaut et le paiement est marqué « date par défaut » tant que vous ne la corrigez pas. Sans confirmation, le mois reste impayé, même si vous ne répondez pas à l'e-mail de rappel.
- Le **solde** d'un bail est toujours calculé à partir des sommes dues et des paiements : il ne se saisit pas. Le dépôt de garantie n'y entre pas.
- Chaque ligne se gère depuis son menu d'actions (⋯) dans Loyers et paiements, ou ses boutons dans la fiche du bail :
  - **Modifier** : date, loyer, charges. « Aligner sur le montant payé » ramène la ligne à ce qui a été réellement payé. Une quittance existante est annulée puis réémise sur le nouveau montant.
  - **Annuler le paiement** : les paiements du mois sont supprimés et le mois redevient dû ; les documents concernés sont annulés.
  - **Annuler la ligne** (avec un motif) puis **Réactiver** : une ligne annulée reste visible avec la vue « Tous » et la case **Inclure les annulés**.
- **Modifier en grille** (un seul bouton, choix **Par mois** ou **Par paiement** dans la barre de la grille) : par mois, toutes les colonnes du tableau, en saisie rapide ; par paiement, montant, date, moyen, référence et commentaire de chaque paiement. Modifiables : échéance, loyer, charges, autre somme due (une par mois, 0 la retire) et son libellé, réglé (un seul paiement dans le mois ; un montant saisi sur un mois sans paiement crée le paiement), date de règlement (celle du dernier paiement du mois), **statut** (« Réglé » ajoute un paiement du montant manquant à la date de règlement saisie, « Impayé » supprime les paiements du mois et annule leurs documents, « Annulé » annule la ligne), reçu en mode confirmation. Total dû, reports, écart et statut se **recalculent pendant la saisie** (en italique), avant même l'enregistrement. **Enregistrement automatique** : chaque ligne est enregistrée quand vous la quittez (1,5 s après la dernière frappe) ; l'état s'affiche en fin de ligne (« Enregistrement… », « Enregistrée », ou le motif d'une erreur). Plusieurs lignes sont toujours enregistrées du mois le plus ancien au plus récent, et les reports sont recalculés après chaque mois : passer deux mois consécutifs en « Réglé » ne règle jamais deux fois le même reste dû. En cas d'erreur, les lignes déjà enregistrées le restent et votre saisie des autres lignes est conservée ; la saisie non enregistrée est aussi gardée sur l'appareil et proposée à la réouverture de la grille. Une ligne quittancée reste modifiable mais attend le bouton **Enregistrer** : sa quittance (ou son reçu) est annulée, puis réémise avec un nouveau numéro si le mois est toujours intégralement réglé ; l'ancienne reste consultable comme document annulé. La grille des paiements fonctionne de la même façon.
- **Passage au tableau unique** : à la première ouverture, une reprise range chaque paiement existant dans son mois (ou le mois de l'échéance sur laquelle il avait été confirmé) et reporte les restes dus ; une sauvegarde est téléchargée avant. Les quittances déjà émises restent attachées à leur mois.

### Importer un relevé

**Loyers et paiements → Importer un relevé (Excel, CSV)** : fichier .xlsx ou .csv, ou lignes collées, avec les colonnes *Date · Montant · Locataire · Appartement · Moyen · Référence · Commentaire* (Date et Montant obligatoires, modèle téléchargeable). Le bail est retrouvé d'après le locataire ou le logement (sinon à choisir), le mois d'après la date (modifiable ligne par ligne). L'import remplit la colonne « Réglé » de la ligne du mois ; l'aperçu par mois montre le dû, le réglé avant et après, l'écart, la nature de l'excédent à choisir et la quittance proposée pour un mois intégralement réglé (ou un reçu partiel). Un fichier réimporté ne crée pas de doublon.

### Révision annuelle du loyer (IRL)

Dans le bail, cochez « révision annuelle » et choisissez l'IRL de référence (trimestre figurant au bail ; le dernier publié à la signature est proposé). Chaque année à la date anniversaire, la fiche du bail propose **Réviser le loyer** (et le tableau de bord le signale) : nouveau loyer = loyer × IRL du trimestre de l'année / IRL du même trimestre un an plus tôt (valeurs INSEE intégrées jusqu'au 3e trimestre 2026, saisissables ensuite). Une seule révision par année de bail ; demande tardive sans effet rétroactif (une année non réclamée est perdue) ; révision refusée pour un logement classé F ou G au DPE. Les échéances encore impayées à partir de la date d'effet sont mises à jour ; l'historique des révisions est conservé.

## Quittances et reçus

**Émettre la quittance** n'est proposé que pour un mois intégralement réglé (loyer, charges, autres sommes et reste dû reporté) ; une seule quittance par mois. Les autres sommes du mois y figurent sur des lignes distinctes, dont « Reste dû MM/AAAA réglé » pour un reste dû reporté : la quittance du mois d'origine n'est pas réémise. Pour un paiement partiel, un **reçu** indique la somme reçue et le reste dû. Chaque document s'ouvre en aperçu, se télécharge en PDF et peut être envoyé au locataire par e-mail (adresse renseignée dans sa fiche). **Rappel de charges** : dans le bail, « Ajouter une somme due » → *Rappel de charges d'une année précédente* (année, montant). Il s'ajoute à « Autre somme due » du mois où il est exigé et figure sur la quittance de ce mois, sur une ligne distincte ; il ne peut pas être quittancé une seconde fois. Une quittance émise par erreur s'annule avec un motif ; ses paiements redeviennent alors modifiables.

Envoi automatique (option du bail) : la quittance part seule quand un paiement que vous avez saisi ou confirmé règle exactement la période. Elle ne part jamais sur la seule base d'une date.


**Modifier, rééditer, supprimer.** Une quittance émise n'est jamais modifiée en place, pour garder une numérotation continue : **Modifier** (bailleur, locataires, adresse du logement, date d'émission) et **Rééditer** (informations actuelles du bail et des paiements) émettent un nouveau document numéroté à la suite et annulent l'ancien, qui reste visible avec « Afficher les documents annulés ou remplacés ». **Supprimer** annule le document avec un motif. Les quittances portent le logo Immo-Zen ; la date d'envoi au locataire s'affiche dans la liste. La colonne « Quittance » de chaque ligne mensuelle donne accès aux documents du mois ; l’export Excel de Loyers et paiements les liste tous.

**Paiements.** Un paiement se modifie (montant, date, mois concerné, moyen, référence, commentaire) ou se supprime depuis la ligne de son mois. S'il figure sur une quittance, celle-ci est annulée puis rééditée automatiquement (si la période reste intégralement réglée).
## Relances

« Préparer une relance » rédige un rappel amiable à partir de votre modèle (Paramètres), avec le montant dû et les périodes. Relisez, modifiez, puis envoyez par e-mail ou marquez « envoyée par vos soins » (courrier). Si l'option est activée sur le bail, une relance est préparée automatiquement après le délai choisi et vous êtes prévenu : elle n'est jamais envoyée sans votre validation, et elle est annulée si la dette est réglée entre-temps. Aucune pénalité n'est ajoutée.

## Dépenses

Par bien : date, fournisseur, montant, catégorie, **nature** (charge, immobilisation, remboursement de capital, trésorerie), part récupérable sur le locataire, statut (payée ou à payer) et justificatif. Les totaux par nature et l'export Excel facilitent la préparation de la déclaration ; ils ne constituent pas une attestation fiscale.

### Dépense oubliée d'une année déjà déclarée

Une dépense compte dans l'année où elle est **payée**. Si cette année est déjà déclarée (liasse reprise, montants déposés saisis, ou après le 15 juin de l'année suivante) et que le bien est au régime réel, Immo-Zen demande si la dépense y figurait :

- **Oui, déjà dans la déclaration** : elle est comptée dans son année.
- **Non, oubliée** : elle est mise de côté et ne change ni la déclaration de l'année ni les suivantes. **Déclaration fiscale → À régulariser** montre son effet (résultat, déficit, stock d'amortissements reportables), la date limite habituelle, et prépare le dossier, la lettre et la liasse corrigée. Après l'envoi à l'administration, **Rectification déposée** fait entrer la dépense dans son année et met à jour le stock des années suivantes.

Pour une dépense déjà enregistrée ou importée d'un relevé : menu « ⋯ » de la ligne → **Oubliée de la déclaration**, ou cochez plusieurs lignes.

### Scanner un ticket ou une facture

**Dépenses → Scanner un ticket ou une facture** (ou la barre du haut, **Ticket ou facture à scanner**) : sur téléphone, **Prendre une photo** ouvre l'appareil photo (recommencez pour plusieurs tickets) ; **Choisir des fichiers** accepte plusieurs photos et PDF à la fois (jusqu'à 30, ou glissés dans la fenêtre sur ordinateur). Chaque document devient une ligne de dépense : montant TTC, date, fournisseur, objet, catégorie, payée ou à payer, et le bien quand son adresse figure sur le document. Les PDF contenant du texte sont lus sur place ; les photos et les PDF scannés sont lus automatiquement par le serveur (le fichier n'y est pas conservé ; chaque lecture compte dans le quota quotidien de l'assistant). Vérifiez ou complétez chaque ligne, puis **Créer N dépenses**. Une ligne qui ressemble à une dépense déjà enregistrée (« doublon possible ») ou à un autre document du même lot (même fichier ou même dépense, « en double dans le lot ») est décochée d’office : recochez-la s’il s’agit bien d’une autre dépense. Chaque justificatif est rangé dans Documents (catégorie Facture) et joint à sa dépense. Les photos sont réduites (2 000 px) avant envoi et rangement.

Dans **Ajouter une dépense**, le justificatif est demandé en premier, puis le montant, la date, le bien et la catégorie ; le reste est dans « Plus de détails ». Choisir un justificatif préremplit de la même façon la date, le montant, le fournisseur et la catégorie (les champs déjà saisis sont gardés).

### Importer un relevé

**Filtres de Dépenses** : bien, année, **catégorie** et paiement (payées, à payer, doublons possibles).

**Répartition par catégorie** : un camembert montre le poids de chaque catégorie dans les dépenses affichées (selon le bien, l'année et le paiement choisis), avec montant et pourcentage dans la légende. Les sept catégories les plus lourdes ont leur propre part et toujours la même couleur ; les autres sont regroupées dans « Autres ». Un clic sur une part ou sur sa ligne de légende filtre la liste ; un second clic (ou **Retirer le filtre**) l'enlève.

**Dépenses → Importer (Excel, CSV)** : choisissez un fichier .xlsx ou .csv, ou collez les lignes copiées depuis Excel, avec les colonnes *Date · Libellé · Compte du mouvement · Montant (EUROS) · Catégorie · Commentaires · Appartement* (seules Date et Montant sont obligatoires ; un modèle Excel est proposé). Montants négatifs = dépenses, positifs = recettes (catégorie Loyer). L'aperçu reconnaît les catégories (Crédit, Assurance crédit, Charges de copropriété (dont travaux), Assurance, Taxe foncière, Entretien amortissable ou non, Loyer, Frais bancaires / financiers, Meuble, Frais de crédit) et le logement d'après l'adresse ou le titre du bien ; ce qui n'est pas reconnu se choisit ligne par ligne, ou une fois par adresse. Un relevé réimporté ne crée pas de doublon.

**Loyers.** Les loyers se saisissent dans **Loyers et paiements** : la catégorie « Loyer » n'est plus proposée dans Dépenses. À l'import d'un relevé, une ligne « Loyer » est rapprochée du bail : déjà saisie (même montant à quelques jours près, ou même total sur le mois), elle est marquée « Déjà saisi dans Loyers » et n'est pas importée ; manquante, elle est enregistrée comme paiement du bail ; un autre montant le même mois est signalé à vérifier ; sans bail à sa date, elle n'est pas importée (créez d'abord le bail). Les anciennes recettes « Loyer » restent affichées et comptées si aucun paiement ne les couvre. Une recette déjà présente dans Dépenses et aussi saisie sur le bail apparaît grisée « déjà dans les loyers » et n'est pas additionnée ; **Voir et nettoyer ces doublons** propose de les supprimer (montants identiques cochés par défaut, suppression après confirmation).

## Déclaration fiscale

Choisissez l'année des revenus : l'onglet indique, selon le régime de chaque bien (à choisir dans le tableau ou la fiche du bien), les cases à remplir — 4BE (micro-foncier), formulaire 2044 ligne par ligne puis 4BA / 4BB / 4BC et 4BD (réel), 5NI, 5NG ou 5NH selon la nature du meublé (micro-BIC ; 5ND pour les revenus 2024), liasse 2031 et compte de résultat 2033-B puis 5NA / 5NY avec amortissements (LMNP au réel). La section **Où déclarer sur impots.gouv.fr** donne, pour chaque régime, le parcours pas à pas : espace particulier (déclaration de revenus en ligne, rubriques à cocher, cases) ou espace professionnel (liasse des meublés au réel, 2072 d'une SCI à l'IR, 2065 d'une société à l'IS), avec les dates limites. **Dossier PDF** regroupe parcours et montants. Quelques montants se saisissent (régularisation des provisions de l'année précédente, recettes diverses, paramètres d'amortissement). Export Excel.

Au réel, un **récapitulatif du résultat** par bien (recettes, charges, intérêts d'emprunt, amortissement, résultat, total global et résultat avant imputation des déficits antérieurs) reprend la forme de la liasse ; la colonne Amortissement n'apparaît que s'il y a des dotations (jamais en location nue). En LMNP au réel s'ajoutent le **suivi des amortissements excédentaires reportables par bien** (stock au 1er janvier, utilisé, reporté, stock au 31 décembre) et le **détail des immobilisations** (valeur brute, dotation, amortissement annuel, reste à amortir, cumul). L'amortissement est limité au résultat de l'ensemble des meublés avant amortissements ; l'excédent est réparti entre les biens au prorata de leurs dotations. Les stocks sont calculés depuis l'année d'acquisition à partir des loyers, des dépenses et des amortissements saisis ; si vos liasses précédentes ont été établies ailleurs avec d'autres hypothèses, saisissez le stock de fin d'année de la dernière liasse dans **Reprendre le stock au 1er janvier**. Pour amortir comme une liasse (terrain, construction, frais de notaire et d'agence, mobilier compris dans la vente, chacun sur sa durée), renseignez la **Décomposition du coût d'acquisition** dans la fiche du bien (Mes biens › Modifier). Le bouton **Liasse PDF** de la section LMNP produit un dossier de travail sur le modèle des liasses des services en ligne : synthèse, cases à reporter sur la 2042-C-PRO, résultat de l'activité, ces tableaux, puis les imprimés officiels (2031-SD et 2033-A à 2033-G) remplis case par case, comme les services en ligne (identité reprise de l'écran Télétransmission si elle est renseignée). Ce n'est pas l'imprimé officiel : la liasse se dépose en ligne. Détail des règles : [DECLARATION-FISCALE](DECLARATION-FISCALE.md). C'est une aide au remplissage, pas un conseil fiscal.

Ajout et suppression rapides : la ligne au-dessus du tableau ajoute une dépense en une fois (date, bien, catégorie, libellé, montant) ; chaque ligne a un bouton Supprimer, et la sélection multiple permet de supprimer plusieurs lignes ; « Dupliquer » recopie une ligne.

## Documents

PDF, images, Word, Excel ou texte, 20 Mo maximum, rattachés à un bien, un bail ou une dépense. Ils sont privés : chaque ouverture passe par un lien valable 60 secondes. Un document rattaché à un bail peut être partagé avec le locataire (colonne « Espace locataire »). Supprimer un document supprime aussi le fichier.

## Biens détenus

Pour chaque bien détenu : locataire actif, « Loué » dès qu'un bail est en cours, loyers encaissés et dépenses payées depuis le 1er janvier, solde locatif et cash-flow réel (encaissements − dépenses payées, avant impôts, hors dépôt de garantie).

## Mon abonnement

**Offre Découverte** : gratuite et sans limite de durée, sans carte bancaire (1 bien détenu, 5 projets d'achat, 100 Mo de documents). **Essentiel** : 6,90 €/mois ou 69 €/an, jusqu'à 5 biens. **Patrimoine** : 12,90 €/mois ou 129 €/an, biens illimités et cash-flow consolidé. **Pro** : 24,90 €/mois ou 249 €/an, déclaration fiscale et une société incluses. Option société : 4,90 €/mois par structure supplémentaire. Pack fiscal : 49 € pour 12 mois. Offre fondateurs : −30 % à vie sur l'abonnement annuel pour les 300 premiers abonnés.

## Donner votre avis

Après votre première quittance ou votre première simulation chiffrée, le tableau de bord vous propose de partager votre expérience sur Trustpilot. « Donner mon avis » ouvre Trustpilot dans un nouvel onglet ; « Plus tard » repose la question 30 jours après ; « Ne plus demander » la retire définitivement. La demande est la même pour tous et votre réponse suit votre compte sur tous vos appareils.

## Contacts

Menu de votre nom, en haut à droite. Agences, agents, artisans, notaires, banques… avec coordonnées, organisme, secteur, notes, date de relance, biens liés et échanges.

## Sauvegarde, export, import

- Chaque tableau s'exporte en Excel (.xlsx), CSV (séparateur « ; », pour Excel en français) ou JSON.
- **Paramètres → Télécharger une sauvegarde** : tout votre compte en un fichier JSON. **Importer une sauvegarde** affiche un aperçu, ignore les doublons et télécharge d'abord une sauvegarde de l'état actuel.
- **Données de l'ancienne version** : si des simulations de l'ancienne application n'avaient jamais été synchronisées depuis ce navigateur, elles sont proposées ici pour reprise.

## Déconnexion

Elle efface la copie locale des données sur l'appareil. Déconnectez-vous sur un appareil partagé.

## Guide administrateur

L'administration (utilisateurs, abonnements, tarifs, incidents, e-mails) arrive au lot 3. D'ici là, l'administration se fait dans la console Supabase : voir [DEPLOIEMENT](DEPLOIEMENT.md).
