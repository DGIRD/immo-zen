-- Création de SCI (22/12/2026) :
--  * messagerie du dossier (bouton « Contact ») : le client écrit, contact@immo-zen.fr (app_config.support_email) reçoit
--    le message par e-mail (réponse directe possible : reply_to = e-mail du client) ; l'administrateur répond dans
--    Administration › Dossiers SCI et le client est prévenu par e-mail ;
--  * trace par e-mail au support de chaque étape enregistrée par Immo-Zen (iz_admin_sci_dossier).
-- Annulation : rollback/20261222000200_messages_sci.down.sql

create table if not exists public.sci_messages (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.sci_dossiers(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author text not null default 'client' check (author in ('client', 'immozen')),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists sci_messages_dossier on public.sci_messages (dossier_id, created_at);
alter table public.sci_messages enable row level security;
drop policy if exists sci_messages_read on public.sci_messages;
create policy sci_messages_read on public.sci_messages for select to authenticated using (user_id = auth.uid() or public.iz_is_admin());
drop policy if exists sci_messages_insert on public.sci_messages;
create policy sci_messages_insert on public.sci_messages for insert to authenticated
  with check (user_id = auth.uid() and author = 'client' and exists (select 1 from public.sci_dossiers s where s.id = dossier_id and s.user_id = auth.uid()));
grant select, insert on public.sci_messages to authenticated;

-- Message du client : e-mail à contact@immo-zen.fr (limité à 20 messages par heure et par compte).
create or replace function public.iz_sci_message_notify() returns trigger language plpgsql security definer set search_path = public as $$
declare c app_config; v_email text; v_name text;
begin
  if new.author <> 'client' then return new; end if;
  if (select count(*) from sci_messages where user_id = new.user_id and author = 'client' and created_at > now() - interval '1 hour') > 20 then
    raise exception 'Trop de messages en une heure : réessayez plus tard ou écrivez à contact@immo-zen.fr.' using errcode = 'P0001';
  end if;
  select * into c from app_config limit 1;
  select email into v_email from auth.users where id = new.user_id;
  select name into v_name from sci_dossiers where id = new.dossier_id;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, reply_to, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], format('Création de %s : message du client', v_name),
      format(E'%s écrit au sujet de la création de « %s » :\n\n%s\n\nRépondez à ce mail ou dans Administration › Dossiers SCI.', coalesce(v_email, 'Le client'), v_name, new.body),
      case when v_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(v_email) <= 200 then v_email end,
      'sci_message:' || new.id)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.iz_sci_message_notify() from public, anon, authenticated;
drop trigger if exists iz_sci_message_notify on public.sci_messages;
create trigger iz_sci_message_notify before insert on public.sci_messages for each row execute function public.iz_sci_message_notify();

-- Réponse d'Immo-Zen (administrateur) : message enregistré, client prévenu par e-mail.
create or replace function public.iz_admin_sci_message(p_dossier uuid, p_body text)
returns sci_messages language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; m sci_messages; v_email text;
begin
  if not public.iz_is_admin() then raise exception 'Réservé à l''administrateur.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 4000 then raise exception 'Message vide ou trop long.' using errcode = '22023'; end if;
  select * into d from sci_dossiers where id = p_dossier;
  if d.id is null then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
  insert into sci_messages (dossier_id, user_id, author, body) values (d.id, d.user_id, 'immozen', btrim(p_body)) returning * into m;
  select email into v_email from auth.users where id = d.user_id;
  if v_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (d.user_id, 'dossier_sci', array[v_email], format('Création de %s : réponse d''Immo-Zen', d.name),
      btrim(p_body) || E'\n\nRépondre ou suivre le dossier : https://immo-zen.fr/app/#/creer-sci',
      'sci_message:' || m.id)
    on conflict (dedupe_key) do nothing;
  end if;
  return m;
end $$;
revoke all on function public.iz_admin_sci_message(uuid, text) from public, anon;
grant execute on function public.iz_admin_sci_message(uuid, text) to authenticated;

create or replace function public.iz_admin_sci_dossier(p_dossier uuid, p_status text, p_note text default null, p_siren text default null)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; v_email text; v_msg text; c app_config;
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
  -- trace de chaque action d'Immo-Zen (22/12/2026)
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], format('[Trace SCI] %s : %s', d.name, p_status),
      format(E'Action Immo-Zen enregistrée le %s (heure de Paris) par %s.\nDossier : %s (compte %s)\nNouveau statut : %s%s\nNote envoyée au client : %s',
        to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), coalesce((select email from auth.users where id = auth.uid()), 'administrateur'),
        d.name, coalesce(v_email, '—'), p_status, case when d.siren is not null then ' (SIREN ' || d.siren || ')' else '' end, coalesce(nullif(btrim(coalesce(p_note, '')), ''), '—')),
      'sci_trace:' || d.id || ':' || jsonb_array_length(d.events))
    on conflict (dedupe_key) do nothing;
  end if;
  return d;
end $$;
revoke all on function public.iz_admin_sci_dossier(uuid, text, text, text) from public, anon;
grant execute on function public.iz_admin_sci_dossier(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
