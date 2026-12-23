#!/usr/bin/env bash
# Essai de restauration : déchiffre la sauvegarde, la recharge dans une base VIDE et jetable, compare le nombre de lignes de chaque table et la présence des fichiers.
# Usage : SAUVEGARDE_PHRASE=… ESSAI_DB_URL=… verifier.sh <sauvegarde.tar.gpg>
# Ne jamais viser la base de production : les schémas public, auth et storage de la base d'essai sont effacés.
set -euo pipefail
archive="${1:?sauvegarde manquante}"
: "${ESSAI_DB_URL:?base d’essai manquante}" "${SAUVEGARDE_PHRASE:?phrase de chiffrement manquante}"
if [[ "$ESSAI_DB_URL" == *supabase.co* ]]; then echo "Refusé : l’essai se fait sur une base jetable, jamais sur Supabase." >&2; exit 1; fi
ici="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$archive" 3<<< "$SAUVEGARDE_PHRASE" | tar -C "$tmp" -xf -

psql -X -q -v ON_ERROR_STOP=1 -d "$ESSAI_DB_URL" <<'SQL' >/dev/null
set client_min_messages = warning;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
drop schema if exists public, auth, storage, immozen_backup cascade;
create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create extension if not exists "uuid-ossp" schema extensions;
SQL
# la copie ne contient pas toujours « create schema public » (selon la version de PostgreSQL)
pg_restore --list "$tmp/base.dump" > "$tmp/sommaire.txt"
grep -q ' SCHEMA - public ' "$tmp/sommaire.txt" || psql -X -q -d "$ESSAI_DB_URL" -c 'create schema public'
pg_restore -d "$ESSAI_DB_URL" --no-owner --no-privileges --exit-on-error "$tmp/base.dump"
psql -X -q -v ON_ERROR_STOP=1 -At -d "$ESSAI_DB_URL" -f "$ici/comptes.sql" > "$tmp/restaure.txt"

# chaque table doit avoir retrouvé ses lignes (des lignes ont pu être écrites pendant la copie : entre « avant » et « après »)
awk '
  FILENAME == ARGV[1] { avant[$1] = $2; next }
  FILENAME == ARGV[2] { apres[$1] = $2; next }
  { vu[$1] = $2; total += $2 }
  END {
    for (t in avant) if (t in apres) {
      n++; min = avant[t] < apres[t] ? avant[t] : apres[t]; max = avant[t] < apres[t] ? apres[t] : avant[t]
      if (!(t in vu) || vu[t] + 0 < min + 0 || vu[t] + 0 > max + 0) { print "ÉCART " t " : " vu[t] " ligne(s) au lieu de " avant[t]; ko = 1 }
    }
    if (n < 5 || total < 1) { print "Sauvegarde vide ou incomplète."; ko = 1 }
    if (ko) exit 1
    print "Restauration vérifiée : " n " tables, " total " lignes."
  }' "$tmp/comptes-avant.txt" "$tmp/comptes-apres.txt" "$tmp/restaure.txt"
n=0
if [[ -f "$tmp/fichiers/index.tsv" ]]; then
  while IFS=$'\t' read -r id casier nom; do
    [[ -s "$tmp/fichiers/$id" ]] || { echo "Fichier manquant dans la sauvegarde (casier $casier, n° $id)." >&2; exit 1; }
    n=$((n + 1))
  done < "$tmp/fichiers/index.tsv"
fi
echo "Fichiers vérifiés : $n."
