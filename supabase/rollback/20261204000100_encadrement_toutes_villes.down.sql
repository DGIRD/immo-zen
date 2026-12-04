-- Retour arrière de 20261204000100_encadrement_toutes_villes.sql
alter table public.properties drop column if exists rent_complement_reason;
alter table public.properties drop column if exists rent_complement;
drop function if exists public.iz_market_replace_zones(text, jsonb, boolean);
drop function if exists public.iz_market_append_caps(text, jsonb);
drop table if exists public.rent_cap_zones;
create or replace function public.iz_market_replace_caps(p_territory text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from rent_caps where territory = p_territory;
  insert into rent_caps (territory, insee, zone, rooms, year_min, year_max, furnished, ref, max, min, valid_from, valid_to)
  select p_territory, r.insee, r.zone, r.rooms, r.year_min, r.year_max, r.furnished, r.ref, r.max, r.min, r.valid_from, r.valid_to
    from jsonb_to_recordset(p_rows) as r(insee text, zone text, rooms smallint, year_min smallint, year_max smallint, furnished boolean,
      ref numeric, max numeric, min numeric, valid_from date, valid_to date);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.iz_market_replace_caps(text, jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant execute on function public.iz_market_replace_caps(text, jsonb) to service_role'; end if;
end $$;
delete from public.rent_caps where territory <> 'Paris';
drop index if exists public.rent_caps_territory;
alter table public.rent_caps drop constraint if exists rent_caps_zone_check;
alter table public.rent_caps add constraint rent_caps_zone_check check (char_length(zone) between 1 and 100);
alter table public.rent_caps drop column if exists zone_code;
alter table public.rent_caps drop column if exists kind;
notify pgrst, 'reload schema';
