-- =====================================================================
-- Immo-Zen – Attestations d'assurance des locataires par lien (19/12/2026)
-- Additive et idempotente. Annulation : supabase/rollback/20261219000200_attestations_assurance.down.sql
--
-- Le bailleur demande à un titulaire de bail son attestation d'assurance habitation (risques locatifs,
-- loi du 6 juillet 1989, art. 7 g) : un e-mail part avec un lien personnel ; le locataire, sans compte,
-- y dépose son attestation (fonction serveur « assurance »), qui est rangée dans les documents du bailleur
-- (catégorie « assurance ») avec le bien, le bail et le locataire. Tant qu'elle n'est pas reçue,
-- deux rappels automatiques partent à 7 jours d'intervalle (tâche quotidienne iz_insurance_followups).
--
--  * insurance_requests : demandes (jeton du lien, état, rappels, attestation reçue, date de fin de validité).
-- Les demandes ne se créent que par iz_request_insurance (contrôles, e-mail) ; le bailleur les lit,
-- les annule, coupe les rappels ou les supprime. Le dépôt passe par la fonction serveur (rôle service).
-- =====================================================================

create table if not exists public.insurance_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lease_id uuid not null,
  tenant_id uuid not null,
  property_id uuid not null,
  -- jeton du lien personnel (256 bits aléatoires), lisible par le seul bailleur (pour le copier)
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
    check (token ~ '^[0-9a-f]{64}$'),
  status text not null default 'en_attente' check (status in ('en_attente', 'recue', 'annulee')),
  -- rappels automatiques tant que l'attestation n'est pas reçue
  auto_reminders boolean not null default true,
  reminders_sent int not null default 0 check (reminders_sent between 0 and 20),
  last_sent_at timestamptz,
  expires_at timestamptz not null default now() + interval '60 days',
  -- dépôt en cours (fonction serveur) : empreinte du jeton d'envoi, chemin du fichier
  upload_token_hash text check (upload_token_hash is null or upload_token_hash ~ '^[0-9a-f]{64}$'),
  upload_path text check (upload_path is null or char_length(upload_path) <= 400),
  upload_started_at timestamptz,
  -- attestation reçue
  document_id uuid,
  valid_until date,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (lease_id, user_id) references public.leases(id, user_id) on delete cascade,
  foreign key (tenant_id, user_id) references public.tenants(id, user_id) on delete cascade,
  foreign key (property_id, user_id) references public.properties(id, user_id) on delete cascade,
  foreign key (document_id, user_id) references public.documents(id, user_id) on delete set null (document_id),
  check (upload_path is null or split_part(upload_path, '/', 1) = user_id::text)
);
create index if not exists insurance_requests_user on public.insurance_requests (user_id, created_at desc);
-- une seule demande en attente par locataire et par bail
create unique index if not exists insurance_requests_pending on public.insurance_requests (lease_id, tenant_id) where status = 'en_attente';
create index if not exists insurance_requests_followup on public.insurance_requests (last_sent_at) where status = 'en_attente';

alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur','attestation_assurance'));

-- ---------------------------------------------------------------------
-- Règles
-- ---------------------------------------------------------------------
create or replace function public.iz_insurance_request_rules() returns trigger language plpgsql as $$
begin
  if new.token is distinct from old.token or new.lease_id is distinct from old.lease_id or new.tenant_id is distinct from old.tenant_id then
    raise exception 'Demande non modifiable : faites une nouvelle demande.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if new.status = 'en_attente' then raise exception 'Faites une nouvelle demande.' using errcode = '42501'; end if;
    if new.status = 'recue' and new.received_at is null then new.received_at := now(); end if;
    if new.status <> 'en_attente' then new.upload_token_hash := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists iz_insurance_request_rules on public.insurance_requests;
create trigger iz_insurance_request_rules before update on public.insurance_requests for each row execute function public.iz_insurance_request_rules();

-- Attestation ajoutée à la main par le bailleur (Documents, catégorie « assurance », locataire renseigné) :
-- la demande en attente de ce locataire est close, plus de rappel.
create or replace function public.iz_insurance_document_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.category = 'assurance' and new.tenant_id is not null then
    update insurance_requests set status = 'recue', document_id = new.id, received_at = coalesce(received_at, now())
     where user_id = new.user_id and tenant_id = new.tenant_id and status = 'en_attente'
       and (new.lease_id is null or lease_id = new.lease_id);
  end if;
  return new;
end $$;
drop trigger if exists iz_insurance_document_added on public.documents;
create trigger iz_insurance_document_added after insert on public.documents for each row execute function public.iz_insurance_document_added();
revoke all on function public.iz_insurance_document_added() from public, anon, authenticated;

-- Texte de l'e-mail (demande ou rappel) et mise en file ; {{APP_URL}} est remplacé à l'envoi.
create or replace function public.iz__queue_insurance_email(p_request uuid, p_reminder boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  r insurance_requests%rowtype;
  t tenants%rowtype;
  l leases%rowtype;
  p properties%rowtype;
  v_landlord text;
  v_reply text;
  v_place text;
begin
  select * into r from insurance_requests where id = p_request;
  select * into t from tenants where id = r.tenant_id;
  if t.email is null or t.archived_at is not null then return false; end if;
  select * into l from leases where id = r.lease_id;
  select * into p from properties where id = r.property_id;
  v_landlord := coalesce(nullif(trim(l.landlord_name), ''), 'Votre bailleur');
  select lower(email) into v_reply from auth.users where id = r.user_id;
  v_place := trim(both ' ,' from coalesce(nullif(trim(coalesce(p.address, '') || ' ' || coalesce(p.zip, '') || ' ' || coalesce(p.city, '')), ''), p.title)
             || coalesce(', ' || nullif(trim(l.label), ''), ''));

  insert into email_outbox (user_id, kind, to_emails, subject, body_text, lease_id, reply_to, dedupe_key)
  values (r.user_id, 'attestation_assurance', array[lower(t.email)],
    case when p_reminder then 'Rappel : votre attestation d''assurance habitation' else 'Votre attestation d''assurance habitation' end,
    'Bonjour ' || trim(coalesce(t.first_name, '') || ' ' || t.last_name) || ',' || chr(10) || chr(10) ||
    case when p_reminder then 'Sauf erreur, nous n''avons pas encore reçu votre attestation d''assurance habitation. '
         else '' end ||
    v_landlord || ' vous demande de lui transmettre votre attestation d''assurance habitation (risques locatifs) pour le logement : ' || v_place || '.' || chr(10) || chr(10) ||
    'Déposez-la en quelques secondes, sans créer de compte, avec ce lien personnel :' || chr(10) ||
    '{{APP_URL}}#/assurance?jeton=' || r.token || chr(10) || chr(10) ||
    'Une photo ou un PDF de l''attestation suffit (20 Mo au plus). Le lien est valable jusqu''au ' || to_char(r.expires_at at time zone 'Europe/Paris', 'DD/MM/YYYY') || '.' || chr(10) ||
    'Pour rappel, le locataire doit être assuré contre les risques locatifs et en justifier à l''entrée dans les lieux puis chaque année à la demande du bailleur (loi du 6 juillet 1989, article 7).' || chr(10) || chr(10) ||
    'Si vous l''avez déjà transmise, ne tenez pas compte de ce message.' || chr(10) || chr(10) ||
    v_landlord,
    r.lease_id,
    case when v_reply ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(v_reply) <= 200 then v_reply end,
    'assurance:' || r.id || ':' || r.reminders_sent || ':' || p_reminder::text || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'));
  return true;
end $$;
revoke all on function public.iz__queue_insurance_email(uuid, boolean) from public, anon, authenticated;

-- Demande d'attestation (bailleur) : une demande en attente est renvoyée (lien inchangé, validité prolongée),
-- sinon une nouvelle est créée. Renvoie le lien (à copier, par exemple pour l'envoyer par SMS).
create or replace function public.iz_request_insurance(p_lease uuid, p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := auth.uid();
  l leases%rowtype;
  t tenants%rowtype;
  r insurance_requests%rowtype;
  v_queued boolean := false;
begin
  if u is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  if to_regprocedure('public.iz_has_access()') is not null and not public.iz_has_access() then
    raise exception 'Accès en consultation seule : choisissez une formule dans « Mon abonnement » pour demander une attestation.' using errcode = '42501';
  end if;
  select * into l from leases where id = p_lease and user_id = u;
  if not found then raise exception 'Bail introuvable.' using errcode = 'P0002'; end if;
  select * into t from tenants where id = p_tenant and user_id = u;
  if not found or not exists (select 1 from lease_tenants where lease_id = l.id and tenant_id = t.id) then
    raise exception 'Ce locataire ne figure pas sur le bail.' using errcode = 'P0002';
  end if;
  if t.archived_at is not null then raise exception 'Ce locataire est archivé.' using errcode = '22023'; end if;
  -- limite anti-abus : 50 demandes ou renvois par bailleur et par jour
  if (select count(*) from email_outbox where user_id = u and kind = 'attestation_assurance' and created_at > now() - interval '1 day') >= 50 then
    raise exception 'Trop de demandes envoyées aujourd''hui : réessayez demain.' using errcode = '54000';
  end if;

  select * into r from insurance_requests where lease_id = l.id and tenant_id = t.id and status = 'en_attente' for update;
  if found and r.expires_at > now() then
    update insurance_requests set expires_at = greatest(expires_at, now() + interval '60 days'), last_sent_at = now()
     where id = r.id returning * into r;
  else
    if found then update insurance_requests set status = 'annulee' where id = r.id; end if;
    insert into insurance_requests (user_id, lease_id, tenant_id, property_id, last_sent_at)
    values (u, l.id, t.id, l.property_id, now()) returning * into r;
  end if;
  v_queued := iz__queue_insurance_email(r.id, false);
  return jsonb_build_object('id', r.id, 'token', r.token, 'email', lower(t.email), 'queued', v_queued, 'expires_at', r.expires_at);
end $$;
revoke all on function public.iz_request_insurance(uuid, uuid) from public, anon;
grant execute on function public.iz_request_insurance(uuid, uuid) to authenticated;

-- Rappels automatiques (tâche quotidienne) : 7 jours après la demande puis 7 jours après le premier rappel,
-- tant que l'attestation n'est pas reçue, que le lien est valable et que le bail court encore.
create or replace function public.iz_insurance_followups()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select q.id from insurance_requests q
      join leases l on l.id = q.lease_id
      join lease_tenants lt on lt.lease_id = q.lease_id and lt.tenant_id = q.tenant_id
     where q.status = 'en_attente' and q.auto_reminders and q.reminders_sent < 2
       and q.expires_at > now() + interval '2 days'
       and coalesce(q.last_sent_at, q.created_at) < now() - interval '7 days'
       and (l.end_date is null or l.end_date >= iz_today_paris())
       and lt.left_on is null
     order by q.created_at
     limit 500
  loop
    if iz__queue_insurance_email(r.id, true) then
      update insurance_requests set reminders_sent = reminders_sent + 1, last_sent_at = now() where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.iz_insurance_followups() from public, anon, authenticated;
grant execute on function public.iz_insurance_followups() to service_role;

-- planification quotidienne (8 h 15, Paris ≈ 7 h 15 UTC) si pg_cron est installé ; la file d'e-mails part ensuite
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'immozen-rappels-assurance';
    perform cron.schedule('immozen-rappels-assurance', '15 7 * * *', 'select public.iz_insurance_followups()');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------
alter table public.insurance_requests enable row level security;
drop policy if exists insurance_requests_own on public.insurance_requests;
create policy insurance_requests_own on public.insurance_requests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.insurance_requests from anon, authenticated;
-- bailleur : lecture (sans le jeton d'envoi), annulation, rappels automatiques, suppression ; création par iz_request_insurance
grant select (id, user_id, lease_id, tenant_id, property_id, token, status, auto_reminders, reminders_sent, last_sent_at, expires_at,
              document_id, valid_until, received_at, created_at, updated_at) on public.insurance_requests to authenticated;
grant update (status, auto_reminders) on public.insurance_requests to authenticated;
grant delete on public.insurance_requests to authenticated;

grant select, update on public.insurance_requests to service_role;
grant select on public.tenants, public.leases, public.lease_tenants, public.properties to service_role;
grant select, insert on public.documents to service_role;

notify pgrst, 'reload schema';
