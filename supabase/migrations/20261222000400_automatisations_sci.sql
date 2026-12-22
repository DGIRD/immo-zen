-- Création de SCI : automatisations après la signature des statuts (22/12/2026, demandées par David)
--  1. contrôle automatique des pièces (lecture assistée au dépôt, résultat dans pieces.<clé>.check) : résumé dans
--     l'e-mail « dossier à traiter » ;
--  2. lien direct vers le dossier dans les e-mails au support (#/admin?onglet=dossiers&dossier=<id>) : devis puis
--     commande de l'annonce légale en un clic (l'ouverture du lien ne commande rien) ;
--  3. (dossier INPI en zip : dans l'application) ;
--  4. relances : pièce refusée par Immo-Zen (client prévenu, nouveau dépôt possible, rappel tous les 3 jours) ;
--     dossier sans avancée depuis 3 jours : alerte au support (tâche quotidienne immozen-suivi-sci) ;
--  5. SCI immatriculée : ajoutée aux sociétés du client (si sa formule le permet), client prévenu.
-- Chaque action d'Immo-Zen reste tracée par e-mail à contact@immo-zen.fr (app_config.support_email).
-- Annulation : rollback/20261222000400_automatisations_sci.down.sql

alter table public.sci_dossiers add column if not exists refused jsonb not null default '{}'::jsonb check (jsonb_typeof(refused) = 'object');

-- le client ne change pas non plus la liste des pièces refusées
create or replace function public.iz_sci_dossier_rules() returns trigger language plpgsql as $$
begin
  if current_setting('iz.sci_admin', true) = 'on' then
    new.updated_at := now(); new.version := coalesce(old.version, 0) + 1; return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'brouillon'; new.events := '[]'::jsonb; new.siren := null; new.submitted_at := null; new.fees_paid_at := null; new.refused := '{}'::jsonb; new.version := 1;
    return new;
  end if;
  new.status := old.status; new.events := old.events; new.siren := old.siren; new.submitted_at := old.submitted_at; new.user_id := old.user_id;
  new.fees_paid_at := old.fees_paid_at; new.refused := old.refused;
  new.updated_at := now(); new.version := old.version + 1;
  return new;
end $$;

-- Résumé du contrôle automatique des pièces (une ligne par pièce contrôlée).
create or replace function public.iz_sci_checks_text(p_pieces jsonb) returns text language sql immutable set search_path = public as $$
  select coalesce(string_agg(format('- %s : %s', p.value ->> 'title',
      case when p.value -> 'check' ->> 'ok' = 'true' then 'conforme'
           when p.value -> 'check' ->> 'ok' = 'false' then 'à vérifier (' || coalesce((select string_agg(n, ' ') from jsonb_array_elements_text(p.value -> 'check' -> 'notes') n), '') || ')'
           else coalesce(p.value -> 'check' -> 'notes' ->> 0, 'à relire à la main') end), E'\n' order by p.key), 'aucune pièce contrôlée automatiquement')
  from jsonb_each(coalesce(p_pieces, '{}'::jsonb)) p
  where jsonb_typeof(p.value) = 'object' and p.value ? 'check';
$$;
revoke all on function public.iz_sci_checks_text(jsonb) from public, anon, authenticated;

create or replace function public.iz_sci_dossier_submit_internal(p_dossier uuid, p_note text, p_dedupe text)
returns void language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; c app_config; v_checks text;
begin
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set status = 'envoye', submitted_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'status', 'envoye', 'note', p_note))
  where id = p_dossier and status = 'brouillon' and fees_paid_at is not null returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  if d.id is null then return; end if;
  v_checks := iz_sci_checks_text(d.pieces);
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], 'Création de SCI clé en main : dossier à traiter',
      format(E'Le dossier « %s » vient d''être envoyé (frais légaux payés).\n\nOuvrir le dossier (relecture, devis et commande de l''annonce légale chez Pappers, dépôt au guichet unique) :\n%s\n\nOuvrir ce lien ne commande rien : l''annonce n''est commandée qu''après vérification du devis et clic sur « Commander l’annonce ».\n\nContrôle automatique des pièces :\n%s', d.name, 'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || d.id, v_checks),
      p_dedupe)
    on conflict (dedupe_key) do nothing;
  end if;
end $$;
revoke all on function public.iz_sci_dossier_submit_internal(uuid, text, text) from public, anon, authenticated;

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
      format(E'%s écrit au sujet de la création de « %s » :\n\n%s\n\nRépondez à ce mail, ou dans le dossier :\n%s', coalesce(v_email, 'Le client'), v_name, new.body, 'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || new.dossier_id),
      case when v_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(v_email) <= 200 then v_email end,
      'sci_message:' || new.id)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.iz_sci_message_notify() from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. Pièce refusée par Immo-Zen : client prévenu (message + e-mail), nouveau dépôt possible pour cette pièce
-- ---------------------------------------------------------------------
create or replace function public.iz_admin_sci_piece_refuse(p_dossier uuid, p_key text, p_reason text)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; v_email text; v_label text; c app_config;
begin
  if not public.iz_is_admin() then raise exception 'Réservé à l''administrateur.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 1000 then raise exception 'Indiquez le motif du refus.' using errcode = '22023'; end if;
  if char_length(coalesce(p_key, '')) not between 1 and 200 then raise exception 'Pièce inconnue.' using errcode = '22023'; end if;
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set refused = refused || jsonb_build_object(p_key, jsonb_build_object('reason', btrim(p_reason), 'at', now()))
  where id = p_dossier and status not in ('brouillon', 'immatricule', 'annule') returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  if d.id is null then raise exception 'Dossier introuvable, pas encore envoyé ou clos.' using errcode = '22023'; end if;
  v_label := coalesce(d.pieces -> p_key ->> 'title', p_key);
  insert into sci_messages (dossier_id, user_id, author, body)
  values (d.id, d.user_id, 'immozen', format(E'Pièce à remplacer : %s\nMotif : %s\nDéposez la pièce corrigée dans « Créer une SCI », étape « Envoi du dossier ».', v_label, btrim(p_reason)));
  select email into v_email from auth.users where id = d.user_id;
  if v_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (d.user_id, 'dossier_sci', array[v_email], format('Création de %s : une pièce est à remplacer', d.name),
      format(E'Une pièce de votre dossier ne peut pas être transmise au greffe en l''état.\n\nPièce : %s\nMotif : %s\n\nDéposez la pièce corrigée : https://immo-zen.fr/app/#/creer-sci', v_label, btrim(p_reason)),
      'sci_refus:' || d.id || ':' || p_key || ':' || extract(epoch from now())::bigint)
    on conflict (dedupe_key) do nothing;
  end if;
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], format('[Trace SCI] %s : pièce refusée', d.name),
      format(E'Pièce refusée le %s (heure de Paris) par %s.\nPièce : %s\nMotif : %s\nDossier : %s',
        to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), coalesce((select email from auth.users where id = auth.uid()), 'administrateur'), v_label, btrim(p_reason),
        'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || d.id),
      'sci_trace_refus:' || d.id || ':' || p_key || ':' || extract(epoch from now())::bigint)
    on conflict (dedupe_key) do nothing;
  end if;
  return d;
end $$;
revoke all on function public.iz_admin_sci_piece_refuse(uuid, text, text) from public, anon;
grant execute on function public.iz_admin_sci_piece_refuse(uuid, text, text) to authenticated;

-- Nouveau dépôt d'une pièce refusée par le client (dossier envoyé) : support prévenu avec le lien du dossier.
create or replace function public.iz_sci_piece_replace(p_dossier uuid, p_key text, p_piece jsonb)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; c app_config;
begin
  if auth.uid() is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  select * into d from sci_dossiers where id = p_dossier and user_id = auth.uid() for update;
  if d.id is null then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
  if not (d.refused ? p_key) then raise exception 'Cette pièce n''est pas à remplacer.' using errcode = '22023'; end if;
  if jsonb_typeof(p_piece) <> 'object' or split_part(coalesce(p_piece ->> 'path', ''), '/', 1) <> auth.uid()::text or char_length(coalesce(p_piece ->> 'title', '')) not between 1 and 200 then
    raise exception 'Pièce invalide.' using errcode = '22023';
  end if;
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set pieces = pieces || jsonb_build_object(p_key, p_piece), refused = refused - p_key where id = d.id returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], format('Création de %s : pièce redéposée', d.name),
      format(E'Le client a déposé une nouvelle version de la pièce « %s ».\n%s\n\nOuvrir le dossier : %s', p_piece ->> 'title',
        'Contrôle automatique : ' || coalesce(iz_sci_checks_text(jsonb_build_object(p_key, p_piece)), '—'), 'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || d.id),
      'sci_redepot:' || d.id || ':' || p_key || ':' || extract(epoch from now())::bigint)
    on conflict (dedupe_key) do nothing;
  end if;
  return d;
end $$;
revoke all on function public.iz_sci_piece_replace(uuid, text, jsonb) from public, anon;
grant execute on function public.iz_sci_piece_replace(uuid, text, jsonb) to authenticated;

-- Tâche quotidienne : rappel au client d'une pièce refusée (tous les 3 jours), alerte au support pour un dossier
-- sans avancée depuis 3 jours (puis tous les 3 jours).
create or replace function public.iz_sci_followups() returns int language plpgsql security definer set search_path = public as $$
declare c app_config; r record; n int := 0; v_email text; v_days int;
begin
  select * into c from app_config limit 1;
  for r in
    select d.id, d.user_id, d.name, k.key, k.value ->> 'reason' as reason, (k.value ->> 'at')::timestamptz as at, d.pieces -> k.key ->> 'title' as title
    from sci_dossiers d, jsonb_each(d.refused) k
    where d.status not in ('brouillon', 'immatricule', 'annule') and (k.value ->> 'at')::timestamptz < now() - interval '3 days'
  loop
    v_days := floor(extract(epoch from now() - r.at) / 86400)::int;
    select email into v_email from auth.users where id = r.user_id;
    if v_email is not null then
      insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
      values (r.user_id, 'dossier_sci', array[v_email], format('Rappel – création de %s : une pièce est à remplacer', r.name),
        format(E'Votre dossier attend toujours la pièce corrigée : %s.\nMotif : %s\n\nDéposez-la ici : https://immo-zen.fr/app/#/creer-sci\nUne question ? Répondez à ce message ou utilisez le bouton « Contact ».', coalesce(r.title, r.key), r.reason),
        'sci_rappel_piece:' || r.id || ':' || r.key || ':' || (v_days / 3))
      on conflict (dedupe_key) do nothing;
      if found then n := n + 1; end if;
    end if;
  end loop;
  if c.support_email is not null then
    for r in
      select d.id, d.name, d.status,
        greatest(d.submitted_at, (select max((e ->> 'at')::timestamptz) from jsonb_array_elements(d.events) e),
                 (select max(m.created_at) from sci_messages m where m.dossier_id = d.id and m.author = 'immozen')) as last_at
      from sci_dossiers d where d.status in ('envoye', 'annonce', 'depose', 'regularisation')
    loop
      continue when r.last_at is null or r.last_at > now() - interval '3 days';
      v_days := floor(extract(epoch from now() - r.last_at) / 86400)::int;
      insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
      values (null, 'alerte_exploitation', array[c.support_email], format('[Suivi SCI] %s : aucune avancée depuis %s jours', r.name, v_days),
        format(E'Le dossier « %s » (statut : %s) n''a pas avancé depuis le %s.\nOuvrir le dossier : %s',
          r.name, r.status, to_char(r.last_at at time zone 'Europe/Paris', 'DD/MM/YYYY'), 'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || r.id),
        'sci_inactif:' || r.id || ':' || (v_days / 3))
      on conflict (dedupe_key) do nothing;
      if found then n := n + 1; end if;
    end loop;
  end if;
  return n;
end $$;
revoke all on function public.iz_sci_followups() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'immozen-suivi-sci';
    perform cron.schedule('immozen-suivi-sci', '30 7 * * *', 'select public.iz_sci_followups()');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. SCI immatriculée : ajoutée aux sociétés du client (si sa formule le permet) ; étapes tracées au support
-- ---------------------------------------------------------------------
create or replace function public.iz_admin_sci_dossier(p_dossier uuid, p_status text, p_note text default null, p_siren text default null)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; v_email text; v_msg text; c app_config; v_entity text := '';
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
  if p_status = 'immatricule' then
    if exists (select 1 from entities where user_id = d.user_id and siren = d.siren) then
      v_entity := 'La SCI figure déjà dans vos sociétés.';
    else
      begin
        insert into entities (user_id, name, kind, siren, created_on, members, notes)
        values (d.user_id, left(btrim(d.name), 160), case when d.data ->> 'taxRegime' = 'is' then 'sci_is' else 'sci_ir' end, d.siren, current_date,
          coalesce((
            with p as (
              select case when x -> 'company' ->> 'name' is not null and btrim(x -> 'company' ->> 'name') <> '' then btrim(x -> 'company' ->> 'name')
                          else btrim(concat_ws(' ', x ->> 'civility', x ->> 'firstName', upper(x ->> 'lastName'))) end as name,
                     coalesce((x ->> 'cash')::numeric, 0) + coalesce((x -> 'inKind' ->> 'value')::numeric, 0) as v
              from jsonb_array_elements(coalesce(d.data -> 'partners', '[]'::jsonb)) x
            )
            select jsonb_agg(jsonb_build_object('name', left(name, 160), 'share', case when (select sum(v) from p) > 0 then round(v * 100 / (select sum(v) from p), 2) else null end, 'current_account', 0))
            from (select * from p limit 30) p
          ), '[]'::jsonb),
          'Ajoutée automatiquement à l''immatriculation (création de SCI Immo-Zen). Vérifiez les quotes-parts.');
        v_entity := 'Elle a été ajoutée à vos sociétés dans Immo-Zen (rubrique « Sociétés »).';
      exception when others then
        v_entity := 'Ajoutez-la à vos sociétés dans Immo-Zen (rubrique « Sociétés ») : votre formule actuelle ne permet pas de le faire automatiquement.';
      end;
    end if;
  end if;
  select email into v_email from auth.users where id = d.user_id;
  v_msg := case p_status
    when 'envoye' then 'Votre dossier est bien reçu : nous le relisons.'
    when 'annonce' then 'L’annonce légale de constitution est commandée.'
    when 'depose' then 'Le dossier est déposé au guichet unique. Le greffe l’instruit en général en une à deux semaines.'
    when 'regularisation' then 'Le greffe demande un complément : voir la note ci-dessous et votre dossier dans Immo-Zen.'
    when 'immatricule' then format('Votre SCI est immatriculée (SIREN %s). Le Kbis est rangé dans vos documents dès sa réception. %s', d.siren, v_entity)
    else 'Votre dossier est clos.' end;
  if v_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (d.user_id, 'dossier_sci', array[v_email], format('Création de %s : %s', d.name, case p_status when 'immatricule' then 'SCI immatriculée' when 'regularisation' then 'complément demandé' else 'le dossier avance' end),
      v_msg || coalesce(E'\n\n' || nullif(btrim(coalesce(p_note, '')), ''), '') || E'\n\nSuivre le dossier : https://immo-zen.fr/app/#/creer-sci',
      'sci_dossier:' || d.id || ':' || jsonb_array_length(d.events));
  end if;
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], format('[Trace SCI] %s : %s', d.name, p_status),
      format(E'Action Immo-Zen enregistrée le %s (heure de Paris) par %s.\nDossier : %s (compte %s)\nNouveau statut : %s%s\nNote envoyée au client : %s%s\nOuvrir le dossier : %s',
        to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'), coalesce((select email from auth.users where id = auth.uid()), 'administrateur'),
        d.name, coalesce(v_email, '—'), p_status, case when d.siren is not null then ' (SIREN ' || d.siren || ')' else '' end, coalesce(nullif(btrim(coalesce(p_note, '')), ''), '—'),
        case when v_entity <> '' then E'\nSociétés du client : ' || v_entity else '' end, 'https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=' || d.id),
      'sci_trace:' || d.id || ':' || jsonb_array_length(d.events))
    on conflict (dedupe_key) do nothing;
  end if;
  return d;
end $$;
revoke all on function public.iz_admin_sci_dossier(uuid, text, text, text) from public, anon;
grant execute on function public.iz_admin_sci_dossier(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
