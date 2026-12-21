-- Création de SCI clé en main (21/12/2026) : le client envoie son dossier (réponses, pièces), paie la création
-- (99 € HT, sauf si déjà payée) et le forfait de frais légaux (290 € HT : annonce légale, greffe, bénéficiaires
-- effectifs) ; Immo-Zen publie l'annonce, dépose au guichet unique comme mandataire et suit jusqu'au Kbis.
--  * public.sci_dossiers : dossier du client, statut et historique tenus par l'administrateur ;
--  * purchases.kind 'frais_legaux_sci' ; plan frais_legaux_sci (identifiant Stripe à saisir) ;
--  * l'administrateur lit les pièces d'un dossier envoyé (et seulement celles-ci) ;
--  * e-mails : au support à l'envoi, au client à chaque étape.
-- Annulation : rollback/20261221000100_dossiers_sci.down.sql

insert into public.plans (code, label, amount_cents, billing_interval, tier, kind, sort, active) values
  ('frais_legaux_sci', 'Frais légaux de création de SCI (annonce légale et greffe)', 34800, 'year', null, 'option', 95, true)
on conflict (code) do nothing;

alter table public.purchases drop constraint if exists purchases_kind_check;
alter table public.purchases add constraint purchases_kind_check check (kind in ('creation_sci', 'bilan_structuration', 'frais_legaux_sci'));

alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur','attestation_assurance','dossier_sci'));

create table if not exists public.sci_dossiers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  -- réponses du questionnaire (src/domain/sciDossier.ts)
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 200000),
  -- pièces : { clé : { "doc": id, "path": chemin de stockage, "title": nom } }
  pieces jsonb not null default '{}'::jsonb check (jsonb_typeof(pieces) = 'object' and octet_length(pieces::text) <= 20000),
  status text not null default 'brouillon' check (status in ('brouillon', 'envoye', 'annonce', 'depose', 'regularisation', 'immatricule', 'annule')),
  -- [{ "at": horodatage, "status": …, "note": … }]
  events jsonb not null default '[]'::jsonb check (jsonb_typeof(events) = 'array'),
  siren text check (siren is null or siren ~ '^[0-9]{9}$'),
  submitted_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists sci_dossiers_user_name on public.sci_dossiers (user_id, lower(btrim(name)));
create index if not exists sci_dossiers_status on public.sci_dossiers (status, submitted_at desc);
alter table public.sci_dossiers enable row level security;
drop policy if exists sci_dossiers_read on public.sci_dossiers;
create policy sci_dossiers_read on public.sci_dossiers for select to authenticated using (user_id = auth.uid() or public.iz_is_admin());
drop policy if exists sci_dossiers_insert on public.sci_dossiers;
create policy sci_dossiers_insert on public.sci_dossiers for insert to authenticated with check (user_id = auth.uid());
drop policy if exists sci_dossiers_update on public.sci_dossiers;
create policy sci_dossiers_update on public.sci_dossiers for update to authenticated using (user_id = auth.uid() and status = 'brouillon') with check (user_id = auth.uid());
drop policy if exists sci_dossiers_delete on public.sci_dossiers;
create policy sci_dossiers_delete on public.sci_dossiers for delete to authenticated using (user_id = auth.uid() and status = 'brouillon');
grant select, insert, update, delete on public.sci_dossiers to authenticated;

-- Le client ne change ni le statut, ni l'historique, ni le SIREN : seulement ses réponses et ses pièces, en brouillon.
create or replace function public.iz_sci_dossier_rules() returns trigger language plpgsql as $$
begin
  if current_setting('iz.sci_admin', true) = 'on' then
    new.updated_at := now(); new.version := coalesce(old.version, 0) + 1; return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'brouillon'; new.events := '[]'::jsonb; new.siren := null; new.submitted_at := null; new.version := 1;
    return new;
  end if;
  new.status := old.status; new.events := old.events; new.siren := old.siren; new.submitted_at := old.submitted_at; new.user_id := old.user_id;
  new.updated_at := now(); new.version := old.version + 1;
  return new;
end $$;
drop trigger if exists iz_sci_dossier_rules on public.sci_dossiers;
create trigger iz_sci_dossier_rules before insert or update on public.sci_dossiers for each row execute function public.iz_sci_dossier_rules();

-- Paiement encaissé (webhook, clé de service) : achats enregistrés, dossier envoyé, support prévenu. Idempotent.
create or replace function public.iz_sci_dossier_paid(p_user uuid, p_dossier uuid, p_session text, p_amount int, p_with_creation boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; c app_config;
begin
  select * into d from sci_dossiers where id = p_dossier and user_id = p_user for update;
  if d.id is null then raise exception 'Dossier introuvable.'; end if;
  insert into purchases (user_id, kind, stripe_session_id, amount_cents, note)
  values (p_user, 'frais_legaux_sci', p_session, coalesce(p_amount, 0), 'Dossier ' || d.name)
  on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  if p_with_creation then
    insert into purchases (user_id, kind, stripe_session_id, amount_cents, note, used_at, used_for)
    values (p_user, 'creation_sci', p_session, 0, 'Payée avec les frais légaux (montant total sur la ligne frais légaux)', now(), btrim(d.name))
    on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  end if;
  if d.status <> 'brouillon' then return; end if;
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set status = 'envoye', submitted_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'status', 'envoye', 'note', 'Dossier envoyé et payé'))
  where id = d.id;
  perform set_config('iz.sci_admin', 'off', true);
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], 'Création de SCI clé en main : dossier à traiter',
      format(E'Le dossier « %s » vient d''être envoyé et payé (%s €).\nÀ traiter dans Administration › Dossiers SCI : relecture, annonce légale, dépôt au guichet unique.', d.name, to_char(coalesce(p_amount, 0) / 100.0, 'FM999990D00')),
      'sci_dossier:' || p_session)
    on conflict (dedupe_key) do nothing;
  end if;
end $$;
revoke all on function public.iz_sci_dossier_paid(uuid, uuid, text, int, boolean) from public, anon, authenticated;

-- Étape suivante d'un dossier (administrateur) : historique, SIREN, e-mail au client.
create or replace function public.iz_admin_sci_dossier(p_dossier uuid, p_status text, p_note text default null, p_siren text default null)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; v_email text; v_msg text;
begin
  if not public.iz_is_admin() then raise exception 'Réservé à l''administrateur.' using errcode = '42501'; end if;
  if p_status not in ('envoye', 'annonce', 'depose', 'regularisation', 'immatricule', 'annule') then raise exception 'Statut inconnu.' using errcode = '22023'; end if;
  if p_siren is not null and replace(p_siren, ' ', '') !~ '^[0-9]{9}$' then raise exception 'SIREN invalide (9 chiffres).' using errcode = '22023'; end if;
  if p_status = 'immatricule' and coalesce(replace(p_siren, ' ', ''), '') = '' then raise exception 'Indiquez le SIREN.' using errcode = '22023'; end if;
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set status = p_status, siren = coalesce(replace(p_siren, ' ', ''), siren),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'status', p_status, 'note', nullif(btrim(coalesce(p_note, '')), '')))
  where id = p_dossier and status <> 'brouillon' returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  if d.id is null then raise exception 'Dossier introuvable ou pas encore envoyé.'; end if;
  select email into v_email from auth.users where id = d.user_id;
  v_msg := case p_status
    when 'envoye' then 'Votre dossier est bien reçu : nous le relisons.'
    when 'annonce' then 'L’annonce légale de constitution est commandée.'
    when 'depose' then 'Le dossier est déposé au guichet unique. Le greffe l’instruit en général en une à deux semaines.'
    when 'regularisation' then 'Le greffe demande un complément : voir la note ci-dessous et votre dossier dans Immo-Zen.'
    when 'immatricule' then format('Votre SCI est immatriculée (SIREN %s). Le Kbis vous est transmis ; ajoutez la SCI à vos sociétés dans Immo-Zen.', d.siren)
    else 'Votre dossier est clos.' end;
  if v_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (d.user_id, 'dossier_sci', array[v_email], format('Création de %s : %s', d.name, case p_status when 'immatricule' then 'SCI immatriculée' when 'regularisation' then 'complément demandé' else 'le dossier avance' end),
      v_msg || coalesce(E'\n\n' || nullif(btrim(coalesce(p_note, '')), ''), '') || E'\n\nSuivre le dossier : https://immo-zen.fr/app/#/creer-sci',
      'sci_dossier:' || d.id || ':' || jsonb_array_length(d.events));
  end if;
  return d;
end $$;
revoke all on function public.iz_admin_sci_dossier(uuid, text, text, text) from public, anon;
grant execute on function public.iz_admin_sci_dossier(uuid, text, text, text) to authenticated;

-- L'administrateur lit les pièces d'un dossier envoyé, et seulement celles du dossier (dossier du titulaire du fichier).
create or replace function public.iz_admin_can_read_sci(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select public.iz_is_admin() and exists (
    select 1 from sci_dossiers s, jsonb_each(s.pieces) e
    where s.status <> 'brouillon' and s.user_id::text = (storage.foldername(p_name))[1] and e.value ->> 'path' = p_name)
$$;
revoke all on function public.iz_admin_can_read_sci(text) from public, anon;
grant execute on function public.iz_admin_can_read_sci(text) to authenticated;
drop policy if exists iz_documents_admin_sci_read on storage.objects;
create policy iz_documents_admin_sci_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.iz_admin_can_read_sci(name));

notify pgrst, 'reload schema';
