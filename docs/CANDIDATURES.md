# Candidatures des locataires par lien

Le bailleur crée un **lien de candidature** pour un logement et le colle dans son annonce. Le candidat, sans compte, remplit un formulaire et dépose ses justificatifs ; le bailleur compare les dossiers dans *Mes biens → Candidatures* et **génère le bail en un clic** à partir des réponses.

## Déroulé

1. **Lien** (*Mes biens → Candidatures → Créer un lien*) : bien, titre affiché, location vide ou meublée, loyer hors charges, provision sur charges, dépôt de garantie (plafond légal contrôlé : un mois de loyer en vide, deux en meublé), date de disponibilité, nombre de colocataires (1 à 6), message aux candidats. Le lien (`#/candidater?lien=…`, jeton aléatoire de 256 bits) se copie, se ferme, se rouvre ou se supprime.
2. **Formulaire** (candidat) : pour chaque candidat ou colocataire, prénom, nom, e-mail, téléphone, adresse, situation professionnelle, employeur, revenus nets **mensuels ou annuels** ; jusqu'à deux **garants** par candidat (personne physique avec les mêmes informations, adresse obligatoire pour l'acte de cautionnement, ou garantie **Visale** avec son numéro de visa) ; date d'entrée souhaitée et message. Plusieurs justificatifs par personne : PDF, JPEG, PNG, WebP ou HEIC, **20 Mo au plus par document**.
3. **Envoi** : la fonction serveur `candidature` contrôle les réponses, crée le dossier (« envoi en cours ») et renvoie un lien d'envoi signé par fichier ; le navigateur dépose chaque fichier directement dans le stockage privé `documents` (dossier `<bailleur>/candidatures/<dossier>/`), puis confirme. Le serveur vérifie la présence et la taille de chaque fichier, passe le dossier à « à étudier », prévient le bailleur par e-mail et envoie un accusé de réception à chaque candidat.
4. **Étude** (bailleur) : revenus mensuels des candidats, taux d'effort (loyer charges comprises ÷ revenus), garants, justificatifs à ouvrir (lien de 60 secondes) ou à supprimer, décision (retenir, refuser, remettre à l'étude), suppression du dossier.
5. **Bail en un clic** : *Générer le bail* crée les locataires (nom, prénom, e-mail, téléphone, situation et revenus en note ; une fiche existante avec la même adresse e-mail est réutilisée), le bail (bien, loyer, charges, dépôt, meublé ou vide, début à la date d'entrée souhaitée ou de disponibilité, bailleur repris des paramètres) avec la mention des garants dans le contrat, passe le dossier à « retenue » et ouvre le contrat de bail, prêt à relire puis à envoyer en signature électronique.

## Conformité

- **Pièces demandées** : uniquement celles du décret n° 2015-1437 du 5 novembre 2015 (identité, domicile, activité, ressources ; visa Visale). Le formulaire exige une pièce d'identité et un justificatif de ressources par candidat et par garant, et rappelle les pièces interdites (relevés bancaires, carte Vitale, photo, livret de famille, casier judiciaire…). La base refuse toute autre catégorie.
- **Données** : finalité affichée au candidat, case d'attestation et d'information (texte conservé avec le dossier). Le bailleur lit les réponses mais ne peut pas les modifier ; l'adresse IP et le jeton d'envoi ne lui sont pas lisibles.
- **Conservation** (référentiel CNIL de la gestion locative) : un dossier non retenu est supprimé **3 mois après son dépôt**, justificatifs compris (fonction `iz_purge_applications`, appelée chaque jour par la tâche `daily` ; les fichiers passent par la file `storage_deletions`). Un envoi abandonné est supprimé après un jour. Un dossier retenu est conservé avec le bail ; le bailleur peut supprimer à tout moment une pièce superflue ou tout le dossier (droit à l'effacement).
- **Abus** : 5 dossiers par heure et par adresse IP, 300 par lien, champ piège pour les robots, 2 heures pour terminer l'envoi des fichiers.

## Mise en service

1. Exécuter `supabase/migrations/20261214000100_candidatures.sql` (annulation : `supabase/rollback/20261214000100_candidatures.down.sql`).
2. Déployer la fonction `candidature` (workflow « Fonctions serveur Supabase », ou `supabase functions deploy candidature --no-verify-jwt`) et redéployer `daily` (purge quotidienne).
3. Secrets utilisés : `APP_URL`, `EMAIL_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM` (déjà en place). Sans envoi d'e-mails, les dossiers arrivent quand même dans l'application.

## Code

- `supabase/functions/_shared/candidature.ts` : catalogue des pièces, contrôles du formulaire, déroulé du dépôt (partagé par la fonction serveur, le mode démonstration, le formulaire et les tests).
- `supabase/functions/candidature/index.ts` : fonction serveur (rôle service).
- `src/data/candidatures.ts`, `src/pages/applications/*` : écrans ; `src/domain/applicationLease.ts` : bail tiré de la candidature.
- Tests : `tests/candidature.test.ts`, `supabase/tests/99k_candidatures.test.sql`, étape « candidatures » de `tests/e2e/run.ts`.
