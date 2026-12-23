# Sécurité

## Isolation des données

- RLS activé sur toutes les tables Immo-Zen ; politique `user_id = auth.uid()` en lecture et en écriture. Accès anonyme révoqué.
- Clés étrangères composites `(id, user_id)` : impossible de rattacher un scénario, une tâche, un échange ou une agence à un objet d'un autre compte, même en connaissant son identifiant.
- Le propriétaire d'une ligne ne peut pas être modifié (déclencheur).
- L'historique système (création, changement de statut, acquisition, reprise) n'est écrit que par le serveur ; l'utilisateur ne peut ajouter ou supprimer que ses échanges et notes ; aucune modification d'historique.
- Sauvegarde et fonction de reprise dans le schéma `immozen_backup`, inaccessible aux rôles de l'API.
- Les prospects commerciaux de la plateforme (lot 3) seront dans une table séparée, réservée aux administrateurs ; aucun accès administrateur aux données privées des abonnés par défaut.

Vérifié par `npm run test:db` avec deux comptes (lecture, modification, suppression, création au nom d'autrui, rattachement croisé, accès anonyme).

## Gestion locative (lot 2)

- Toutes les tables locatives sont isolées par utilisateur (RLS + clés étrangères composites), vérifié avec deux comptes.
- Quittances et file d'e-mails : lecture seule pour l'utilisateur ; écriture uniquement par des fonctions serveur qui vérifient la propriété et les règles (période intégralement réglée, pas de doublon).
- Journal des tâches et file de suppression de fichiers : aucun accès utilisateur.
- Documents : bucket privé, chemin imposé `<id utilisateur>/<id document>/<fichier>` (vérifié par la base et par les politiques du stockage), 20 Mo maximum, types limités (PDF, images, Word, Excel, texte), accès par lien signé de 60 secondes. La suppression d'une fiche met le fichier en file de suppression côté serveur.
- Fonction serveur : appel authentifié par un jeton (`CRON_SECRET`) stocké dans le coffre Supabase ; clé `service_role` uniquement côté serveur ; aucun envoi sans `EMAIL_ENABLED=true` ; journaux sans adresse e-mail ni contenu.

## Plateforme (lot 3)

- Abonnements écrits uniquement par le serveur (webhook Stripe signé, clé service_role) ou par un administrateur via des fonctions journalisées ; un utilisateur ne peut ni s'attribuer un abonnement ni se nommer administrateur (testé).
- Administrateurs désignés en SQL uniquement (table `admins`, aucun droit d'écriture par l'API).
- Les administrateurs voient e-mail, dates et état d'abonnement des comptes, jamais leurs biens, baux, locataires ou documents. Exception : résumé chiffré, si l'abonné a autorisé l'accès support (31 jours au plus), chaque consultation étant journalisée.
- Contrôle d'accès par abonnement : politiques RLS restrictives sur les écritures, désactivées tant que `app_config.enforce_subscription` est faux.
- Invitations par Supabase Auth : l'invité choisit son mot de passe, aucun mot de passe n'est envoyé.
- Secrets Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) uniquement dans les secrets des fonctions ; le navigateur ne voit jamais de carte bancaire (Stripe Checkout).

## Services externes appelés par le navigateur

- Saisie automatique des adresses : `data.geopf.fr` (IGN) et `geo.api.gouv.fr`, services publics sans compte. Seul le texte de l'adresse ou le code postal saisi est envoyé, sans identifiant de compte.

## Assistant

- L'aide intégrée fonctionne entièrement dans le navigateur.
- Assistant IA (fonction `assistant`, `_shared/assistantAgent.ts`) : la clé d'API reste un secret de la fonction serveur ; le navigateur n'appelle jamais l'API Claude.
- Lecture seule : les données du compte sont lues par un client Supabase créé avec le jeton de l'utilisateur (clé anonyme + `Authorization`), donc soumis aux règles RLS ; colonnes limitées (`TABLE_COLUMNS`) : ni e-mail, ni téléphone, ni chemin de fichier, ni contenu de document. Seuls les extraits utiles à la question sont transmis au modèle.
- Aucune écriture côté serveur : les outils `preparer_*` (projet d'achat, dépense, paiement, démarche) renvoient des propositions ; l'application les enregistre seulement après le clic de l'utilisateur, par les mêmes appels (et contrôles) qu'une saisie à la main. Un identifiant de bien proposé par le modèle n'est retenu que s'il fait partie des biens détenus du compte ; de même pour un bail. Les boutons sous une réponse ne mènent qu'aux écrans d'une liste fermée (`_shared/assistantScreens.ts`).
- `lire_annonce` passe par la fonction `annonce` (protections contre l'accès au réseau interne, lien http(s) public seulement).
- Injection de consignes : les consignes du modèle traitent les contenus renvoyés par les outils (notes, libellés, texte d'annonce) comme des données ; l'absence d'outil d'écriture limite l'effet d'une injection à une réponse erronée, que l'utilisateur voit avant toute validation.
- Quota quotidien par compte selon la formule (`assistant_usage`, `_shared/assistantQuota.ts`), non modifiable par l'utilisateur, partagé avec la lecture d'annonces et de justificatifs ; nombre d'appels au modèle borné à 6 par question.
- Prestataire : Anthropic (API commerciale), mentionné dans la politique de confidentialité ; les données transmises ne servent pas à l'entraînement des modèles.

## Secrets

- Le frontend ne contient que l'URL et la clé **publique** du projet. Le build échoue si la clé fournie est une clé `service_role` ou `sb_secret_`.
- Aucun secret dans le dépôt ; `.env` ignoré par git. Les secrets serveur (Stripe, e-mail) iront dans les secrets des Edge Functions (lots 2-3).

## Comptes

- Mots de passe gérés par Supabase Auth ; jamais transmis ni affichés par l'application. Réinitialisation par lien e-mail (PKCE).
- À configurer dans Supabase : longueur minimale 10, confirmation d'e-mail, protection contre les mots de passe divulgués, limitation de débit (Auth → Rate limits), URL de redirection limitées au domaine de l'application.

## Double authentification (administration)

- Application de codes (TOTP, comprise dans l'offre gratuite de Supabase). Réglage dans « Mon compte », onglet « Sécurité » : activer, ajouter un appareil de secours, suspendre, réactiver, retirer.
- Dès qu'un appareil est enregistré, `iz_is_admin()` et `iz_require_admin()` exigent une session validée par un code (`aal2`) : toutes les règles et fonctions d'administration en dépendent, l'écran n'est qu'une commodité.
- Suspendre demande un code de moins de 10 minutes ; réactiver n'en demande pas. Les deux sont inscrits au journal d'administration.
- Valider un code déconnecte les autres sessions du compte qui n'en ont pas validé (comportement de Supabase).
- Téléphone perdu sans appareil de secours : dans Supabase → SQL Editor, `delete from auth.mfa_factors where user_id = '…';`, puis enregistrer un nouvel appareil.
- Nouvelle fonction d'administration : passer par ces deux fonctions, jamais par une lecture directe de la table `admins`.

## Plafonds d'envoi

50 relances de loyer et 40 demandes de signature par compte et par jour (`iz_take_mail_quota`, heure de Paris). Une relance ne part qu'aux locataires du bail.

## Entrées

Validation côté client (formulaires, simulateur, import) **et** côté serveur (contraintes SQL : longueurs, formats e-mail et URL, valeurs positives, statuts autorisés). Les exports CSV neutralisent les formules (`=`, `+`, `-`, `@`). L'import JSON est validé, limité à 20 Mo, et crée de nouveaux identifiants.

## Appareil

- Copie des données en lecture hors connexion dans le stockage du navigateur, effacée à la déconnexion (ainsi que le stockage de session). Le service worker ne stocke aucune donnée privée.
- Les journaux du navigateur ne contiennent pas de données personnelles émises volontairement par l'application.

## Points à traiter avant la production

- Désactiver la création de compte libre lorsque l'abonnement existera (lot 3), ou la conserver en connaissance de cause.
- Mettre en place la sauvegarde chiffrée de chaque nuit (voir [SAUVEGARDES](SAUVEGARDES.md)).
