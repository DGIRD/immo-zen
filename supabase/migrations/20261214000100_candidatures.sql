-- =====================================================================
-- Immo-Zen – Candidatures des locataires par lien public (14/12/2026)
-- Additive et idempotente. Annulation : supabase/rollback/20261214000100_candidatures.down.sql
--
--  * application_links    : liens de candidature créés par le bailleur pour un bien (loyer, charges, dépôt
--                           de garantie, date de disponibilité) ; le candidat n'a pas besoin de compte ;
--  * rental_applications  : dossiers déposés (un ou plusieurs colocataires) ;
--  * application_people   : candidats et garants (identité, coordonnées, situation, revenus) ;
--  * application_files    : justificatifs (stockage privé « documents », dossier du bailleur).
-- Les dossiers, personnes et justificatifs ne sont créés que par la fonction serveur « candidature »
-- (rôle service), qui contrôle le lien, les pièces (décret n° 2015-1437) et les tailles. Le bailleur les lit,
-- décide (retenu, refusé) et peut les supprimer ; il ne peut pas les modifier.
-- Conservation (référentiel CNIL gestion locative) : un dossier non retenu est supprimé 3 mois après son dépôt
-- (purge_after, tâche quotidienne iz_purge_applications), justificatifs compris.
-- =====================================================================

create table if not exists public.application_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  property_id uuid not null,
  -- jeton du lien public (256 bits aléatoires), lisible par le seul bailleur
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
    check (token ~ '^[0-9a-f]{64}$'),
  title text not null check (char_length(title) between 1 and 200),
  furnished boolean not null default false,
  rent_hc numeric(10,2) not null check (rent_hc >= 0 and rent_hc < 100000),
  charges_amount numeric(10,2) not null default 0 check (charges_amount >= 0 and charges_amount < 100000),
  deposit_amount numeric(10,2) not null default 0 check (deposit_amount >= 0 and deposit_amount < 1000000),
  available_from date,
  max_candidates int not null default 1 check (max_candidates between 1 and 6),
  landlord_message text check (landlord_message is null or char_length(landlord_message) <= 1500),
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (property_id, user_id) references public.properties(id, user_id) on delete cascade
);
create index if not exists application_links_user on public.application_links (user_id, created_at desc);

create table if not exists public.rental_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  link_id uuid,
  property_id uuid not null,
  status text not null default 'depot_en_cours' check (status in ('depot_en_cours', 'recue', 'retenue', 'refusee')),
  move_in_date date,
  message text check (message is null or char_length(message) <= 2000),
  -- empreinte du jeton qui permet au candidat de terminer l'envoi de ses justificatifs
  upload_token_hash text check (upload_token_hash is null or upload_token_hash ~ '^[0-9a-f]{64}$'),
  ip text check (ip is null or char_length(ip) <= 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 400),
  consent_text text not null check (char_length(consent_text) between 1 and 2000),
  lease_id uuid,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  purge_after timestamptz,
  unique (id, user_id),
  foreign key (link_id, user_id) references public.application_links(id, user_id) on delete set null (link_id),
  foreign key (property_id, user_id) references public.properties(id, user_id) on delete cascade,
  foreign key (lease_id, user_id) references public.leases(id, user_id) on delete set null (lease_id)
);
create index if not exists rental_applications_user on public.rental_applications (user_id, created_at desc);
create index if not exists rental_applications_purge on public.rental_applications (purge_after) where purge_after is not null;
create index if not exists rental_applications_ip on public.rental_applications (ip, created_at);

create table if not exists public.application_people (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('candidat', 'garant')),
  -- garant : candidat dont il se porte caution
  candidate_id uuid references public.application_people(id) on delete cascade,
  position int not null default 0 check (position between 0 and 30),
  guarantor_kind text check (guarantor_kind is null or guarantor_kind in ('physique', 'visale')),
  visale_number text check (visale_number is null or char_length(visale_number) <= 40),
  first_name text check (first_name is null or char_length(first_name) <= 120),
  last_name text not null check (char_length(last_name) between 1 and 120),
  email text check (email is null or (char_length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone text check (phone is null or char_length(phone) <= 40),
  address text check (address is null or char_length(address) <= 300),
  situation text check (situation is null or situation in ('cdi', 'cdd', 'interim', 'fonctionnaire', 'independant', 'etudiant', 'alternance', 'retraite', 'sans_emploi', 'autre')),
  employer text check (employer is null or char_length(employer) <= 200),
  income_amount numeric(12,2) check (income_amount is null or (income_amount >= 0 and income_amount < 100000000)),
  income_period text check (income_period is null or income_period in ('mensuel', 'annuel')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (application_id, user_id) references public.rental_applications(id, user_id) on delete cascade,
  check ((role = 'garant') = (candidate_id is not null)),
  check (role = 'garant' or guarantor_kind is null),
  check (guarantor_kind is distinct from 'visale' or visale_number is not null)
);
create index if not exists application_people_app on public.application_people (application_id);

create table if not exists public.application_files (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  person_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('identite', 'domicile', 'activite', 'avis_imposition', 'bulletins_salaire', 'autres_ressources', 'visale', 'autre')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  storage_path text not null unique check (split_part(storage_path, '/', 1) = user_id::text and split_part(storage_path, '/', 2) = 'candidatures'),
  uploaded_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (application_id, user_id) references public.rental_applications(id, user_id) on delete cascade,
  foreign key (person_id, user_id) references public.application_people(id, user_id) on delete cascade
);
create index if not exists application_files_app on public.application_files (application_id);

-- ---------------------------------------------------------------------
-- Règles
-- ---------------------------------------------------------------------
create or replace function public.iz_application_link_touch() returns trigger language plpgsql as $$
begin
  if new.token is distinct from old.token then raise exception 'Le jeton du lien ne se modifie pas : créez un nouveau lien.' using errcode = '42501'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists iz_application_link_touch on public.application_links;
create trigger iz_application_link_touch before update on public.application_links for each row execute function public.iz_application_link_touch();

-- durée de conservation : dossier non retenu supprimé 3 mois après son dépôt ; dossier retenu conservé (bail)
create or replace function public.iz_application_rules() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if old.status = 'depot_en_cours' and new.status <> 'recue' then raise exception 'Dossier incomplet : le candidat n’a pas terminé son envoi.' using errcode = '42501'; end if;
    if new.status = 'depot_en_cours' then raise exception 'Statut non autorisé.' using errcode = '42501'; end if;
    if new.status in ('retenue', 'refusee') then new.decided_at := now(); else new.decided_at := null; end if;
  end if;
  if new.status = 'recue' and new.submitted_at is null then new.submitted_at := now(); end if;
  new.purge_after := case
    when new.status = 'retenue' then null
    when new.status = 'depot_en_cours' then new.created_at + interval '1 day'
    else new.created_at + interval '3 months' end;
  return new;
end $$;
drop trigger if exists iz_application_rules on public.rental_applications;
create trigger iz_application_rules before insert or update on public.rental_applications for each row execute function public.iz_application_rules();

-- justificatif supprimé (à la demande, avec le dossier ou par la purge) : fichier mis en file de suppression
create or replace function public.iz_application_file_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into storage_deletions (storage_path) values (old.storage_path) on conflict do nothing;
  return old;
end $$;
drop trigger if exists iz_application_file_deleted on public.application_files;
create trigger iz_application_file_deleted after delete on public.application_files for each row execute function public.iz_application_file_deleted();

-- Purge quotidienne (rôle service) : dossiers non retenus de plus de 3 mois, envois abandonnés de plus d'un jour.
create or replace function public.iz_purge_applications() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from rental_applications where purge_after is not null and purge_after < now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.iz_purge_applications() from public, anon, authenticated;
revoke all on function public.iz_application_file_deleted() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------
alter table public.application_links enable row level security;
alter table public.rental_applications enable row level security;
alter table public.application_people enable row level security;
alter table public.application_files enable row level security;

drop policy if exists application_links_own on public.application_links;
create policy application_links_own on public.application_links for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists rental_applications_own on public.rental_applications;
create policy rental_applications_own on public.rental_applications for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists application_people_read on public.application_people;
create policy application_people_read on public.application_people for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists application_files_own on public.application_files;
create policy application_files_own on public.application_files for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.application_links, public.rental_applications, public.application_people, public.application_files from anon;
revoke all on public.application_links, public.rental_applications, public.application_people, public.application_files from authenticated;
grant select, insert, delete on public.application_links to authenticated;
grant update (title, furnished, rent_hc, charges_amount, deposit_amount, available_from, max_candidates, landlord_message, active, expires_at) on public.application_links to authenticated;
-- dossiers : lecture, décision (statut, bail généré) et suppression ; ni création ni modification des réponses
revoke select on public.rental_applications from authenticated;
grant select (id, user_id, link_id, property_id, status, move_in_date, message, consent_text, lease_id, created_at, submitted_at, decided_at, purge_after)
  on public.rental_applications to authenticated;
grant update (status, lease_id) on public.rental_applications to authenticated;
grant delete on public.rental_applications to authenticated;
grant select on public.application_people to authenticated;
grant select, delete on public.application_files to authenticated;

grant select on public.application_links, public.properties to service_role;
grant select, insert, update, delete on public.rental_applications, public.application_people, public.application_files to service_role;
grant execute on function public.iz_purge_applications() to service_role;

notify pgrst, 'reload schema';
