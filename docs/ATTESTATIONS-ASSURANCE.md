# Attestations d’assurance des locataires par lien

Le locataire doit être assuré contre les risques locatifs et en justifier à la remise des clés puis chaque année à la demande du bailleur (loi n° 89-462 du 6 juillet 1989, art. 7 g). Le bailleur **demande l’attestation en un clic** ; le locataire la **dépose avec un lien personnel, sans créer de compte** ; elle est **rangée dans les documents**, avec le bien, le bail et le locataire.

## Déroulé

1. **Demande** (bailleur) : *Locataires et baux → Locataires*, action « Demander l’attestation d’assurance » sur un locataire (bail en cours), ou « Demander les attestations d’assurance manquantes » pour tous les titulaires de baux en cours sans attestation à jour ; ou fiche du bail → *Titulaires*. Un e-mail part au locataire (objet « Votre attestation d’assurance habitation », réponse à l’adresse du bailleur) avec le lien `#/assurance?jeton=…` (jeton aléatoire de 256 bits), valable 60 jours. Le lien s’affiche aussi au bailleur pour le transmettre lui-même (SMS, messagerie), indispensable si le locataire n’a pas d’e-mail. Une nouvelle demande alors qu’une autre est en attente renvoie l’e-mail avec le même lien.
2. **Rappels automatiques** : sans dépôt, deux rappels partent à 7 jours d’intervalle (tâche `iz_insurance_followups`, chaque jour à 8 h 15 via pg_cron), tant que le lien est valable, que le bail court et que le locataire n’est pas parti. Le bailleur peut couper les rappels ou annuler la demande (le lien ne fonctionne plus).
3. **Dépôt** (locataire, sans compte) : la page affiche le logement et le bailleur ; le locataire choisit un PDF ou une photo (PDF, JPEG, PNG, WebP, HEIC, 20 Mo au plus) et, s’il la connaît, la date de fin de validité. La fonction serveur `assurance` renvoie un lien d’envoi signé ; le fichier va directement dans le stockage privé `documents` (dossier `<bailleur>/assurance/<demande>/`) ; le serveur vérifie sa présence et sa taille, crée le document (catégorie « assurance », bien, bail et locataire renseignés, titre « Attestation d’assurance habitation – Prénom Nom (jusqu’au …) »), clôt la demande et prévient le bailleur par e-mail. Le lien rouvert indique « Attestation déjà reçue » et permet d’en envoyer une autre (nouvelle année, erreur de fichier).
4. **Suivi** : colonne *Assurance* dans la liste des locataires et ligne sous chaque titulaire du bail : « à demander », « demandée », « à jour », « à renouveler » (30 jours avant la fin), « expirée ». Sans date déclarée, une attestation est réputée valable un an après son ajout. Une attestation ajoutée à la main dans *Documents* (catégorie Assurance, locataire renseigné) clôt aussi la demande en attente.

## Sécurité

- Le bailleur ne crée une demande que par `iz_request_insurance` (bail et locataire à lui, locataire titulaire du bail, 50 demandes par jour) ; il lit ses demandes, les annule, coupe les rappels ou les supprime, sans voir le jeton d’envoi.
- Le locataire n’a accès qu’à sa demande (jeton du lien) : il ne voit ni les documents du bailleur ni ceux des autres locataires. Le jeton d’envoi du fichier est à usage unique et expire après 2 heures.
- Si l’espace de documents de la formule du bailleur est plein, le fichier est retiré et le locataire est invité à envoyer l’attestation directement.

## Mise en service

1. Exécuter `supabase/migrations/20261219000200_attestations_assurance.sql` (annulation : `supabase/rollback/20261219000200_attestations_assurance.down.sql`). La migration planifie les rappels si pg_cron est installé.
2. Déployer la fonction `assurance` (workflow « Fonctions serveur Supabase », ou `supabase functions deploy assurance --no-verify-jwt`).
3. Secrets utilisés : `APP_URL`, `EMAIL_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM` (déjà en place). Les e-mails de demande et de rappel passent par la file d’e-mails (tâche `daily`).

## Code

- `supabase/functions/_shared/assurance.ts` : contrôles et déroulé du dépôt (partagé par la fonction serveur, le mode démonstration, la page de dépôt et les tests).
- `supabase/functions/assurance/index.ts` : fonction serveur (rôle service).
- `src/data/assurance.ts`, `src/domain/insurance.ts` (état par locataire), `src/pages/rental/Insurance.tsx` (demande, état), `src/pages/InsuranceUpload.tsx` (page de dépôt).
- Tests : `tests/assurance.test.ts`, `supabase/tests/99m_assurance.test.sql`, étape « attestation d’assurance » de `tests/e2e/run.ts`.
