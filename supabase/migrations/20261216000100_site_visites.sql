-- Mesure d'audience du site vitrine, sans cookie ni identifiant (exemptée de consentement, recommandations CNIL) :
-- une ligne par page vue, avec la page, le site d'origine (domaine seul) et les paramètres UTM. Aucune adresse IP,
-- aucun identifiant de visiteur, aucun stockage dans le navigateur. Écriture uniquement via iz_track_visit.
create table if not exists public.site_visits (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  path text not null,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  device text check (device in ('mobile', 'desktop'))
);
create index if not exists site_visits_created_at_idx on public.site_visits (created_at);
alter table public.site_visits enable row level security;
-- Aucune politique : ni lecture ni écriture directe pour anon/authenticated ; lecture par le service (administration).

create or replace function public.iz_track_visit(
  p_path text, p_referrer text default null, p_utm_source text default null, p_utm_medium text default null,
  p_utm_campaign text default null, p_utm_content text default null, p_device text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  clean_path text := left(split_part(coalesce(p_path, '/'), '?', 1), 200);
begin
  if clean_path !~ '^/' then return; end if;
  insert into public.site_visits (path, referrer_host, utm_source, utm_medium, utm_campaign, utm_content, device)
  values (
    clean_path,
    nullif(left(lower(regexp_replace(coalesce(p_referrer, ''), '^www\.', '')), 100), ''),
    nullif(left(p_utm_source, 60), ''), nullif(left(p_utm_medium, 60), ''),
    nullif(left(p_utm_campaign, 60), ''), nullif(left(p_utm_content, 80), ''),
    case when p_device in ('mobile', 'desktop') then p_device end
  );
end $$;
revoke all on function public.iz_track_visit(text, text, text, text, text, text, text) from public;
grant execute on function public.iz_track_visit(text, text, text, text, text, text, text) to anon, authenticated;
