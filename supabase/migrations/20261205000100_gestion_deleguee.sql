-- Gestion déléguée (05/12/2026) : mandats de gestion, candidatures, demandes et relevés de gestion.
-- Activité réservée, pour l'instant, au seul administrateur (carte professionnelle G en cours d'obtention) :
-- toutes les règles d'accès exigent à la fois d'être le propriétaire de la ligne ET administrateur.
-- Rien n'est présenté aux abonnés ni sur le site vitrine.

-- ---------------------------------------------------------------------
-- Mandats (registre des mandats : numéro chronologique, jamais réutilisé)
-- ---------------------------------------------------------------------
create table if not exists public.management_mandates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete restrict,
  number int not null default 0,
  registered_on date not null default current_date,
  -- mandant
  mandant_kind text not null default 'physique' check (mandant_kind in ('physique', 'morale')),
  mandant_name text not null check (char_length(btrim(mandant_name)) between 1 and 160),
  mandant_company_id text check (mandant_company_id is null or mandant_company_id ~ '^\d{9}$'),
  mandant_email text check (mandant_email is null or mandant_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  mandant_phone text check (mandant_phone is null or char_length(mandant_phone) <= 30),
  mandant_address text check (mandant_address is null or char_length(mandant_address) <= 300),
  mandant_rib_received boolean not null default false,
  -- durée
  signed_on date,
  start_date date not null default current_date,
  duration_months int not null default 12 check (duration_months between 1 and 120),
  tacit_renewal boolean not null default true,
  max_renewals int not null default 9 check (max_renewals between 0 and 30),
  notice_months int not null default 3 check (notice_months between 0 and 12),
  exclusivity_days int not null default 60 check (exclusivity_days between 0 and 365),
  -- missions et honoraires (taux TTC)
  tier text not null default 'standard' check (tier in ('standard', 'premium')),
  mission_location boolean not null default true,
  mission_gestion boolean not null default true,
  mission_gli boolean not null default false,
  fee_location_pct numeric(6,4) not null default 0.80 check (fee_location_pct between 0 and 2),
  fee_gestion_pct numeric(6,4) not null default 0.049 check (fee_gestion_pct between 0 and 0.3),
  fee_gestion_min numeric(10,2) not null default 29.90 check (fee_gestion_min >= 0),
  fee_gli_pct numeric(6,4) not null default 0.025 check (fee_gli_pct between 0 and 0.1),
  vat_rate numeric(5,4) not null default 0.20 check (vat_rate between 0 and 0.3),
  works_auto_threshold numeric(10,2) not null default 300 check (works_auto_threshold >= 0),
  payout_days int not null default 5 check (payout_days between 1 and 30),
  fiscal_included boolean not null default true,
  -- annonce (statistiques saisies)
  listing_published_on date,
  listing_views int check (listing_views is null or listing_views >= 0),
  -- état
  status text not null default 'brouillon' check (status in ('brouillon', 'actif', 'suspendu', 'resilie')),
  terminated_on date,
  termination_reason text check (termination_reason is null or char_length(termination_reason) <= 500),
  notes text check (notes is null or char_length(notes) <= 4000),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, number),
  check (status <> 'resilie' or terminated_on is not null)
);
create index if not exists management_mandates_property on public.management_mandates (property_id);

-- numéro du registre : suivant du compte, attribué par le serveur, jamais modifiable
create or replace function public.iz_mandate_number()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('iz_mandate_number:' || new.user_id::text));
    select coalesce(max(number), 0) + 1 into new.number from management_mandates where user_id = new.user_id;
  else
    new.number := old.number;
    new.registered_on := old.registered_on;
  end if;
  return new;
end $$;
drop trigger if exists iz_mandate_number on public.management_mandates;
create trigger iz_mandate_number before insert or update on public.management_mandates for each row execute function public.iz_mandate_number();
drop trigger if exists iz_touch on public.management_mandates;
create trigger iz_touch before update on public.management_mandates for each row execute function public.iz_touch_row();

-- registre : un mandat signé (sorti du brouillon) ne se supprime pas, il se résilie
create or replace function public.iz_mandate_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status <> 'brouillon' then
    raise exception 'Un mandat inscrit au registre ne peut pas être supprimé : résiliez-le.' using errcode = 'check_violation';
  end if;
  return old;
end $$;
drop trigger if exists iz_mandate_keep on public.management_mandates;
create trigger iz_mandate_keep before delete on public.management_mandates for each row execute function public.iz_mandate_keep();

-- ---------------------------------------------------------------------
-- Candidatures (sélection transparente : critères et motifs de refus)
-- ---------------------------------------------------------------------
create table if not exists public.management_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mandate_id uuid not null references public.management_mandates(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  email text check (email is null or char_length(email) <= 200),
  occupants int not null default 1 check (occupants between 1 and 20),
  monthly_income numeric(10,2) not null default 0 check (monthly_income >= 0),
  guarantee text not null default 'aucune' check (guarantee in ('aucune', 'visale', 'garant', 'gli')),
  guarantor_income numeric(10,2) not null default 0 check (guarantor_income >= 0),
  documents_complete boolean not null default false,
  move_in date,
  status text not null default 'recue' check (status in ('recue', 'incomplete', 'refusee', 'prevalidee', 'retenue')),
  refusal_reason text check (refusal_reason is null or char_length(refusal_reason) <= 500),
  notes text check (notes is null or char_length(notes) <= 2000),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'refusee' or refusal_reason is not null)
);
create index if not exists management_applications_mandate on public.management_applications (mandate_id);
drop trigger if exists iz_touch on public.management_applications;
create trigger iz_touch before update on public.management_applications for each row execute function public.iz_touch_row();

-- ---------------------------------------------------------------------
-- Demandes (documents et paiements, administratif, intervention technique)
-- ---------------------------------------------------------------------
create table if not exists public.management_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mandate_id uuid not null references public.management_mandates(id) on delete cascade,
  kind text not null default 'technique' check (kind in ('documents_paiements', 'administratif', 'technique')),
  category text check (category is null or char_length(category) <= 60),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (description is null or char_length(description) <= 4000),
  requester text not null default 'locataire' check (requester in ('locataire', 'proprietaire', 'gestionnaire')),
  urgency text not null default 'normale' check (urgency in ('normale', 'urgente')),
  status text not null default 'nouvelle' check (status in ('nouvelle', 'en_cours', 'devis', 'a_valider', 'validee', 'planifiee', 'terminee', 'annulee')),
  -- devis comparés : [{ supplier, amount, chosen }]
  quotes jsonb not null default '[]'::jsonb check (jsonb_typeof(quotes) = 'array'),
  charged_to text not null default 'proprietaire' check (charged_to in ('proprietaire', 'locataire')),
  owner_decision text check (owner_decision is null or owner_decision in ('auto', 'acceptee', 'refusee')),
  decided_at timestamptz,
  scheduled_on date,
  final_cost numeric(10,2) check (final_cost is null or final_cost >= 0),
  closed_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists management_requests_mandate on public.management_requests (mandate_id);
drop trigger if exists iz_touch on public.management_requests;
create trigger iz_touch before update on public.management_requests for each row execute function public.iz_touch_row();

-- ---------------------------------------------------------------------
-- Relevés de gestion arrêtés (un par mandat et par mois), puis versés
-- ---------------------------------------------------------------------
create table if not exists public.management_statements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mandate_id uuid not null references public.management_mandates(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  called numeric(12,2) not null default 0,
  collected numeric(12,2) not null default 0,
  fees numeric(12,2) not null default 0,
  works numeric(12,2) not null default 0,
  payout numeric(12,2) not null default 0,
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  status text not null default 'arrete' check (status in ('arrete', 'verse')),
  paid_on date,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mandate_id, month),
  check (status <> 'verse' or paid_on is not null)
);
drop trigger if exists iz_touch on public.management_statements;
create trigger iz_touch before update on public.management_statements for each row execute function public.iz_touch_row();

-- un relevé versé ne change plus (seule une correction par nouvel arrêté d'un autre mois est possible)
create or replace function public.iz_statement_lock()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'verse' then
    raise exception 'Relevé déjà versé : il ne peut plus être modifié ni supprimé.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists iz_statement_lock on public.management_statements;
create trigger iz_statement_lock before update or delete on public.management_statements for each row execute function public.iz_statement_lock();

-- ---------------------------------------------------------------------
-- Droits : propriétaire de la ligne ET administrateur
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['management_mandates', 'management_applications', 'management_requests', 'management_statements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid()) and public.iz_is_admin()) with check (user_id = (select auth.uid()) and public.iz_is_admin())', t || '_admin', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- un mandat ne porte que sur un bien du même compte
create or replace function public.iz_mandate_property_owner()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from properties where id = new.property_id and user_id = new.user_id) then
    raise exception 'Bien introuvable.' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
drop trigger if exists iz_mandate_property_owner on public.management_mandates;
create trigger iz_mandate_property_owner before insert or update of property_id on public.management_mandates for each row execute function public.iz_mandate_property_owner();

-- candidatures, demandes et relevés : rattachés à un mandat du même compte
create or replace function public.iz_management_child_owner()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from management_mandates where id = new.mandate_id and user_id = new.user_id) then
    raise exception 'Mandat introuvable.' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['management_applications', 'management_requests', 'management_statements'] loop
    execute format('drop trigger if exists iz_child_owner on public.%I', t);
    execute format('create trigger iz_child_owner before insert or update of mandate_id on public.%I for each row execute function public.iz_management_child_owner()', t);
  end loop;
end $$;
