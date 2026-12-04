-- Encadrement des loyers dans tous les territoires (04/12/2026) :
--   * plafonds : type de logement visé par la grille (tous, appartement, maison) et code de la zone (quartier administratif à Paris,
--     zone ou secteur de l'arrêté ailleurs), pour relier un plafond au contour de sa zone ;
--   * contours des zones (jeu ouvert « RNLR », Loyer Conforme, ODbL, d'après les arrêtés préfectoraux) : la zone d'un logement
--     est trouvée à partir des coordonnées de son adresse ;
--   * complément de loyer d'un bien en prospection (montant mensuel et caractéristiques qui le justifient).
alter table public.rent_caps add column if not exists kind text not null default 'tous' check (kind in ('tous', 'appartement', 'maison'));
alter table public.rent_caps add column if not exists zone_code text check (char_length(zone_code) <= 40);
alter table public.rent_caps drop constraint if exists rent_caps_zone_check;
alter table public.rent_caps add constraint rent_caps_zone_check check (char_length(zone) between 1 and 200);
create index if not exists rent_caps_territory on public.rent_caps (territory);

create table if not exists public.rent_cap_zones (
  id bigint generated always as identity primary key,
  territory text not null check (char_length(territory) between 1 and 100),
  zone_code text not null check (char_length(zone_code) between 1 and 40),
  insee text not null check (insee ~ '^[0-9AB]{5}$'),
  unit_code text check (char_length(unit_code) <= 40),
  unit_name text check (char_length(unit_name) <= 200),
  -- commune couverte en partie seulement : une adresse hors des contours est hors zone encadrée
  partial boolean not null default false,
  valid_from date,
  valid_to date,
  min_lon double precision not null, min_lat double precision not null,
  max_lon double precision not null, max_lat double precision not null,
  -- géométrie GeoJSON (Polygon ou MultiPolygon, WGS 84)
  geometry jsonb not null check (geometry ->> 'type' in ('Polygon', 'MultiPolygon')),
  created_at timestamptz not null default now(),
  check (min_lon <= max_lon and min_lat <= max_lat)
);
create index if not exists rent_cap_zones_insee on public.rent_cap_zones (insee);
alter table public.rent_cap_zones enable row level security;
drop policy if exists rent_cap_zones_read on public.rent_cap_zones;
create policy rent_cap_zones_read on public.rent_cap_zones for select to authenticated using (true);
drop policy if exists rent_cap_zones_admin on public.rent_cap_zones;
create policy rent_cap_zones_admin on public.rent_cap_zones for all to authenticated using (public.iz_is_admin()) with check (public.iz_is_admin());
revoke all on public.rent_cap_zones from anon;
grant select on public.rent_cap_zones to authenticated;

-- remplacement des plafonds d'un territoire (type de logement et code de zone en plus)
create or replace function public.iz_market_replace_caps(p_territory text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from rent_caps where territory = p_territory;
  insert into rent_caps (territory, insee, zone, zone_code, kind, rooms, year_min, year_max, furnished, ref, max, min, valid_from, valid_to)
  select p_territory, r.insee, r.zone, r.zone_code, coalesce(r.kind, 'tous'), r.rooms, r.year_min, r.year_max, r.furnished, r.ref, r.max, r.min, r.valid_from, r.valid_to
    from jsonb_to_recordset(p_rows) as r(insee text, zone text, zone_code text, kind text, rooms smallint, year_min smallint, year_max smallint, furnished boolean,
      ref numeric, max numeric, min numeric, valid_from date, valid_to date);
  get diagnostics n = row_count;
  return n;
end $$;

-- lots suivants d'un même remplacement (territoire de plus de 5 000 plafonds)
create or replace function public.iz_market_append_caps(p_territory text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into rent_caps (territory, insee, zone, zone_code, kind, rooms, year_min, year_max, furnished, ref, max, min, valid_from, valid_to)
  select p_territory, r.insee, r.zone, r.zone_code, coalesce(r.kind, 'tous'), r.rooms, r.year_min, r.year_max, r.furnished, r.ref, r.max, r.min, r.valid_from, r.valid_to
    from jsonb_to_recordset(p_rows) as r(insee text, zone text, zone_code text, kind text, rooms smallint, year_min smallint, year_max smallint, furnished boolean,
      ref numeric, max numeric, min numeric, valid_from date, valid_to date);
  get diagnostics n = row_count;
  return n;
end $$;

-- remplacement des contours d'un territoire ; p_reset : premier lot (efface les anciens contours)
create or replace function public.iz_market_replace_zones(p_territory text, p_rows jsonb, p_reset boolean default true)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_reset then delete from rent_cap_zones where territory = p_territory; end if;
  insert into rent_cap_zones (territory, zone_code, insee, unit_code, unit_name, partial, valid_from, valid_to, min_lon, min_lat, max_lon, max_lat, geometry)
  select p_territory, r.zone_code, r.insee, r.unit_code, r.unit_name, coalesce(r.partial, false), r.valid_from, r.valid_to, r.min_lon, r.min_lat, r.max_lon, r.max_lat, r.geometry
    from jsonb_to_recordset(p_rows) as r(zone_code text, insee text, unit_code text, unit_name text, partial boolean, valid_from date, valid_to date,
      min_lon double precision, min_lat double precision, max_lon double precision, max_lat double precision, geometry jsonb);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.iz_market_replace_caps(text, jsonb) from public, anon, authenticated;
revoke all on function public.iz_market_replace_zones(text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.iz_market_append_caps(text, jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.iz_market_replace_caps(text, jsonb) to service_role';
    execute 'grant execute on function public.iz_market_replace_zones(text, jsonb, boolean) to service_role';
    execute 'grant execute on function public.iz_market_append_caps(text, jsonb) to service_role';
  end if;
end $$;

-- complément de loyer envisagé pour un bien (prospection) : repris dans le bail
alter table public.properties add column if not exists rent_complement numeric(9,2) check (rent_complement >= 0);
alter table public.properties add column if not exists rent_complement_reason text check (char_length(rent_complement_reason) <= 2000);

-- Paris : rechargement des plafonds pour enregistrer le numéro de quartier (lien avec les contours)
delete from public.market_sync where source like 'paris:%';

notify pgrst, 'reload schema';
