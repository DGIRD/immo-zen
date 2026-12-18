-- =====================================================================
-- Immo-Zen – Structures de détention (18/12/2026)
-- Additive et idempotente. Annulation : supabase/rollback/20261218000100_entites.down.sql
--
--  * entities            : foyer, indivision, SCI à l'IR ou à l'IS, SARL de famille, holding… avec leurs
--                          associés ou indivisaires (nom, quote-part, compte courant d'associé) ;
--  * properties.entity_id : structure qui détient le bien (vide = le foyer, en nom propre).
-- Chaque utilisateur ne voit et ne modifie que ses structures (RLS), dans les limites de son accès.
-- =====================================================================

create table if not exists public.entities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  kind text not null check (kind in ('foyer', 'indivision', 'sci_ir', 'sci_is', 'sarl_famille', 'holding', 'autre')),
  siren text check (siren is null or siren ~ '^[0-9]{9}$'),
  -- jour et mois de clôture de l'exercice (MM-JJ), 12-31 par défaut
  fiscal_year_end text not null default '12-31' check (fiscal_year_end ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  created_on date,
  -- [{ "name": "…", "share": 50, "current_account": 12000 }] : quotes-parts en %, compte courant en euros
  members jsonb not null default '[]'::jsonb check (jsonb_typeof(members) = 'array' and jsonb_array_length(members) <= 30),
  notes text check (notes is null or char_length(notes) <= 4000),
  archived_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
create index if not exists entities_user_idx on public.entities (user_id, name);

alter table public.properties add column if not exists entity_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'properties_entity_fk') then
    alter table public.properties add constraint properties_entity_fk
      foreign key (entity_id, user_id) references public.entities(id, user_id) on delete set null (entity_id);
  end if;
end $$;
create index if not exists properties_entity_idx on public.properties (user_id, entity_id) where entity_id is not null;

drop trigger if exists iz_touch on public.entities;
create trigger iz_touch before update on public.entities for each row execute function public.iz_touch_row();

alter table public.entities enable row level security;
revoke all on public.entities from anon, authenticated;
grant select, insert, update, delete on public.entities to authenticated;
drop policy if exists entities_own on public.entities;
create policy entities_own on public.entities for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- même garde-fou que les autres tables : sans accès, consultation seule
drop policy if exists iz_gate_insert on public.entities;
drop policy if exists iz_gate_update on public.entities;
drop policy if exists iz_gate_delete on public.entities;
do $$
begin
  if to_regprocedure('public.iz_has_access()') is not null then
    create policy iz_gate_insert on public.entities as restrictive for insert to authenticated with check (public.iz_has_access());
    create policy iz_gate_update on public.entities as restrictive for update to authenticated using (public.iz_has_access());
    create policy iz_gate_delete on public.entities as restrictive for delete to authenticated using (public.iz_has_access());
  end if;
end $$;

notify pgrst, 'reload schema';
