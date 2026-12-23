#!/usr/bin/env bash
# Immo-Zen – sauvegarde complète et chiffrée : base de données (données, comptes) et fichiers déposés.
# Produit immo-zen-<date>.tar.gpg dans le dossier indiqué. Rien n'est écrit en clair hors du dossier temporaire, effacé à la fin.
# Usage : SAUVEGARDE_DB_URL=… SAUVEGARDE_PHRASE=… [SUPABASE_URL=… SUPABASE_SERVICE_KEY=…] sauvegarder.sh <dossier>
set -euo pipefail
sortie="${1:?dossier de sortie manquant}"
: "${SAUVEGARDE_DB_URL:?adresse de connexion à la base manquante}" "${SAUVEGARDE_PHRASE:?phrase de chiffrement manquante}"
if [[ ${#SAUVEGARDE_PHRASE} -lt 20 ]]; then echo "Phrase de chiffrement trop courte : 20 caractères au moins." >&2; exit 1; fi
ici="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$sortie" "$tmp/s/fichiers"
sql() { psql -X -q -v ON_ERROR_STOP=1 -At -d "$SAUVEGARDE_DB_URL" "$@"; }

echo "→ base de données"
sql -f "$ici/comptes.sql" > "$tmp/s/comptes-avant.txt"
schemas=(); while read -r s; do schemas+=("--schema=$s"); done < <(sql -c "select nspname from pg_namespace where nspname in ('public', 'auth', 'storage', 'immozen_backup') order by 1")
pg_dump -d "$SAUVEGARDE_DB_URL" --format=custom --no-owner "${schemas[@]}" --file="$tmp/s/base.dump"
sql -f "$ici/comptes.sql" > "$tmp/s/comptes-apres.txt"
# tâches planifiées (hors de portée d'une copie de schéma) : pour les recréer à la main
if [[ -n "$(sql -c "select to_regclass('cron.job')")" ]]; then sql -c "select jobname || ' | ' || schedule || ' | ' || command from cron.job order by 1" > "$tmp/s/taches-planifiees.txt"; fi

echo "→ fichiers déposés"
n=0
while IFS=$'\t' read -r casier nom chemin; do
  [[ -n "$casier" ]] || continue
  : "${SUPABASE_URL:?adresse du projet Supabase manquante}" "${SUPABASE_SERVICE_KEY:?clé de service manquante}"
  n=$((n + 1))
  # nom de fichier neutre dans l'archive, correspondance dans index.tsv
  printf '%s\t%s\t%s\n' "$n" "$casier" "$nom" >> "$tmp/s/fichiers/index.tsv"
  curl -fsS --retry 3 --max-time 120 -o "$tmp/s/fichiers/$n" -H @- "${SUPABASE_URL%/}/storage/v1/object/$chemin" \
    <<< "$(printf 'Authorization: Bearer %s\napikey: %s' "$SUPABASE_SERVICE_KEY" "$SUPABASE_SERVICE_KEY")"
done < <(sql -F $'\t' -f "$ici/fichiers.sql")
echo "  $n fichier(s)"

echo "→ chiffrement"
nom="immo-zen-$(date -u +%Y-%m-%d).tar.gpg"
tar -C "$tmp/s" -cf - . | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 \
  --output "$sortie/$nom" 3<<< "$SAUVEGARDE_PHRASE"
echo "  $nom ($(du -h "$sortie/$nom" | cut -f1))"
