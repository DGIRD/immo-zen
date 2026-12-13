-- =====================================================================
-- Immo-Zen – Signature électronique des baux (13/12/2026)
-- Additive et idempotente. Annulation : supabase/rollback/20261213000100_signature_electronique.down.sql
--
--  * landlord_signatures : signature manuscrite du bailleur (image PNG), enregistrée une fois et réutilisée ;
--  * sign_requests       : procédures de signature (document soumis et son empreinte, bail signé, état) ;
--  * sign_signers        : signataires (bailleur, locataires), date et heure de signature, preuves ;
--  * sign_events         : journal horodaté de chaque étape (adresse IP, navigateur).
-- Les procédures, signataires et événements ne sont écrits que par la fonction serveur « signature »
-- (rôle service) : le bailleur les lit, il ne peut ni les créer ni les modifier, et l'heure de chaque
-- signature est celle du serveur. Les jetons et codes à usage unique ne sont jamais lisibles.
-- =====================================================================

create table if not exists public.landlord_signatures (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  image text not null check (image ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(image) <= 400000),
  signer_name text check (signer_name is null or char_length(signer_name) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sign_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lease_id uuid,
  property_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  file_name text not null check (char_length(file_name) between 1 and 200),
  landlord_name text not null check (char_length(landlord_name) between 1 and 200),
  status text not null default 'en_cours' check (status in ('en_cours', 'signe', 'annule', 'expire')),
  original_path text not null check (split_part(original_path, '/', 1) = user_id::text),
  original_sha256 text not null check (original_sha256 ~ '^[0-9a-f]{64}$'),
  signed_path text check (signed_path is null or split_part(signed_path, '/', 1) = user_id::text),
  signed_sha256 text check (signed_sha256 is null or signed_sha256 ~ '^[0-9a-f]{64}$'),
  document_id uuid references public.documents(id) on delete set null,
  boxes jsonb not null default '[]'::jsonb check (jsonb_typeof(boxes) = 'array'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  completed_at timestamptz,
  cancelled_at timestamptz,
  foreign key (lease_id, user_id) references public.leases(id, user_id) on delete set null (lease_id),
  check (status <> 'signe' or (signed_path is not null and signed_sha256 is not null and completed_at is not null))
);
create index if not exists sign_requests_user on public.sign_requests (user_id, created_at desc);
-- une seule procédure en cours par bail
create unique index if not exists sign_requests_open_lease on public.sign_requests (lease_id) where status = 'en_cours';

create table if not exists public.sign_signers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.sign_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('bailleur', 'locataire')),
  tenant_id uuid,
  name text not null check (char_length(name) between 1 and 200),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  box int not null check (box between 0 and 11),
  token_hash text unique check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  otp_hash text check (otp_hash is null or otp_hash ~ '^[0-9a-f]{64}$'),
  otp_expires_at timestamptz,
  otp_attempts int not null default 0 check (otp_attempts between 0 and 100),
  otp_sent_at timestamptz,
  invited_at timestamptz,
  viewed_at timestamptz,
  signed_at timestamptz,
  signature_image text check (signature_image is null or (signature_image ~ '^data:image/png;base64,' and char_length(signature_image) <= 400000)),
  ip text check (ip is null or char_length(ip) <= 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 400),
  consent_text text check (consent_text is null or char_length(consent_text) <= 1000),
  unique (request_id, box),
  check (signed_at is null or signature_image is not null)
);
create index if not exists sign_signers_request on public.sign_signers (request_id);

create table if not exists public.sign_events (
  id bigserial primary key,
  request_id uuid not null references public.sign_requests(id) on delete cascade,
  signer_id uuid references public.sign_signers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  event text not null check (char_length(event) between 1 and 40),
  ip text check (ip is null or char_length(ip) <= 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 400),
  details jsonb not null default '{}'::jsonb
);
create index if not exists sign_events_request on public.sign_events (request_id, at);

-- signature figée : une signature apposée ne se modifie plus (ni l'heure, ni l'image, ni les preuves)
create or replace function public.iz_sign_signer_lock()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.signed_at is not null and (new.signed_at is distinct from old.signed_at or new.signature_image is distinct from old.signature_image
      or new.ip is distinct from old.ip or new.user_agent is distinct from old.user_agent or new.email is distinct from old.email or new.name is distinct from old.name) then
    raise exception 'Signature déjà apposée : elle ne peut plus être modifiée.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists iz_sign_signer_lock on public.sign_signers;
create trigger iz_sign_signer_lock before update on public.sign_signers for each row execute function public.iz_sign_signer_lock();

-- journal : ni modification ni suppression (hors suppression du compte)
create or replace function public.iz_sign_events_append_only()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Le journal des signatures ne se modifie pas.' using errcode = '42501';
end $$;
drop trigger if exists iz_sign_events_append_only on public.sign_events;
create trigger iz_sign_events_append_only before update on public.sign_events for each row execute function public.iz_sign_events_append_only();

create or replace function public.iz_landlord_signature_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists iz_landlord_signature_touch on public.landlord_signatures;
create trigger iz_landlord_signature_touch before update on public.landlord_signatures for each row execute function public.iz_landlord_signature_touch();

-- ---------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------
alter table public.landlord_signatures enable row level security;
alter table public.sign_requests enable row level security;
alter table public.sign_signers enable row level security;
alter table public.sign_events enable row level security;

drop policy if exists landlord_signatures_own on public.landlord_signatures;
create policy landlord_signatures_own on public.landlord_signatures for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists sign_requests_read on public.sign_requests;
create policy sign_requests_read on public.sign_requests for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sign_signers_read on public.sign_signers;
create policy sign_signers_read on public.sign_signers for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sign_events_read on public.sign_events;
create policy sign_events_read on public.sign_events for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.landlord_signatures, public.sign_requests, public.sign_signers, public.sign_events from anon;
revoke insert, update, delete on public.sign_requests, public.sign_signers, public.sign_events from authenticated;
grant select, insert, update, delete on public.landlord_signatures to authenticated;
grant select on public.sign_requests, public.sign_events to authenticated;
-- signataires : jetons et codes à usage unique illisibles, même pour le bailleur
revoke select on public.sign_signers from authenticated;
grant select (id, request_id, user_id, role, tenant_id, name, email, box, otp_expires_at, otp_attempts, otp_sent_at, invited_at, viewed_at, signed_at,
  signature_image, ip, user_agent, consent_text) on public.sign_signers to authenticated;

grant select on public.landlord_signatures to service_role;
grant select, insert, update on public.sign_requests, public.sign_signers to service_role;
grant select, insert on public.sign_events to service_role;
grant usage, select on sequence public.sign_events_id_seq to service_role;
grant select on public.leases to service_role;
grant select, insert on public.documents to service_role;

notify pgrst, 'reload schema';
