/**
 * Base de connaissances de l'assistant Immo-Zen : fonctionnement de l'application, par rubrique.
 * Partagée entre l'application (réponses instantanées, sans service externe) et la fonction
 * serveur « assistant » (contexte fourni au modèle de langage, si une clé d'API est configurée).
 * À tenir à jour à chaque évolution fonctionnelle.
 */

export interface HelpTopic {
  id: string;
  title: string;
  /** Rubriques (clé de menu) où le sujet est mis en avant. */
  pages: string[];
  keywords: string[];
  body: string;
  actions?: { label: string; path: string }[];
  /** Questions proposées à l'ouverture de l'assistant sur ces rubriques. */
  questions?: string[];
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'demarrer', title: 'Bien démarrer avec Immo-Zen', pages: ['dashboard'],
    keywords: ['commencer', 'demarrer', 'debut', 'premier', 'premiers pas', 'presentation', 'fonctionnement', 'utiliser', 'comment marche'],
    body: `Immo-Zen suit un bien de la recherche à la gestion :
1. **Projets d'achat** (menu Mes biens) : « Ajouter un bien » demande quatre informations (où, surface, prix, loyer possible) et affiche aussitôt ce qui reste chaque mois ; crédit, travaux et charges s'affinent ensuite sur la même fiche. Il n'y a plus de menu Simulateur : chaque bien a sa simulation.
2. **Acquisition** : offre d'achat et dossier banque en PDF depuis la simulation, comparaison des structures (nom propre, LMNP, SCI), puis « Marquer comme acquis » fait passer le bien dans **Biens détenus**, avec son historique.
3. **Gestion** : recevez les candidatures par un lien, créez le bail (Locataires et baux) et faites-le signer en ligne, suivez les loyers, émettez les quittances, saisissez ou importez les dépenses.
4. **Déclaration fiscale** : les montants à reporter sont calculés chaque année selon le régime de chaque bien.
Le site public (page d'accueil de l'adresse) présente Immo-Zen ; le bouton « Espace client » ouvre l'application.
La page d'**Accueil** met en avant la **prochaine action conseillée**, puis ce qui vient ensuite : loyers en retard, visites, quittances, relances, tâches, révisions de loyer.`,
    actions: [{ label: 'Ajouter un bien', path: '/bien/nouveau' }, { label: 'Biens détenus', path: '/biens' }],
    questions: ['Par où commencer ?', 'Comment ajouter un bien en prospection ?', 'Que montre le cash-flow de la page d’accueil ?'],
  },
  {
    id: 'assistant', title: 'L’assistant : questions et démarches préparées', pages: ['dashboard'],
    keywords: ['assistant', 'aide', 'intelligence artificielle', 'ia', 'que peut faire l assistant', 'poser une question'],
    body: `**Assistant**, en haut de chaque écran, montre d'abord ce qui est à faire sur l'écran ouvert, puis propose quelques demandes.
- **Il répond sur votre compte** : loyers, impayés, quittances à émettre, crédits et capital restant dû, cash-flow, révision des loyers, dépenses par bien, rendement de vos projets d'achat, loyer de marché et plafond d'encadrement.
- **Il prépare** : un paiement reçu, une quittance, une relance, une révision de loyer, un bail, une dépense, un projet d'achat. Vous vérifiez, puis vous validez : rien n'est enregistré, envoyé ou signé sans votre clic.
- **Il ouvre le bon écran** : un bouton sous la réponse y mène.
Le nombre de questions par jour dépend de la formule. Ses réponses sur les impôts et le droit sont des informations générales, pas un conseil.`,
    questions: ['Que peut faire l’assistant ?'],
  },
  {
    id: 'tableau-de-bord', title: 'Accueil (tableau de bord)', pages: ['dashboard'],
    keywords: ['tableau', 'bord', 'accueil', 'cash', 'flow', 'cashflow', 'previsionnel', 'a faire', 'relances', 'indicateurs'],
    body: `La page d'Accueil montre d'abord la **prochaine action conseillée** (par exemple un loyer en retard, avec « Je l'ai reçu » et « Préparer une relance »), puis la liste **Ensuite** (visites, quittances prêtes, relances, tâches, révisions de loyer) et trois chiffres au plus. **Tous les chiffres et le graphique** déplie le reste : loyers et dépenses par mois, impayés, étapes des projets d'achat ; ce choix est mémorisé sur l'appareil.
Le chiffre « Reste chaque mois » est le **cash-flow prévisionnel** mensuel : loyers charges comprises (bail en cours, sinon loyer saisi) − charges annuelles / 12 − mensualité de crédit, avant impôts. Un bien sans loyer, charges ni crédit renseignés reprend sa simulation.`,
  },
  {
    id: 'prospection', title: 'Projets d’achat (prospection) : fiche et simulation en une seule saisie', pages: ['prospection', 'simulateur'],
    keywords: ['prospection', 'ajouter', 'bien', 'annonce', 'lien', 'seloger', 'leboncoin', 'favori', 'capture', 'extension', 'telephone', 'partager', 'android', 'repere', 'statut', 'visite', 'offre', 'simulation', 'saisie', 'double', 'fiche', 'agence', 'agent', 'relance'],
    body: `**Mes biens → Projets d'achat** : « Ajouter un bien » demande d'abord si vous pensez l'acheter ou s'il est déjà à vous, puis **quatre informations** : où, surface, prix demandé, loyer possible (ou le lien de l'annonce, qui remplit la fiche). Le résultat « Est-ce une bonne affaire ? » s'affiche aussitôt, avec le prix à partir duquel le bien ne coûte plus rien chaque mois. Le titre est proposé tout seul. Les autres rubriques sont repliées et s'ouvrent au besoin ; **Saisie complète**, en haut de la fiche, les affiche toutes : titre, statut, adresse avec saisie automatique, type, prix affiché (frais d'agence inclus), surface, pièces, DPE, lien de l'annonce (avec « Remplir depuis l'annonce »), puis l'estimation DVF, la **simulation** et le **suivi des actions** (agence, agent, prochaine action, date de relance, visite, commentaires, points de vigilance). **Enregistrer** crée le projet d'achat avec sa simulation.
**Une seule simulation par bien** : sur la fiche, « Modifier la fiche et la simulation » rouvre ce même écran, et chaque enregistrement met à jour la simulation et le tableau Projets d'achat. Il n'y a plus de menu Simulateur.
**Scénarios d'offre** : sur la fiche d'un projet d'achat, onglet Simulation, « Ajouter un scénario » compare jusqu'à 4 offres côte à côte. Un scénario ne change que le prix proposé (frais d'agence inclus), les travaux, l'apport et la durée du crédit (avec son taux) ; le loyer, les charges et les frais viennent de la simulation. « Retenir » applique le scénario à la simulation et au prix proposé de la fiche ; l'offre d'achat (PDF) part du scénario retenu. La colonne « Scénarios d'offre » du tableau Projets d'achat les résume.
Projets d'achat ne liste que les biens recherchés : ceux que vous possédez sont dans **Biens détenus**.
**Depuis une annonce** : « Ajouter depuis une annonce » (Projets d'achat) lit le lien et ouvre une fiche déjà remplie (prix, surface, pièces, adresse, DPE, charges, taxe foncière) ; à vérifier. SeLoger, Leboncoin et quelques portails refusent la lecture automatique : sur ordinateur, l'extension Immo-Zen pour Chrome/Edge ou le favori « Envoyer à Immo-Zen » (proposés dans la même fenêtre) ; partout, et surtout sur téléphone, déposez une capture d'écran de l'annonce ou collez son texte : Immo-Zen remplit la fiche. Avec l'application Android : « Partager » › Immo-Zen depuis l'annonce ou depuis la galerie (captures) ouvre une fiche remplie. Si le lien est refusé (SeLoger), partager une capture longue de l'annonce (capture d'écran puis « Capturer plus »).
Le tableau Projets d'achat permet recherche, tri, filtres par statut, colonnes personnalisables, comparaison de 2 à 4 biens, exports Excel/CSV/JSON. 15 statuts suivent le parcours, de « Repéré » à « Sous compromis ».`,
    actions: [{ label: 'Ajouter un bien', path: '/bien/nouveau' }, { label: 'Projets d’achat', path: '/prospection' }],
    questions: ['Comment ajouter un bien en prospection ?', 'Comment ajouter un bien depuis une annonce SeLoger ou Leboncoin ?', 'Comment comparer plusieurs biens ?', 'Où saisir l’agence et la date de relance ?'],
  },
  {
    id: 'estimation', title: 'Estimation du prix par les ventes DVF', pages: ['prospection', 'simulateur', 'biens'],
    keywords: ['estimation', 'estimer', 'dvf', 'valeur', 'valorisation', 'prix actuel', 'fourchette', 'marche', 'ventes', 'comparables', 'plus-value', 'm2'],
    body: `« Estimer avec les ventes DVF » calcule une **fourchette de prix** à partir des ventes publiques (Demandes de valeurs foncières, DGFiP / Etalab) des quatre dernières années publiées dans la commune : ventes d'un seul appartement ou d'une seule maison, les plus proches de l'adresse (rayon élargi de 300 m à 2 km jusqu'à obtenir assez de ventes), surfaces comparables, valeurs extrêmes écartées. Fourchette = 1er et 3e quartiles du prix au m² × surface ; la médiane sert de repère.
Il faut le type (appartement ou maison), la surface et une adresse (au moins code postal et ville). Les ventes comparables sont consultables. Les fourchettes basse et haute peuvent aussi être saisies à la main.
En prospection, l'écart entre le prix proposé et l'estimation s'affiche ; dans Mes biens, l'estimation remplace prix affiché et prix proposé, et la **plus-value latente** = estimation médiane − coût d'acquisition. Données publiées jusqu'à fin 2025, non indexées : un repère, pas une expertise.`,
    questions: ['Comment est calculée l’estimation DVF ?', 'Pourquoi l’estimation est-elle indisponible ?'],
  },
  {
    id: 'simulateur', title: 'Simulation d’un bien : calculs, rendement et cash-flow', pages: ['prospection', 'simulateur'],
    keywords: ['simulateur', 'calcul', 'calcule', 'cash flow', 'cash', 'flow', 'cashflow', 'rendement', 'rentabilite', 'rentable', 'negociation', 'fai', 'notaire', 'frais', 'agence', 'credit', 'emprunt', 'mensualite', 'apport', 'differe', 'amortissement', 'tableau', 'loyer', 'm2', 'metre', 'bas', 'haut', 'copropriete', 'provision', '80', 'pno', 'scenario', 'simulation', 'hypotheses'],
    body: `- **Négociation** = prix affiché − prix proposé, tous deux frais d'agence inclus, en € et en %.
- **Loyer hors charges** = surface × loyer au m² bas ou haut (sélecteur), ou « Saisie libre ». Loyer charges comprises = loyer + provision.
- **Charges de copropriété** : part récupérable et provision proposées à 80 % (arrondies à l'euro supérieur), modifiables.
- **Coût total** = prix hors honoraires + frais d'agence + notaire (7,5 % par défaut) + travaux + mobilier + garantie + dossier. Indiquez si le prix inclut les honoraires pour ne pas les compter deux fois.
- **Crédit** : taux (3,5 % par défaut), durée (20 ans), assurance (0,3 %), différé partiel ou total ; tableau d'amortissement par année ou par mois, export Excel.
- **Cash-flow avant fiscalité** = loyers − vacance − charges non récupérables − mensualités et assurance.
Une seule simulation par bien, modifiable à tout moment depuis la fiche (« Modifier la fiche et la simulation »). Valeurs par défaut dans Paramètres. « Méthode de calcul » détaille les formules.`,
    questions: ['Comment est calculé le cash-flow ?', 'À quoi sert le loyer au m² bas et haut ?', 'Comment changer les valeurs par défaut ?'],
  },
  {
    id: 'acquisition', title: 'Passer un bien en « Acquis »', pages: ['prospection', 'biens'],
    keywords: ['acquis', 'acheter', 'achat', 'transferer', 'mes biens', 'photographie', 'revenir'],
    body: `Sur la fiche du bien, **Marquer comme acquis** (ou statut « Acquis ») le transfère dans **Biens détenus**, sans doublon et avec tout son historique. Les hypothèses de la simulation sont figées (« photographie à l'acquisition »). En cas d'erreur : menu Plus → « Remettre en projet d'achat ».`,
  },
  {
    id: 'mes-biens', title: 'Biens détenus : loyer, charges, crédit, cash-flow', pages: ['biens'],
    keywords: ['mes biens', 'detenu', 'proprietaire', 'charges', 'annuelles', 'taxe', 'fonciere', 'pno', 'gli', 'assurance loyers impayes', 'gestion', 'credit', 'pret', 'capital', 'restant', 'cash', 'flow', 'regime', 'fiscal', 'occupation', 'loue', 'appartement', 'maison', 'ajouter un bien', 'ajouter mon appartement', 'ajouter ma maison', 'deja proprietaire',
      'cash flow', 'cash flow mensuel', 'rapporte', 'rapporte le moins', 'rapporte le plus', 'rembourser', 'reste a rembourser', 'capital restant du', 'emprunt'],
    body: `Un bien détenu porte : mode de détention, **régime fiscal** (micro-foncier, réel foncier, micro-BIC, LMNP réel, IS), date et coût d'acquisition, loyer et provision, **charges annuelles** (taxe foncière, copropriété, assurance du propriétaire, gestion locative, assurance loyers impayés, autres) et **crédit** (montant, taux, durée, première échéance, assurance ; mensualité calculée ou saisie, capital restant dû). « Reprendre le crédit de la simulation » recopie celui du scénario acquis.
Le tableau Biens détenus affiche locataire actif, « Loué » dès qu'un bail est en cours, encaissements et dépenses de l'année, solde locatif, **cash-flow prévisionnel** (loyer CC − charges / 12 − crédit), cash-flow réel (encaissé − payé) et l'**estimation du prix actuel** (fourchette DVF ou saisie manuelle).`,
    actions: [{ label: 'Ajouter un bien détenu', path: '/bien/nouveau?mode=owned' }],
    questions: ['Comment renseigner mon crédit ?', 'Comment est calculé le cash-flow d’un bien ?', 'Où indiquer le régime fiscal ?'],
  },
  {
    id: 'adresses', title: 'Adresses : saisie automatique', pages: ['prospection', 'simulateur', 'biens'],
    keywords: ['adresse', 'code postal', 'ville', 'commune', 'automatique', 'saisie'],
    body: `Commencez à taper l'adresse : des suggestions de la Base Adresse Nationale s'affichent ; en choisir une remplit le code postal et la ville. Un code postal seul propose sa ou ses communes. Sans le service, la saisie manuelle reste possible.`,
  },
  {
    id: 'baux', title: 'Locataires et baux', pages: ['locataires'],
    keywords: ['bail', 'baux', 'locataire', 'colocation', 'titulaire', 'nouveau', 'creer', 'saisir', 'meuble', 'vide', 'echeances', 'depot', 'garantie', 'fin', 'depart', 'colocataire', 'ajouter un colocataire', 'ajouter un locataire'],
    body: `**Nouveau bail** : bien détenu, locataire(s) (créez-les au besoin), dates, loyer hors charges, provision ou forfait de charges, jour de paiement, dépôt de garantie. Une ligne mensuelle est créée pour chaque mois passé (depuis le début du bail ou la date choisie dans Paramètres), puis le 1er de chaque mois. Logement acheté occupé (bail commencé avant l'achat) : les lignes et les quittances commencent au premier mois plein après la date d'achat du bien, à vérifier dans le formulaire du bail. Le loyer du mois de l'achat a une ligne au prorata « À encaisser », sans quittance ni relance : il est souvent versé par le vendeur.
Colocation : bail solidaire (plusieurs locataires, une ligne par mois) ou baux distincts (une ligne par mois et par bail) ; date de départ d'un colocataire dans l'onglet Locataires. Fin du bail : les mois suivants non réglés sont annulés, le reste dû du dernier mois entre dans le solde de sortie. La fiche du bail regroupe les lignes mensuelles, relances, dépôt de garantie (suivi à part du solde), locataires et documents.`,
    actions: [{ label: 'Nouveau bail', path: '/baux/nouveau' }],
    questions: ['Comment créer un bail ?', 'Comment gérer une colocation ?', 'Comment suivre le dépôt de garantie ?'],
  },
  {
    id: 'contrat-bail', title: 'Générer le contrat de bail', pages: ['locataires'],
    keywords: ['contrat', 'bail', 'generer', 'rediger', 'modele', 'type', 'nu', 'vide', 'meuble', 'civil', 'secondaire', 'societe', 'parking', 'garage', 'pdf', 'decret', 'mobilier'],
    body: `Sur la fiche d'un bail, **Contrat de bail** prépare le contrat à signer, avec un aperçu en direct :
- **location vide** ou **meublée** (résidence principale) : structure et mentions des contrats types officiels (décret n° 2015-587 du 29 mai 2015) — désignation des parties et du logement, durée (3 ans, 6 ans pour une société ; 1 an ou 9 mois étudiant en meublé), loyer, révision IRL, charges, encadrement des loyers, dépenses d'énergie, travaux, dépôt de garantie, solidarité, clause résolutoire, honoraires, mobilier minimal, annexes ;
- **bail civil** (résidence secondaire, logement loué à une société) et **parking** : rédigés d'après le Code civil (pas de modèle officiel).
Loyer, charges, dépôt, dates et IRL viennent du bail ; le reste se complète à l'écran. En **saisie essentielle**, seuls les champs indispensables sont ouverts et le reste est replié ; les informations du bailleur et du logement sont reprises du contrat précédent du même bien, à vérifier. Les points bloquants sont signalés (dépôt trop élevé, durée trop courte, DPE G, loyer au-dessus du loyer de référence majoré…). **Télécharger le PDF** ou **Enregistrer dans les documents** (et le partager avec le locataire). **Signer et envoyer pour signature électronique** le fait signer à distance (voir « Signature électronique »). Relisez le contrat avant signature.`,
    questions: ['Comment générer un bail meublé ?', 'Quelles annexes joindre au bail ?'],
  },
  {
    id: 'candidatures', title: 'Candidatures : recevoir les dossiers des locataires', pages: ['candidatures', 'locataires'],
    keywords: ['candidature', 'candidatures', 'candidat', 'candidats', 'candidater', 'postuler', 'dossier locataire', 'dossier de location', 'garant', 'visale', 'choisir un locataire', 'trouver un locataire', 'revenus du locataire', 'taux d effort'],
    body: `**Locataires → Candidatures** reçoit les dossiers des candidats à la location.
1. **Créer un lien** : bien, titre, location vide ou meublée, loyer hors charges, provision, dépôt de garantie, date de disponibilité, nombre de locataires, message.
2. Copiez le lien dans votre annonce. Le candidat remplit son dossier sans créer de compte : identité, situation, revenus, garant (une personne ou Visale) et pièces. Seules les pièces autorisées par la loi (décret n° 2015-1437) sont demandées, 20 Mo maximum par document.
3. Vous voyez revenus, taux d'effort et pièces, puis **Retenir** ou **Refuser**.
4. **Générer le bail** crée le locataire et le bail à partir du dossier retenu.
Un dossier non retenu est supprimé automatiquement après 3 mois.`,
    actions: [{ label: 'Candidatures', path: '/candidatures' }],
    questions: ['Comment recevoir des candidatures de locataires ?', 'Quelles pièces demander à un candidat ?'],
  },
  {
    id: 'signature-electronique', title: 'Signature électronique', pages: ['signatures', 'locataires'],
    keywords: ['signature', 'signatures', 'signer', 'signe', 'electronique', 'a distance', 'en ligne', 'faire signer', 'signataire', 'preuve', 'ma signature'],
    body: `Le bail se signe à distance, sans abonnement à un autre service.
1. Une seule fois : **Paramètres → Ma signature** (dessinée ou importée).
2. Fiche du bail → **Contrat de bail** → **Signer et envoyer pour signature électronique**.
3. Chaque locataire reçoit par e-mail un lien personnel valable 30 jours, et un code à usage unique ; il signe sans créer de compte.
4. Quand tous ont signé, le bail et son dossier de preuve sont rangés dans Documents et envoyés aux signataires.
Suivi dans **Mes biens → Documents → Signatures** : état de chaque signataire, **Relancer**, **Annuler**. Les statuts et le pouvoir d'une SCI créée dans Immo-Zen se signent de la même façon.
C'est une signature électronique simple : elle est valable, mais seule la signature qualifiée est présumée fiable en cas de contestation. Le constat des lieux d'entrée se fait et se signe sur place ; remettez aussi les annexes du bail (diagnostics, notice).`,
    actions: [{ label: 'Signatures', path: '/signatures' }, { label: 'Paramètres', path: '/parametres' }],
    questions: ['Comment faire signer un bail à distance ?', 'Où suivre les signatures en attente ?'],
  },
  {
    id: 'attestation-assurance', title: 'Attestation d’assurance du locataire', pages: ['locataires', 'documents'],
    keywords: ['attestation', 'attestations', 'assurance habitation', 'attestation d assurance', 'assurance du locataire', 'multirisque', 'risques locatifs'],
    body: `**Locataires → Locataires et baux**, onglet Locataires : menu « ⋯ » du locataire → **Demander l'attestation d'assurance**, ou **Demander les attestations d'assurance manquantes** pour tous. Le bouton existe aussi sur la fiche du bail, onglet Locataires.
Le locataire reçoit un lien valable 60 jours et dépose son attestation sans créer de compte ; deux rappels partent automatiquement à 7 jours d'intervalle. Le fichier est rangé dans Documents et vous êtes prévenu. La colonne Assurance indique : à demander, demandée, à jour, à renouveler ou expirée.
Le locataire doit justifier de son assurance à l'entrée, puis chaque année à votre demande (loi du 6 juillet 1989, art. 7).`,
    actions: [{ label: 'Locataires et baux', path: '/locataires' }],
    questions: ['Comment demander l’attestation d’assurance du locataire ?'],
  },
  {
    id: 'fin-de-bail', title: 'Congé, fin du bail et départ du locataire', pages: ['locataires'],
    keywords: ['conge', 'preavis', 'donner conge', 'fin du bail', 'mettre fin', 'resilier le bail', 'reprise', 'lieux', 'inventaire', 'sortie', 'constat', 'depart du locataire', 'reconduction', 'renouvellement'],
    body: `**Alerte d'échéance** : Paramètres → « Échéance du bail » vous prévient par e-mail deux mois avant la date limite pour donner congé (6 mois avant l'échéance pour un bail vide, 3 mois pour un meublé).
**Lettre de congé** : Immo-Zen n'en propose pas de modèle. Elle obéit à des règles strictes (motif, délai, forme, notice) : voyez service-public.fr, l'ADIL ou un professionnel.
**Fin du bail** : sur la fiche du bail, indiquez la date de fin. Les mois suivants non réglés sont annulés, le reste dû entre dans le solde de sortie et le dépôt de garantie se suit à part.
**Constat des lieux à l'entrée et à la sortie** : Immo-Zen ne permet pas de le remplir. Faites-le sur place, sur papier ou avec un autre outil, puis rangez le document signé dans **Documents**, rattaché au bail.`,
    actions: [{ label: 'Locataires et baux', path: '/locataires' }, { label: 'Documents', path: '/documents' }],
    questions: ['Comment donner congé à mon locataire ?', 'Où ranger le constat de sortie du logement ?'],
  },
  {
    id: 'choisir-structure', title: 'Choisir la structure : nom propre, LMNP, SCI ou holding', pages: ['structures', 'prospection'],
    keywords: ['structure', 'structures', 'comparer', 'comparateur', 'nom propre', 'lmnp', 'sci', 'jeanbrun', 'holding', 'sci a l is', 'passer en societe', 'transferer un bien', 'apport en societe', 'dividendes', 'compte courant', 'sortir l argent'],
    body: `**Mes biens → Sociétés → Choisir la structure** compare les façons d'acheter, en trois onglets :
- **Nouveau projet** : nom propre, LMNP, Jeanbrun, SCI à l'IS et holding côte à côte (impôts, effort mensuel, enrichissement net de l'achat à la revente). Partez d'un bien simulé ou saisissez un projet.
- **Passer un bien détenu en société** : coût et intérêt du transfert d'un bien que vous possédez déjà.
- **Sortir l'argent de la société** : remboursement du compte courant, dividendes, rémunération.
Ce sont des simulations générales, pas un conseil : validez le choix avec un expert-comptable, un avocat ou un notaire.`,
    actions: [{ label: 'Choisir la structure', path: '/structures' }],
    questions: ['Comment comparer LMNP et SCI ?', 'Que coûte le passage d’un bien en société ?'],
  },
  {
    id: 'creer-sci', title: 'Créer une SCI', pages: ['creer-sci', 'structures', 'societes'],
    keywords: ['sci', 'creer une sci', 'creation', 'statuts', 'kbis', 'immatriculation', 'immatriculer', 'annonce legale', 'guichet unique', 'associe', 'associes', 'gerant', 'greffe', 'societe civile', 'monter une sci'],
    body: `**Mes biens → Sociétés → Créer une SCI** : un dossier guidé, étape par étape, de la saisie jusqu'au Kbis.
1. Vous répondez aux questions (projet, société, siège, associés et apports, gérance, règles, bénéficiaires effectifs) et déposez les pièces demandées à chaque étape ; pièce d'identité et justificatif de domicile sont lus automatiquement.
2. Les **statuts types**, à l'IR ou à l'IS, validés par un avocat, sont complétés avec vos réponses. Vous pouvez aussi déposer vos propres statuts.
3. Signature électronique ou sur papier, puis envoi du dossier.
4. **Immo-Zen s'occupe du reste** : annonce légale, dépôt au guichet unique, suivi jusqu'au Kbis.
**Prix** : 99 € HT (79 € HT avec la formule Pro), à régler avant de télécharger les statuts, puis les frais légaux de 290 € HT (348 € TTC : annonce, greffe, bénéficiaires effectifs) à l'envoi du dossier. « Tout payer maintenant » règle les deux ensemble.
En haut de l'écran, **Contact** écrit à Immo-Zen et **Documents** regroupe les documents de la SCI. L'apport d'un immeuble passe par un notaire. Les statuts sont un modèle à options, sans conseil juridique ou fiscal personnalisé.`,
    actions: [{ label: 'Créer une SCI', path: '/creer-sci' }, { label: 'Choisir la structure', path: '/structures' }],
    questions: ['Comment créer une SCI ?', 'Combien coûte la création d’une SCI ?'],
  },
  {
    id: 'societes', title: 'Sociétés et indivisions', pages: ['societes', 'biens'],
    keywords: ['societes', 'indivision', 'indivisions', 'indivisaire', 'sarl de famille', 'quote part', 'detention', 'plafond lmnp', 'ajouter une structure'],
    body: `**Mes biens → Sociétés** indique qui détient chaque bien : le foyer, une indivision, une SCI, une SARL de famille ou une holding. **Ajouter une structure** : nom, type, associés et parts, puis biens détenus. Immo-Zen vérifie que le régime fiscal de chaque bien correspond, liste les déclarations à déposer pour chaque structure et suit le plafond LMNP du foyer. Pour créer une nouvelle SCI : « Créer une SCI ».`,
    actions: [{ label: 'Sociétés et indivisions', path: '/societes' }],
    questions: ['Comment déclarer un bien détenu en indivision ?'],
  },
  {
    id: 'supprimer-compte', title: 'Supprimer mon compte', pages: ['parametres', 'compte'],
    keywords: ['supprimer mon compte', 'supprimer le compte', 'fermer mon compte', 'effacer mes donnees', 'suppression du compte', 'rgpd', 'desinscrire'],
    body: `**Paramètres → Supprimer mon compte → Demander la suppression par e-mail**. L'e-mail est préparé dans votre messagerie : envoyez-le depuis l'adresse de votre compte. La suppression est faite sous 30 jours au plus tard et confirmée par e-mail.
Elle efface définitivement le compte, les biens, locataires, loyers, dépenses et documents (les factures d'abonnement sont conservées dix ans, comme la loi l'impose). Téléchargez d'abord une sauvegarde si vous voulez garder vos données. Un abonnement en cours est résilié sans nouveau prélèvement.`,
    actions: [{ label: 'Paramètres', path: '/parametres' }],
    questions: ['Comment supprimer mon compte ?'],
  },
  {
    id: 'espace-locataire', title: 'Espace locataire', pages: ['locataires', 'documents'],
    keywords: ['espace', 'locataire', 'inviter', 'invitation', 'acces', 'portail', 'partager', 'quittances', 'documents', 'revoquer', 'compte'],
    body: `Chaque locataire peut avoir son **espace en lecture seule** : son logement, ses quittances et reçus (PDF) et les documents que vous partagez.
1. Renseignez son e-mail (fiche locataire), puis **Inviter à l'espace locataire** (liste des locataires ou onglet Locataires du bail).
2. Il reçoit un lien, valable 30 jours et utilisable uniquement avec son adresse e-mail, pour créer son compte.
3. Partagez un document : case « Visible dans l'espace locataire » à l'ajout, ou menu « ⋯ » → Partager avec le locataire (document rattaché à son bail).
**Aperçu de l'espace locataire** montre ce qu'il voit. **Révoquer l'accès** le ferme immédiatement. Le locataire ne voit jamais vos autres biens, vos dépenses ni les documents non partagés.`,
    questions: ['Comment inviter mon locataire ?', 'Que voit mon locataire ?'],
  },
  {
    id: 'loyers', title: 'Loyers et paiements', pages: ['loyers', 'locataires'],
    keywords: ['loyer', 'loyers', 'paiement', 'payer', 'encaisser', 'confirmer', 'impaye', 'partiel', 'trop', 'percu', 'avance', 'solde', 'echeance', 'retard', 'loyer recu', 'enregistrer', 'enregistrer un paiement', 'j ai recu'],
    body: `Un seul tableau : **une ligne par bail et par mois** (loyer dû, charges dues, autre somme due, total dû, réglé, date de règlement, reçu, écart, statut, quittance). **Enregistrer un paiement** : montant, date, mois concerné (par défaut celui de la date), moyen, référence ; plusieurs paiements d'un mois s'additionnent. Un mois échu partiellement réglé reporte son reste dû dans « Autre somme due » du mois suivant (« Reste dû MM/AAAA »), en cascade si besoin. Un excédent se qualifie : autre somme due, loyer supérieur ou trop-perçu (éventuellement reporté en avance) ; sinon « Qualifier l'écart » plus tard. Un paiement se **modifie** ou se **supprime** depuis la ligne de son mois ; les quittances qui le mentionnent sont annulées puis réémises.
**Paiement reçu** pour un mois échu : la date du jour est proposée et signalée « date par défaut ». Sans confirmation, le mois reste impayé, même si vous ne répondez pas à l'e-mail de rappel.
Le **solde** se calcule uniquement à partir des sommes dues et des paiements ; le dépôt de garantie n'y entre pas.`,
    questions: ['Comment enregistrer un loyer reçu ?', 'Comment importer mes loyers depuis Excel ?', 'Que faire d’un paiement partiel ?'],
  },
  {
    id: 'import-loyers', title: 'Importer des loyers depuis Excel', pages: ['loyers'],
    keywords: ['importer', 'import', 'excel', 'xlsx', 'csv', 'coller', 'masse', 'loyers', 'fichier', 'releve'],
    body: `Loyers et paiements → **Importer un relevé (Excel, CSV)** : fichier .xlsx/.csv ou lignes collées depuis Excel, colonnes *Date · Montant · Locataire · Appartement · Moyen · Référence · Commentaire* (Date et Montant obligatoires ; modèle téléchargeable). Le bail est retrouvé d'après le locataire ou l'adresse, sinon choisi sur la ligne ; le mois d'après la date, modifiable. L'import remplit « Réglé » de la ligne du mois ; l'aperçu additionne les paiements d'un même mois, demande la nature d'un excédent et propose la quittance des mois réglés. Un fichier réimporté ne crée pas de doublon.`,
    actions: [{ label: 'Loyers et paiements', path: '/loyers' }],
  },
  {
    id: 'quittances', title: 'Quittances, reçus et rappel de charges', pages: ['loyers', 'locataires'],
    keywords: ['quittance', 'quittances', 'recu', 'pdf', 'envoyer', 'email', 'annuler', 'rappel', 'charges', 'regularisation', 'annee', 'precedente'],
    body: `**Émettre la quittance** n'est proposé que pour un mois intégralement réglé, une seule fois par mois ; un reste dû reporté y figure sur une ligne « Reste dû MM/AAAA réglé ». Paiement partiel : **reçu** (« ne vaut pas quittance »). Aperçu, PDF au logo Immo-Zen, envoi au locataire par e-mail (la date d'envoi s'affiche ensuite). **Modifier** corrige le bailleur, les locataires, le logement ou la date d'émission ; **Rééditer** reprend les informations actuelles du bail : dans les deux cas un nouveau numéro est attribué et l'ancien document est annulé (visible avec « Afficher les documents annulés »). **Supprimer** annule le document avec un motif. Chaque ligne mensuelle affiche ses documents ; l'export Excel les liste tous.
**Rappel de charges d'une année précédente** : fiche du bail → « Ajouter une somme due » → *Rappel de charges* (année, montant). Il s'ajoute à « Autre somme due » du mois où il est exigé et figure sur la quittance de ce mois, sur une ligne distincte ; il ne peut pas être quittancé deux fois.
Option du bail « quittance automatique » : émise et envoyée seulement après un paiement saisi ou confirmé qui règle exactement la période.`,
    questions: ['Comment émettre une quittance ?', 'Comment ajouter un rappel de charges sur une quittance ?'],
  },
  {
    id: 'revision', title: 'Révision annuelle du loyer (IRL)', pages: ['locataires', 'loyers'],
    keywords: ['revision', 'reviser', 'irl', 'indice', 'insee', 'augmenter', 'augmentation', 'augmenter le loyer', 'reviser le loyer', 'indexation', 'anniversaire', 'dpe', 'gel', 'nouveau loyer', 'apres revision'],
    body: `Dans le bail, cochez « révision annuelle » et choisissez l'**IRL de référence** (trimestre figurant au bail). Chaque année à la date anniversaire, la fiche du bail propose **Réviser le loyer** (signalé au tableau de bord) : nouveau loyer = loyer × IRL de l'année / IRL du même trimestre un an plus tôt (valeurs INSEE intégrées, saisissables sinon).
Règles : une révision par année de bail ; demande tardive sans effet rétroactif (une année non réclamée est perdue) ; interdite pour un logement classé F ou G au DPE. Les échéances encore impayées à partir de la date d'effet sont mises à jour ; l'historique est conservé.`,
    questions: ['Comment réviser le loyer avec l’IRL ?', 'Comment augmenter le loyer ?'],
  },
  {
    id: 'relances', title: 'Relances d’impayés', pages: ['locataires', 'loyers'],
    keywords: ['relance', 'relancer', 'impaye', 'impayes', 'retard', 'rappel amiable', 'modele', 'courrier', 'pas paye', 'pas paye son loyer', 'ne paie pas', 'ne paye pas', 'mauvais payeur'],
    body: `« Préparer une relance » (fiche du bail) rédige un rappel amiable à partir de votre modèle (Paramètres) avec le montant dû et les périodes. Relisez, puis envoyez par e-mail ou marquez « envoyée par vos soins ». Avec l'option du bail, une relance est préparée automatiquement après le délai choisi : **rien n'est envoyé sans votre validation**, et elle est annulée si la dette est réglée. Aucune pénalité n'est ajoutée. Immo-Zen ne rédige pas de mise en demeure ni de commandement de payer : si l'impayé dure, prévenez le garant ou l'assurance loyers impayés, et voyez un commissaire de justice.`,
    actions: [{ label: 'Locataires et baux', path: '/locataires' }],
    questions: ['Que faire si mon locataire n’a pas payé ?'],
  },
  {
    id: 'depenses', title: 'Dépenses : saisie, import, suppression', pages: ['depenses'],
    keywords: ['depense', 'depenses', 'facture', 'ajouter', 'supprimer', 'ligne', 'categorie', 'recuperable', 'nature', 'justificatif', 'dupliquer', 'rapide', 'ticket', 'caisse', 'scanner', 'photo', 'appareil', 'travaux', 'entretien', 'plombier', 'reparation'],
    body: `La **ligne d'ajout rapide** au-dessus du tableau ajoute une dépense en une fois (date, bien, catégorie, libellé, montant). « Ajouter une dépense » commence par la photo ou le PDF du justificatif, qui remplit la fiche, puis montant, date, bien et catégorie. **Plus de détails** donne le reste : nature (charge, immobilisation, capital, trésorerie), part récupérable (ex. ordures ménagères), statut payé/à payer, justificatif, durée d'amortissement.
**Scanner un ticket ou une facture** : photo prise avec le téléphone, ou plusieurs photos et PDF à la fois ; montant, date, fournisseur et catégorie sont lus automatiquement, vous vérifiez puis créez une dépense par document, justificatif rangé dans Documents.
Chaque ligne a un bouton 🗑 ; cochez plusieurs lignes pour les supprimer ensemble ; « Dupliquer » recopie une ligne. Catégories : Crédit, Assurance crédit, Charges de copropriété, Assurance, Taxe foncière, Entretien amortissable ou non, Loyer (recette), Frais bancaires, Meuble, Frais de crédit, Gestion locative…`,
    actions: [{ label: 'Dépenses', path: '/depenses' }],
    questions: ['Comment scanner un ticket de caisse ?', 'Comment importer mon relevé bancaire ?', 'Comment supprimer plusieurs dépenses ?', 'Comment amortir un meuble ?'],
  },
  {
    id: 'depenses-oubliees', title: 'Dépense oubliée d’une année déjà déclarée', pages: ['depenses', 'fiscal'],
    keywords: ['oubliee', 'oublie', 'oubli', 'anterieure', 'anterieur', 'precedente', 'regulariser', 'rectificative', 'rectifier', 'reclamation'],
    body: `Une dépense compte dans l'année où elle est payée. Pour un bien au régime réel, si l'année est déjà déclarée, Immo-Zen demande si la dépense y figurait. **Oubliée** : elle est mise de côté sans changer vos déclarations, dans **Déclaration fiscale → À régulariser** (effet chiffré, dossier et lettre, liasse corrigée). Après l'envoi à l'administration, cliquez sur **Rectification déposée** : elle entre dans son année et le stock d'amortissements est mis à jour.
Une charge oubliée ne se déduit pas simplement l'année suivante : elle se corrige par une déclaration rectificative ou une réclamation, en principe jusqu'au 31 décembre de la troisième année suivant celle des revenus. Pour une ligne importée d'un relevé : menu « ⋯ » → **Oubliée de la déclaration**.`,
    actions: [{ label: 'Déclaration fiscale', path: '/declaration' }],
    questions: ['Que faire d’une dépense oubliée d’une année précédente ?'],
  },
  {
    id: 'import-depenses', title: 'Importer un relevé de dépenses (Excel)', pages: ['depenses'],
    keywords: ['importer', 'import', 'releve', 'banque', 'bancaire', 'excel', 'xlsx', 'csv', 'coller', 'masse'],
    body: `Dépenses → **Importer (Excel, CSV)** : fichier ou lignes collées, colonnes *Date · Libellé · Compte du mouvement · Montant (EUROS) · Catégorie · Commentaires · Appartement* (+ facultatif « Durée d'amortissement »). Montants négatifs = dépenses, positifs = recettes (catégorie Loyer). Les catégories et le logement (d'après l'adresse) sont reconnus ; le reste se choisit ligne par ligne ou une fois par adresse. Un relevé réimporté ne crée pas de doublon.`,
  },
  {
    id: 'amortissements', title: 'Amortissements', pages: ['depenses', 'fiscal'],
    keywords: ['amortissement', 'amortir', 'amortissements', 'duree', 'meuble', 'mobilier', 'travaux', 'bati', 'terrain', 'dotation', 'lmnp'],
    body: `Sur une dépense de meuble, d'entretien amortissable ou d'immobilisation, le champ **Durée d'amortissement** fixe la durée (sinon : meubles 7 ans, travaux 10 ans, réglables dans la déclaration). La **Déclaration fiscale** affiche une section Amortissements : base, durée, dotation de l'année, cumul, reste à amortir.
Ils sont déduits en **LMNP au réel** (avec le bâti : valeur amortissable − part du terrain, 30 ans par défaut), dans la limite du résultat ; l'excédent est reporté. En location nue, rien ne s'amortit (travaux déduits l'année du paiement) ; aux régimes micro, l'abattement les remplace.`,
  },
  {
    id: 'fiscal', title: 'Déclaration fiscale', pages: ['fiscal'],
    keywords: ['declaration', 'fiscal', 'fiscale', 'impot', 'impots', '2044', '2042', 'case', 'cases', '4ba', '4bb', '4bc', '4bd', '4be', '5nd', '5ni', '5ng', '5nh', '5na', '5ny', 'micro', 'reel', 'foncier', 'deficit', 'lmnp', 'bic', '2031', '2033', 'liasse', 'professionnel', 'particulier', 'gouv', 'espace', '2072', '2065', 'declarer', 'revenus', 'location meublee', 'loueur en meuble'],
    body: `Choisissez l'année des revenus : selon le régime de chaque bien, l'onglet donne les cases à remplir — **4BE** (micro-foncier), formulaire **2044** ligne par ligne puis **4BA / 4BB / 4BC** et 4BD (réel foncier), **5NI / 5NG / 5NH** au micro-BIC selon la nature du meublé (5ND pour les revenus 2024), **liasse 2031 et 2033-B** puis **5NA / 5NY** (LMNP réel, avec amortissements).
**Où déclarer sur impots.gouv.fr** détaille le parcours de chaque régime : espace **particulier** (déclaration de revenus, rubriques à cocher, cases) et espace **professionnel** (liasse des meublés au réel, 2072 d'une SCI à l'IR, 2065 d'une société à l'IS), avec les dates limites. **Dossier PDF** regroupe parcours et montants ; export Excel.
Les montants viennent des loyers encaissés et dépenses payées de l'année ; les intérêts d'emprunt du crédit saisi dans Mes biens. C'est une **aide au remplissage**, pas un conseil fiscal : vérifiez avec les notices ou un professionnel.`,
    questions: ['Quelles cases remplir pour ma déclaration ?', 'Pourquoi ne vois-je pas les amortissements ?', 'D’où viennent les intérêts d’emprunt ?'],
  },
  {
    id: 'documents', title: 'Documents', pages: ['documents'],
    keywords: ['document', 'documents', 'fichier', 'pdf', 'photo', 'justificatif', 'bail', 'stocker', 'telecharger'],
    body: `PDF, images, Word, Excel ou texte, 20 Mo maximum, rattachés à un bien, un bail ou une dépense. Ils sont privés : chaque ouverture passe par un lien valable 60 secondes. Un document rattaché à un bail peut être **partagé avec le locataire** (espace locataire). Supprimer un document supprime aussi le fichier.`,
  },
  {
    id: 'contacts', title: 'Contacts', pages: ['contacts'],
    keywords: ['contact', 'contacts', 'agence', 'agent', 'artisan', 'notaire', 'banque', 'syndic', 'echange'],
    body: `Menu de votre nom, en haut à droite → **Contacts** : agences, agents, artisans, notaires, banques, syndics… avec coordonnées, organisme, secteur, notes, date de relance, biens liés et échanges. Une agence créée depuis la fiche d'un bien y apparaît automatiquement.`,
    actions: [{ label: 'Contacts', path: '/contacts' }],
    questions: ['Comment ajouter un contact ?'],
  },
  {
    id: 'sauvegarde', title: 'Exports, sauvegarde et import', pages: ['parametres'],
    keywords: ['export', 'exporter', 'sauvegarde', 'sauvegarder', 'backup', 'json', 'excel', 'csv', 'importer', 'restaurer'],
    body: `Chaque tableau s'exporte en Excel (.xlsx), CSV ou JSON. **Paramètres → Télécharger une sauvegarde** : tout le compte en un fichier JSON. « Importer une sauvegarde » montre un aperçu, ignore les doublons et télécharge d'abord l'état actuel.`,
  },
  {
    id: 'compte', title: 'Compte, synchronisation et hors connexion', pages: ['parametres'],
    keywords: ['mot de passe', 'connexion', 'deconnexion', 'synchronisation', 'synchronise', 'hors connexion', 'conflit', 'installer', 'telephone', 'mobile', 'application'],
    body: `L'indicateur en haut à droite montre l'état : Synchronisé, Enregistrement…, Hors connexion ou Erreur (cliquez pour resynchroniser). Hors connexion, vous consultez la dernière version chargée sans rien modifier. Si une donnée a été modifiée ailleurs entre-temps, Immo-Zen vous le signale au lieu d'écraser. Le navigateur propose d'**installer** l'application sur l'écran d'accueil. « Mot de passe oublié » envoie un lien de réinitialisation ; la déconnexion efface la copie locale.`,
  },
  {
    id: 'navigation', title: 'Se repérer : menu, barre du haut, thème', pages: ['dashboard', 'compte', 'parametres'],
    keywords: ['menu', 'navigation', 'rechercher', 'recherche', 'ctrl k', 'nouveau', 'ajouter', 'theme', 'sombre', 'clair', 'installer', 'application', 'telephone', 'mobile', 'deconnexion', 'alertes', 'annuler'],
    body: `Le menu a cinq entrées : **Accueil** (prochaine action conseillée, chiffres clés), **Mes biens** (onglets Biens détenus, Projets d'achat, Sociétés avec Choisir la structure et Créer une SCI, Documents avec Signatures ; simulations, offre d'achat et dossiers banque se font depuis un projet d'achat), **Locataires** (onglets Locataires et baux, Candidatures), **Loyers et dépenses** (onglets Loyers et paiements, Dépenses), **Impôts** (déclaration fiscale, documents fiscaux) et, pour l'administrateur, la gestion déléguée. En haut, une seule barre, **Cherchez, ajoutez ou demandez** (ou Ctrl+K) : elle retrouve un bien, un locataire, une quittance, une dépense ou un contact, ajoute un paiement, une dépense, un bien, un bail, un document ou un contact, et transmet votre question à l'assistant. À droite, votre **nom** (ou initiale sur téléphone) ouvre Mon compte, l'abonnement, les contacts, les paramètres, le thème (auto, clair, sombre), l'installation de l'application sur le téléphone et la déconnexion. Sur téléphone, la barre du bas donne Accueil, Prospection, Biens, le bouton + (la même barre), Loyers et Impôts. Les exports (Excel, CSV) sont regroupés sous le bouton « Exporter la liste ».`,
  },
  {
    id: 'infos-personnelles', title: 'Mon compte : informations personnelles', pages: ['compte'],
    keywords: ['informations personnelles', 'mon compte', 'emprunteur', 'co-emprunteur', 'revenus', 'salaire', 'epargne', 'credit', 'credits en cours', 'adresse', 'dossier banque', 'offre d achat'],
    body: `**Mon compte › Informations personnelles** pré-remplit le dossier banque et l'offre d'achat de vos simulations : emprunteur et co-emprunteur (identité, date de naissance, profession, contrat, ancienneté, revenus nets saisis par mois ou par an), foyer, adresse (saisie automatique), logement actuel, autres revenus, épargne disponible et crédits en cours **hors biens immobiliers** (auto, prêt personnel, travaux, LOA…). Les crédits et les loyers de vos biens sont repris automatiquement de « Mes biens ». Vous choisissez comment le dossier traite l'endettement : **pas de taux d'endettement** (par défaut : revenus, crédits et loyers présentés bruts), **loyers pondérés** (pourcentage retenu par votre banque, souvent 70 %) ou **méthode différentielle** (pour chaque bien loué, loyer moins mensualité). La rubrique « Ma société » sert au dossier SCI à l'IS : associés, situation de la holding, garanties proposées (compte courant bloqué, hypothèque ou privilège de prêteur de deniers, caution d'un organisme, nantissement des parts). Ces informations ne sont visibles que de vous ; vos retouches dans le dossier ou l'offre ne servent qu'au document.`,
  },
  {
    id: 'encadrement-complement', title: 'Encadrement des loyers et complément de loyer', pages: ['simulateur', 'prospection', 'biens', 'baux'],
    keywords: ['encadrement', 'plafond', 'plafonne', 'loyer maximum', 'maximum', 'loyer de marche', 'quel loyer demander', 'paris', 'loyer de reference', 'loyer de référence majoré', 'zone', 'quartier', 'complement de loyer', 'complément', 'zone tendue', 'lille', 'lyon', 'bordeaux', 'montpellier', 'plaine commune', 'est ensemble', 'pays basque', 'grenoble'],
    body: `Dans les 9 territoires où les loyers sont encadrés (Paris, Lille-Hellemmes-Lomme, Lyon et Villeurbanne, Bordeaux, Montpellier, Plaine Commune, Est Ensemble, Pays basque, Grenoble-Alpes Métropole), Immo-Zen applique le plafond légal (loyer de référence majoré × surface) dans le loyer de marché d'un bien. La **zone d'encadrement est trouvée d'après l'adresse** (avec le numéro de rue) ; vous pouvez la changer si elle est erronée. À Grenoble, ou sans numéro de rue, choisissez-la vous-même. Les plafonds sont chargés automatiquement (Ville de Paris ; ailleurs données ouvertes de Loyer Conforme d'après les arrêtés préfectoraux) : seul l'arrêté publié fait foi. **Complément de loyer** : dans la fiche d'un projet d'achat (section Loyer de marché), le bail (Durée et loyer) et le contrat de bail, cochez « Appliquer un complément de loyer », indiquez le montant et les caractéristiques exceptionnelles qui le justifient (mentionnées au bail). Il n'est possible que si le loyer de base est fixé au plafond, et il est interdit pour un logement classé F ou G ou présentant un des défauts listés (sanitaires sur le palier, humidité, vis-à-vis à moins de 10 m…). Le bouton « Fixer le loyer à … (plafond + complément) » remplit le loyer.`,
  },
  {
    id: 'dossiers-banque', title: 'Offre d’achat et dossier banque (PDF)', pages: ['simulateur', 'prospection', 'biens'],
    keywords: ['dossier banque', 'dossier de financement', 'banque', 'courtier', 'sci', 'is', 'societe', 'caution', 'garanties', 'endettement', 'differentiel', 'ponderation', 'pieces justificatives', 'points forts', 'offre d achat', 'faire une offre'],
    body: `**Offre d'achat (PDF)** : sur la fiche du projet d'achat, « Modifier la fiche et la simulation », puis menu Documents → **Offre d'achat (PDF)**. Prix proposé, financement et conditions suspensives viennent de la simulation, votre identité de Mon compte. Relisez, signez et envoyez l'offre au vendeur ou à l'agence.
Depuis la même simulation, deux dossiers PDF distincts (sur téléphone, dans le menu « … ») : **Dossier banque particulier** quand vous empruntez en votre nom (points forts, emprunteurs, revenus, crédits, épargne, endettement selon la méthode choisie, bilan patrimonial, bien, plan de financement, prêt, rentabilité, pièces à fournir) et **Dossier banque SCI à l'IS** quand la société emprunte et que vous vous portez caution (points forts, cash-flow avant et après impôt sur les sociétés sur 10 ans, taux de couverture de la dette, point mort locatif, société et associés, garanties proposées, puis votre situation complète de caution : revenus, crédits, épargne et patrimoine, car la caution solidaire vous engage sur tout le prêt). Le taux d'endettement peut être retiré du dossier, calculé avec des loyers pondérés ou par la méthode différentielle. Simulation indicative : seule l'offre de prêt de la banque fait foi.`,
  },
  {
    id: 'abonnement', title: 'Abonnement et accès support', pages: ['abonnement', 'compte', 'parametres'],
    keywords: ['abonnement', 'payer', 'prix', 'tarif', 'stripe', 'facture', 'resilier', 'essai', 'gratuit', 'formule', 'support'],
    body: `**Offre Découverte** : gratuite et sans limite de durée (1 bien détenu, 5 projets d'achat, 100 Mo ; projets d'achat illimités à partir d'Essentiel). **Phase de lancement** : toutes les fonctions sont ouvertes sans abonnement jusqu'au 28 février 2027 ; les limites des formules s'appliquent à partir du 1er mars 2027. **Formules** : Essentiel 6,90 €/mois ou 69 €/an (5 biens), Patrimoine 12,90 € ou 129 € (biens illimités, cash-flow consolidé), Pro 24,90 € ou 249 € (déclaration fiscale et une société incluses) ; option société 4,90 €/mois par structure supplémentaire. **Mon compte › Abonnement** : état de l'accès (offre Découverte, abonnement, résiliation programmée, fin d'accès), offres et paiement sécurisé par Stripe, puis espace client Stripe pour factures, moyen de paiement et résiliation. Si l'accès prend fin, les données restent consultables et exportables. **Paramètres → Accès support** : autorisez pour 7 jours le support à voir un résumé chiffré de votre compte (chaque consultation est journalisée).`,
  },
  {
    id: 'parametres', title: 'Paramètres', pages: ['parametres'],
    keywords: ['parametres', 'reglages', 'valeurs', 'defaut', 'modele', 'bailleur', 'relance'],
    body: `Paramètres : valeurs par défaut de la simulation (notaire, agence, taux, durée, assurances), gestion locative (nom et adresse du bailleur, modèles de relance), sauvegarde et import, compte et accès support.`,
  },
];

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'd', 'l', 'a', 'au', 'aux', 'et', 'ou', 'en', 'je', 'j', 'mon', 'ma', 'mes', 'comment', 'pour', 'que', 'qu', 'quoi', 'est', 'ce', 'il', 'on', 'dans', 'sur', 'par', 'se', 'faire', 'peut', 'puis', 'pas', 'ne', 'y', 'avec', 'quel', 'quelle', 'quelles', 'quels', 'ou', 'c',
  'me', 'moi', 'ai', 'sera', 'mieux', 'vaut', 'plus', 'moins', 'cette', 'ici', 'combien', 'fait', 'faits', 'nous', 'vous', 'votre', 'vos', 'son', 'sa', 'ses', 'si', 'dois', 'faut', 'sont', 'apres', 'avant']);

/** Un mot-clé partagé par beaucoup de fiches (« loyer », « bien ») départage moins qu'un mot propre à une seule. */
const KEYWORD_USE = new Map<string, number>();
for (const t of HELP_TOPICS) for (const k of new Set(t.keywords.map(norm))) KEYWORD_USE.set(k, (KEYWORD_USE.get(k) ?? 0) + 1);
const weight = (k: string) => 1 / Math.sqrt(KEYWORD_USE.get(k) ?? 1);

/** Recherche des sujets d'aide : mots-clés, titre et texte, avec un bonus pour la rubrique affichée. */
export function searchHelp(question: string, page?: string, limit = 3): HelpTopic[] {
  const words = norm(question).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return HELP_TOPICS.filter((t) => page && t.pages.includes(page)).slice(0, limit);
  const q = ` ${norm(question)} `;
  const scored = HELP_TOPICS.map((t) => {
    let score = 0;
    const title = norm(t.title);
    const body = ` ${norm(t.body)} `;
    for (const k of t.keywords) {
      const nk = norm(k);
      if (nk.includes(' ') ? q.includes(` ${nk} `) : words.includes(nk)) score += nk.includes(' ') ? 5 : 1.5 + 2.5 * weight(nk);
      else if (words.some((w) => w.length > 3 && (nk.startsWith(w) || (nk.length > 3 && w.startsWith(nk))))) score += 0.5 + 1.5 * weight(nk);
    }
    for (const w of words) {
      if (title.includes(w)) score += 2;
      if (body.includes(` ${w}`)) score += 0.5;
    }
    if (page && t.pages.includes(page)) score += 1;
    return { t, score };
  }).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.t);
}

/** Texte complet de l'aide (contexte de l'assistant conversationnel). */
export function helpCorpus(): string {
  return HELP_TOPICS.map((t) => `## ${t.title}\n${t.body}`).join('\n\n');
}

export const ASSISTANT_SYSTEM = `Tu es l'assistant d'Immo-Zen, application web française de prospection immobilière, de simulation et de gestion locative pour particuliers.
Ton rôle : expliquer le fonctionnement de l'application, en français, simplement et brièvement (quelques phrases ou une courte liste d'étapes), en citant les noms exacts des menus et boutons.
Règles :
- Appuie-toi uniquement sur la documentation ci-dessous. Si la réponse n'y figure pas, dis-le et propose la rubrique la plus proche ; n'invente aucune fonction.
- Tu ne vois pas les données de l'utilisateur et ne peux rien modifier : indique-lui où cliquer.
- Pour la fiscalité ou le droit, explique ce que fait l'application et rappelle qu'il ne s'agit pas d'un conseil ; renvoie vers les notices officielles ou un professionnel.
- Ne demande jamais de mot de passe ni de coordonnées bancaires.

Documentation d'Immo-Zen :
`;
