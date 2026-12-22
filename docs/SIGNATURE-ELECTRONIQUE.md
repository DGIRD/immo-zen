# Signature électronique des baux

Signature électronique **simple** (règlement (UE) n° 910/2014 « eIDAS », articles 1366 et 1367 du Code civil), réalisée entièrement dans Immo-Zen, sans prestataire payant.

## Déroulé

1. **Signature du bailleur** : enregistrée une fois dans *Paramètres → Ma signature* (dessinée au doigt ou à la souris, ou image importée), réutilisée pour chaque bail.
2. **Envoi** : depuis *Contrat de bail → Signer et envoyer pour signature électronique*. Le contrat est généré dans sa version électronique (sans date ni mention manuscrite), le bailleur le signe immédiatement depuis son compte connecté, et chaque locataire reçoit par e-mail un lien personnel valable 30 jours.
3. **Locataire** (sans compte) : il ouvre le lien, lit le bail (PDF), reçoit un code à usage unique par e-mail (10 minutes, 5 essais, 5 codes par heure), coche l'acceptation et signe dans le cadre.
4. **Scellement** : à la dernière signature, la fonction serveur vérifie l'empreinte SHA-256 du document soumis, appose chaque signature dans son cadre avec la mention « Signé électroniquement le JJ/MM/AAAA à HH:MM:SS (heure de Paris) », ajoute le **dossier de preuve** (signataires, mode d'identification, date et heure, adresse IP, navigateur, journal des événements), range le bail signé dans les documents du bail (partagé dans l'espace locataire) et l'envoie à chacun par e-mail avec son empreinte SHA-256.
5. **Suivi** : *Mes biens → Signatures* (et le contrat du bail) : état de chaque signataire, journal horodaté, relance (nouveau lien, l'ancien est désactivé), annulation, ouverture du bail signé.

Les dates et heures sont toujours celles du serveur, jamais celles de l'appareil du signataire.

## Valeur juridique et limite

Une signature simple est valable pour un bail d'habitation, mais seule la signature **qualifiée** est présumée fiable (Cass. 3e civ., 5 mars 2026, n° 24-21.034) : si un locataire conteste avoir signé, c'est au bailleur de prouver la fiabilité du procédé, d'où le dossier de preuve. Une option de signature qualifiée par un prestataire (par exemple DocuSeal, environ 2 $ par signature) pourra s'ajouter plus tard. L'état des lieux se fait toujours sur place ; les annexes (notice, diagnostics, inventaire) restent à remettre au locataire.

## Mise en service

1. Exécuter `supabase/migrations/20261213000100_signature_electronique.sql` (annulation : `supabase/rollback/20261213000100_signature_electronique.down.sql`).
2. Déployer la fonction `signature` (workflow « Fonctions serveur Supabase », ou `supabase functions deploy signature --no-verify-jwt`). Elle vérifie elle-même la session du bailleur ; le locataire l'appelle avec le jeton de son lien.
3. Secrets utilisés : `APP_URL`, `EMAIL_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM` (déjà en place pour les quittances). Sans envoi d'e-mails actif, le bailleur peut transmettre les liens lui-même, mais le locataire ne peut pas recevoir de code et ne peut donc pas signer.

## Code

- `supabase/functions/_shared/esign.ts` : déroulé de la procédure (partagé par la fonction serveur, le mode démonstration et les tests).
- `supabase/functions/_shared/esignPdf.ts` : apposition des signatures et dossier de preuve.
- `supabase/functions/signature/index.ts` : fonction serveur (rôle service).
- `src/data/esign.ts`, `src/pages/esign/*`, `src/pages/SignLease.tsx`, `src/ui/SignaturePad.tsx` : écrans.
- Tests : `tests/esign.test.ts`, `supabase/tests/99j_signature.test.sql`, étape « signature électronique du bail » de `tests/e2e/run.ts`.

## Documents de création de SCI (22/12/2026)

- Statuts types (hors apport d'immeuble, qui passe chez le notaire), pouvoir des gérants et déclarations de non-condamnation se signent électroniquement depuis « Créer une SCI » (bouton « Signer électroniquement » à côté de chaque pièce, et à l'étape « Signature des statuts »).
- Le titulaire du compte choisit s'il est l'un des signataires : il signe alors tout de suite avec « Ma signature ». Les autres reçoivent un lien personnel, puis un code par e-mail. S'il est seul à signer, le document est scellé aussitôt.
- Version « électronique » des documents : seul le paragraphe de signature change (pas de date ni de mention manuscrite, la date et l'heure figurent sous chaque signature). Pour les statuts, ce paragraphe est à faire valider par l'avocat.
- Pour les statuts, la création de SCI doit être payée, comme pour le téléchargement.
- Document signé : rangé dans les documents (catégorie « autre », non partagé), ajouté comme pièce du dossier, et e-mail « [Trace SCI] » à contact@immo-zen.fr (déclencheur `iz_sign_sci_trace`).
- Fonction `signature` : action `create_doc`. Colonnes `sign_requests.kind`, `sci_dossier_id`, `doc_key` ; rôle `signataire`. Migration `20261222000300_signature_sci.sql`.

## Documents de la création de SCI, présentation des actes signés en ligne (22/12/2026)

Statuts, pouvoir et déclaration du gérant reprennent la présentation des actes signés en ligne chez les legaltechs :
- « Fait à [lieu], le » suivi de la date de la dernière signature, inscrite automatiquement à la finalisation (bloc `signdate`, `SignBox.date`) ;
- mention imprimée en gras sous chaque cadre (`sign.mentions`) : « Bon pour acceptation des présents statuts » (et « des fonctions de gérant » pour un associé gérant), « Bon pour acceptation des fonctions de gérant » (gérant non associé), « Bon pour renonciation à la qualité d'associé » (conjoint), « Bon pour pouvoir » ;
- paraphe (initiales) de chaque signataire en bas de chaque page du document (`SignBox.initials`, `initialsOf`), hors dossier de preuve ;
- date et heure de chaque signature sous celle-ci, dossier de preuve en fin de PDF (inchangé).

Ce que la signature interne ne reproduit pas : le cachet électronique d'un prestataire (certificat Yousign/Youtrust intégré au PDF, vérifiable dans Acrobat). Il demande un certificat de cachet délivré par une autorité de certification, ou un prestataire de signature payant. Texte des mentions à faire valider par l'avocat.
