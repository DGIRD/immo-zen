# Extension de navigateur « Immo-Zen : ajout d'annonces »

Dossier `extension/` (Manifest V3, Chrome et Edge). Elle permet d'ajouter un bien en prospection à partir d'une annonce, y compris sur les portails qui refusent la lecture par le serveur (SeLoger, Leboncoin…), parce que la page est lue **dans le navigateur de l'utilisateur**, comme lors d'une visite normale.

## Fonctionnement

1. **Lien collé dans l'application** (Prospection › Ajouter depuis une annonce, ou « Remplir depuis l'annonce » sur la fiche) : l'application voit que l'extension est installée (`data-immozen-extension` posé sur la page par `bridge.js`) et lui demande la lecture (`window.postMessage` → `bridge.js` → `background.js`). L'extension ouvre l'annonce dans un onglet en arrière-plan, attend que le contenu soit chargé, en extrait le titre, le JSON-LD, les balises de description et le texte visible, puis referme l'onglet. Si le portail affiche une vérification anti-robot, l'onglet est montré à l'utilisateur, qui la fait lui-même (2 minutes au plus), puis la lecture reprend.
2. **Bouton de l'extension** sur la page d'une annonce : la page affichée est envoyée à Immo-Zen. Le format est le même que celui du favori « Envoyer à Immo-Zen » (`src/domain/listingHandoff.ts`).
3. **Site non couvert** par les autorisations de l'extension (agences, petits sites) : l'application fait lire le lien par la fonction serveur `annonce`, comme sans extension.

L'extrait est analysé dans l'application (`parseListing`), avec la lecture assistée (IA) si des informations clés manquent. L'extension ne conserve rien et n'envoie rien ailleurs qu'à Immo-Zen.

Fichiers :
- `extension/manifest.json` : autorisations `scripting` et `activeTab`, sites des portails et réseaux d'agences (`host_permissions`), pont injecté seulement sur `immo-zen.fr/app`.
- `extension/background.js` : ouverture de l'onglet, extraction, bouton.
- `extension/bridge.js` : pont avec l'application, qui n'accepte que les messages de la page elle-même.
- `src/domain/extensionBridge.ts` : côté application. `EXTENSION_STORE_URL` sert à afficher le lien d'installation une fois l'extension publiée.

Pour ajouter un portail, ajoutez son domaine dans `host_permissions` et augmentez `version`. Toute nouvelle autorisation repasse par l'examen du store et doit être acceptée par les utilisateurs.

## Tester

```bash
npm run build
CHROMIUM_PATH=/usr/bin/google-chrome npm run test:extension
```

Le test charge l'extension dans Chrome for Testing ou Chromium. Chrome « grand public » n'accepte plus `--load-extension`. Le test colle le lien d'une fausse annonce servie localement, puis vérifie la fiche remplie et l'onglet refermé.

À la main : `chrome://extensions` › Mode développeur › Charger l'extension non empaquetée › dossier `extension/`.

## Publier

Paquet : `npm run extension` → `dist/immo-zen-extension-<version>.zip`.

### Chrome Web Store

1. Créez le compte développeur sur https://chrome.google.com/webstore/devconsole (frais d'inscription uniques de 5 $). Utilisez de préférence le compte immozen.app@gmail.com.
2. Cliquez sur « Nouvel élément » et envoyez le .zip.
3. Remplissez la fiche :
   - **Description** : « Ajoutez en un clic une annonce immobilière (SeLoger, Leboncoin, Bien'ici, PAP, réseaux d'agences…) à votre prospection Immo-Zen. Collez le lien dans Immo-Zen, ou cliquez sur le bouton de l'extension sur la page de l'annonce : prix, surface, pièces, adresse, DPE, charges et taxe foncière sont repris dans une nouvelle fiche. L'annonce est lue dans votre navigateur ; rien n'est conservé ni transmis à des tiers. Nécessite un compte Immo-Zen (immo-zen.fr). »
   - **Catégorie** : Productivité. **Langue** : français.
   - **Icône** : `extension/icons/icone-128.png`. **Captures** : au moins une en 1280×800.
4. Onglet **Pratiques de confidentialité** :
   - Objectif unique : « Transmettre à l'application Immo-Zen le contenu d'une annonce immobilière choisie par l'utilisateur, pour créer la fiche du bien. »
   - `activeTab` : « Lire la page de l'annonce affichée quand l'utilisateur clique sur le bouton de l'extension. »
   - `scripting` : « Extraire le titre, les données descriptives et le texte de la page de l'annonce. »
   - Autorisations d'hôte : « Ouvrir et lire, à la demande de l'utilisateur, l'annonce dont il a collé le lien dans Immo-Zen, sur les portails immobiliers listés. »
   - Code distant : non.
   - Données collectées : « Contenu du site Web », uniquement transmis à Immo-Zen à la demande de l'utilisateur. Cochez les trois attestations (pas de vente, pas d'usage sans rapport, pas de crédit).
   - Règles de confidentialité : https://immo-zen.fr/mentions-legales.html#confidentialite
5. Envoyez pour examen. Comptez quelques jours ouvrés, plus longtemps si l'examen porte sur les autorisations d'hôte.

### Microsoft Edge Add-ons

Créez un compte sur https://partner.microsoft.com/dashboard/microsoftedge (gratuit), envoyez le même .zip et reprenez les mêmes textes.

### Après publication

Renseignez `EXTENSION_STORE_URL` dans `src/domain/extensionBridge.ts` avec l'adresse de la fiche Chrome Web Store. Le lien « Installer l'extension » apparaît alors dans « Ajouter depuis une annonce ».
