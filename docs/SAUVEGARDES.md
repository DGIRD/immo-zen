# Sauvegardes

Chaque nuit, une copie complète est faite, chiffrée, puis **restaurée pour essai** dans une base jetable. Si une étape échoue, GitHub envoie un e-mail au propriétaire du dépôt.

- Contenu : schémas `public`, `auth` (comptes), `storage` (liste des fichiers) et `immozen_backup`, liste des tâches planifiées, et les fichiers déposés (baux, justificatifs).
- Non compris : secrets des fonctions serveur, coffre Supabase (Vault), réglages du projet Supabase, code (déjà dans ce dépôt).
- Chiffrement : AES-256 (gpg), avec une phrase connue du seul propriétaire. **Sans elle, la sauvegarde est illisible** : gardez-la dans votre gestionnaire de mots de passe, pas seulement dans GitHub.
- Rangement : « Releases » d'un dépôt GitHub **privé**. Jamais dans ce dépôt, qui est public ; le traitement refuse d'ailleurs de tourner dans un dépôt public.
- Durée : 30 derniers jours, puis la sauvegarde du 1er de chaque mois pendant un an.
- Coût : 0 € (offre gratuite de GitHub).

## Mise en place

1. Créer un dépôt privé (ex. `immo-zen-sauvegardes`) et y copier `scripts/sauvegarde/*.sh` et `*.sql` à la racine, `scripts/sauvegarde/sauvegarde.yml` dans `.github/workflows/`.
2. Dans ce dépôt privé, Settings → Secrets and variables → Actions → *New repository secret* :
   - `SAUVEGARDE_DB_URL` : Supabase → **Connect** → *Session pooler* (port 5432), avec le mot de passe de la base. L'adresse directe ne fonctionne pas depuis GitHub (IPv6 seulement).
   - `SUPABASE_SERVICE_KEY` : Supabase → Project Settings → API Keys, clé secrète (lecture des fichiers déposés).
   - `SAUVEGARDE_PHRASE` : phrase de 20 caractères au moins, générée par votre gestionnaire de mots de passe.
3. Actions → « Sauvegarde Immo-Zen » → *Run workflow*, puis vérifier « Restauration vérifiée » dans le compte rendu.

## Restaurer

1. Télécharger `immo-zen-AAAA-MM-JJ.tar.gpg` depuis les Releases du dépôt privé, puis : `gpg --decrypt immo-zen-….tar.gpg | tar -x` (la phrase est demandée).
2. Une table ou quelques lignes effacées par erreur : recharger `base.dump` dans une base locale (`verifier.sh` montre les étapes) et recopier ce qui manque.
3. Projet entier perdu : nouveau projet Supabase, migrations de `supabase/migrations/`, puis données (`pg_restore --data-only --schema=auth`, puis `--schema=public`), fichiers renvoyés d'après `fichiers/index.tsv`, tâches de `taches-planifiees.txt`, secrets et fonctions (voir [DEPLOIEMENT](DEPLOIEMENT.md)). Ce cas complet n'a pas encore été répété sur un vrai projet Supabase.
