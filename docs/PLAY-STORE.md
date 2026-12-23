# Application Android (Google Play)

L'application Android est une **Trusted Web Activity** (TWA) : une coque Android minimale, générée par
[Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap), qui ouvre `https://immo-zen.fr/app/?source=android`
dans Chrome, en plein écran, sans barre d'adresse. Le contenu reste l'application web : chaque mise en ligne du site
met à jour l'application Android, sans nouvelle version sur le Play Store.

| Élément | Où |
|---|---|
| Configuration de l'application (nom, couleurs, icône, URL de démarrage, paquet `fr.immozen.app`) | `android/twa-manifest.json` |
| Build du fichier `.aab` signé | workflow « Application Android » (`.github/workflows/android.yml`), lancé à la main |
| Lien domaine ↔ application (`/.well-known/assetlinks.json`) | généré au déploiement depuis la variable du dépôt `IMMOZEN_ANDROID_SHA256` |
| Mode Android de l'application web (achats masqués) | `src/domain/androidApp.ts` |
| Page publique de suppression du compte | `site/suppression-compte.html` |

## « Partager » › Immo-Zen (annonces)

Depuis une appli d'annonces, Chrome ou la galerie, « Partager » › Immo-Zen envoie le lien, le texte ou jusqu'à 8
captures d'écran (4 sont lues) à `https://immo-zen.fr/app/partage` (`shareTarget` dans `android/twa-manifest.json`,
`share_target` dans `public/manifest.webmanifest`). Le service worker reçoit cet envoi (POST), le range dans le cache
`immozen-partage` et ouvre `#/bien/nouveau?depuis=partage` ; la fiche le lit (`src/domain/sharedListing.ts`) :
captures lues par l'IA, sinon lien, sinon texte. Le service worker doit être installé : l'application doit avoir été
ouverte une fois. **Ce réglage est dans la coque Android : il faut une nouvelle version sur le Play Store** (workflow
« Application Android » puis envoi du .aab) ; les versions 1.0.0 n'apparaissent pas dans le menu « Partager ».

## Paiements : pas d'achat dans l'application Android

Les règles de Google Play interdisent de vendre un abonnement numérique dans l'application autrement que par la
facturation Google Play, ou d'y renvoyer vers un paiement externe (sauf inscription au programme « billing choice »,
commission de 10 % sur les abonnements en Europe depuis le 30/06/2026). Choix retenu : **on s'abonne sur le site**
(Stripe, inchangé) ; dans l'application Android, « Mon compte › Abonnement » montre la formule, l'usage et les
factures, sans formules à acheter, sans espace client Stripe, sans pack fiscal ; les blocages de formule n'ont plus de
bouton « Voir les formules ». Le mode Android est reconnu par `?source=android` (URL de démarrage) ou le référent
`android-app://fr.immozen.app`, mémorisé pour la session de l'onglet (jamais dans le navigateur Chrome ordinaire).

## 1. Clé d'importation (une seule fois)

Google signe l'application publiée avec sa propre clé (« signature d'application Play ») ; nous signons les envois
avec une **clé d'importation**. Sur un ordinateur avec Java (ou Android Studio) :

```bash
keytool -genkeypair -v -keystore immozen-upload.jks -alias immozen-upload -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Immo-Zen, O=Immo-Zen, L=Vincennes, C=FR"
keytool -list -v -keystore immozen-upload.jks -alias immozen-upload | grep SHA256   # empreinte de la clé
```

Garder le fichier et le mot de passe dans un gestionnaire de mots de passe (perte : réinitialisation possible via le
support Play, mais lente). Puis, dans GitHub › Settings › Secrets and variables › Actions :

- secrets : `ANDROID_UPLOAD_KEYSTORE_BASE64` (sortie de `base64 -w0 immozen-upload.jks`, ou `base64 -i` sur Mac),
  `ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_PASSWORD` (le même si un seul mot de passe a été saisi) ;
- variable : `IMMOZEN_ANDROID_SHA256` = empreinte SHA-256 de la clé d'importation.

## 2. Construire le fichier .aab

GitHub › Actions › « Application Android » › Run workflow, version `1.0.0` (augmenter à chaque envoi : `1.0.1`…). Le
numéro de version Play (`versionCode`) est le numéro d'exécution du workflow, toujours croissant. Le fichier `.aab`
(et un `.apk` pour tester sur un téléphone) est dans les « Artifacts » de l'exécution.

## 3. Play Console

1. **Compte développeur** (25 $ une fois) sur play.google.com/console, de préférence en **organisation** au nom
   d'Immo-Zen SASU : il faut un numéro **D-U-N-S** (gratuit, demande sur le site de Dun & Bradstreet, quelques jours),
   un site web et un e-mail/téléphone de contact vérifiés. Un compte **personnel** doit d'abord faire un **test fermé
   avec au moins 12 testeurs inscrits pendant 14 jours d'affilée** avant de pouvoir publier ; un compte organisation
   en est dispensé. Vérification d'identité (pièce d'identité, et Kbis pour l'organisation) dans les deux cas.
2. **Créer l'application** : nom « Immo-Zen », langue par défaut français, application, gratuite.
3. **Signature** : accepter la signature d'application Play, puis Configuration › Intégrité de l'application ›
   Signature : copier l'**empreinte SHA-256 de la clé de signature d'application** et l'ajouter à la variable
   `IMMOZEN_ANDROID_SHA256` (les deux empreintes séparées par une virgule), puis relancer le workflow « Déploiement ».
   Contrôle : `https://immo-zen.fr/.well-known/assetlinks.json` liste les deux empreintes. Sans cela, l'application
   s'ouvre avec une barre d'adresse.
4. **Envoyer le .aab** dans Tests › Test interne (ou fermé), puis Production.
5. **Fiche du Play Store** : textes ci-dessous ; icône 512 × 512, bannière 1024 × 500 et captures (au moins 2) :
   des propositions sont dans les fichiers du projet (`android/play-store/`).
6. **Contenu de l'application** :
   - Règles de confidentialité : `https://immo-zen.fr/mentions-legales.html#confidentialite`
   - Suppression du compte : `https://immo-zen.fr/suppression-compte.html` (et dans l'application : Paramètres › Compte)
   - Accès à l'application : fournir un compte de test (e-mail et mot de passe) aux examinateurs de Google
   - Publicités : non. Public cible : 18 ans et plus. Questionnaire de classification : utilitaire / productivité,
     aucun contenu sensible. Application d'actualités : non. Applications financières : Immo-Zen ne propose ni prêt
     ni placement ; répondre en conséquence (outil de gestion et de calcul).
   - **Sécurité des données** (réponses proposées) : données chiffrées en transit, oui ; suppression sur demande, oui.
     Collectées : adresse e-mail et nom (gestion du compte) ; informations financières saisies par l'utilisateur
     (loyers, dépenses, crédits : fonctionnalités de l'application) ; fichiers et documents (fonctionnalités) ;
     informations personnelles saisies pour le dossier bancaire (revenus, situation familiale : fonctionnalités).
     Aucun partage avec des tiers à des fins publicitaires ; prestataires techniques (hébergement, e-mails, paiement
     sur le site) = « traitement pour notre compte », non considéré comme un partage. Pas de localisation, pas de
     contacts, pas d'identifiants publicitaires.

### Textes de la fiche

- **Description courte** (80 caractères max) : `Prospection, rentabilité, loyers, impôts : votre locatif au même endroit`
  (72 caractères)
- **Description complète** :

> Immo-Zen simplifie l'investissement locatif, de la recherche d'un bien à sa gestion au quotidien.
>
> PROSPECTER : enregistrez les biens repérés, suivez visites et relances agence, comparez les biens, estimez le prix
> au m² avec les ventes réelles (DVF) et le loyer de marché.
>
> DÉCIDER : simulation de rentabilité et de cash-flow pour chaque bien (crédit, frais de notaire, travaux, fiscalité),
> dossier banque et offre d'achat préremplis.
>
> GÉRER : baux, locataires, loyers et paiements, quittances, relances d'impayés, dépenses, import de relevés bancaires,
> documents rangés par bien.
>
> DÉCLARER : montants à reporter sur la 2044, la 2042 et la 2042-C-PRO (micro-foncier, réel, micro-BIC, LMNP au réel
> avec amortissements), export Excel.
>
> Vos données restent privées : chaque compte est isolé, exportable à tout moment, et rien n'est vendu ni partagé à des
> fins publicitaires. Le même compte fonctionne sur le site immo-zen.fr et sur votre téléphone.
>
> Pensé pour les investisseurs débutants comme pour les propriétaires expérimentés.

## Plus tard

- Inscription au programme « billing choice » de Google Play (lien vers le paiement du site ou facturation Play,
  10 % sur les abonnements) si l'on veut vendre depuis l'application Android.
- Suppression du compte en libre-service (aujourd'hui : demande par e-mail, traitée sous 30 jours).
- Notifications Android (Bubblewrap `enableNotifications`) si l'application web envoie des notifications push.
