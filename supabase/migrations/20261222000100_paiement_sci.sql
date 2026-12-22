-- Paiement de la création de SCI (choix de David, 22/12/2026) :
--  * la création (99 € HT, 79 € HT en Pro) se paie avant le téléchargement des statuts, même pendant la phase de
--    lancement (enforce_subscription = false) ; seul l'administrateur télécharge sans payer ;
--  * les frais légaux (290 € HT) se paient à l'envoi du dossier, ou d'avance avec la création (« tout payer
--    maintenant ») : sci_dossiers.fees_paid_at, puis envoi sans nouveau paiement (iz_sci_submit).
-- Annulation : rollback/20261222000100_paiement_sci.down.sql
create or replace function public.iz_use_sci_credit(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_name text := lower(btrim(coalesce(p_name, ''))); v_id uuid;
begin
  if u is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  if char_length(v_name) = 0 or char_length(v_name) > 160 then raise exception 'Dénomination invalide.' using errcode = '22023'; end if;
  if exists (select 1 from admins where user_id = u) then return jsonb_build_object('ok', true, 'reason', 'administrateur'); end if;
  perform pg_advisory_xact_lock(hashtextextended('iz_sci:' || u::text, 0));
  if exists (select 1 from purchases where user_id = u and kind = 'creation_sci' and lower(used_for) = v_name) then
    return jsonb_build_object('ok', true, 'reason', 'deja_payee');
  end if;
  select id into v_id from purchases where user_id = u and kind = 'creation_sci' and used_at is null order by created_at limit 1 for update;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'a_payer'); end if;
  update purchases set used_at = now(), used_for = btrim(p_name) where id = v_id;
  return jsonb_build_object('ok', true, 'reason', 'credit_utilise');
end $$;
revoke all on function public.iz_use_sci_credit(text) from public, anon;
grant execute on function public.iz_use_sci_credit(text) to authenticated;

alter table public.sci_dossiers add column if not exists fees_paid_at timestamptz;

-- Le client ne change ni le statut, ni l'historique, ni le SIREN, ni le paiement : seulement ses réponses et ses pièces, en brouillon.
create or replace function public.iz_sci_dossier_rules() returns trigger language plpgsql as $$
begin
  if current_setting('iz.sci_admin', true) = 'on' then
    new.updated_at := now(); new.version := coalesce(old.version, 0) + 1; return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'brouillon'; new.events := '[]'::jsonb; new.siren := null; new.submitted_at := null; new.fees_paid_at := null; new.version := 1;
    return new;
  end if;
  new.status := old.status; new.events := old.events; new.siren := old.siren; new.submitted_at := old.submitted_at; new.user_id := old.user_id;
  new.fees_paid_at := old.fees_paid_at;
  new.updated_at := now(); new.version := old.version + 1;
  return new;
end $$;

-- un brouillon dont les frais légaux sont payés ne se supprime plus (le paiement y est rattaché)
drop policy if exists sci_dossiers_delete on public.sci_dossiers;
create policy sci_dossiers_delete on public.sci_dossiers for delete to authenticated using (user_id = auth.uid() and status = 'brouillon' and fees_paid_at is null);

-- Envoi d'un dossier payé : statut « envoyé », historique, support prévenu (appelé par le webhook ou par le client).
create or replace function public.iz_sci_dossier_submit_internal(p_dossier uuid, p_note text, p_dedupe text)
returns void language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; c app_config;
begin
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set status = 'envoye', submitted_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'status', 'envoye', 'note', p_note))
  where id = p_dossier and status = 'brouillon' and fees_paid_at is not null returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  if d.id is null then return; end if;
  select * into c from app_config limit 1;
  if c.support_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (null, 'alerte_exploitation', array[c.support_email], 'Création de SCI clé en main : dossier à traiter',
      format(E'Le dossier « %s » vient d''être envoyé (frais légaux payés).\nÀ traiter dans Administration › Dossiers SCI : relecture, annonce légale, dépôt au guichet unique.', d.name),
      p_dedupe)
    on conflict (dedupe_key) do nothing;
  end if;
end $$;
revoke all on function public.iz_sci_dossier_submit_internal(uuid, text, text) from public, anon, authenticated;

-- Paiement encaissé (webhook, clé de service) : achats enregistrés, frais légaux marqués payés ; envoi du dossier
-- sauf paiement d'avance (p_submit = false, à l'étape des statuts). Idempotent.
drop function if exists public.iz_sci_dossier_paid(uuid, uuid, text, int, boolean);
create or replace function public.iz_sci_dossier_paid(p_user uuid, p_dossier uuid, p_session text, p_amount int, p_with_creation boolean, p_submit boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; c app_config;
begin
  select * into d from sci_dossiers where id = p_dossier and user_id = p_user for update;
  if d.id is null then raise exception 'Dossier introuvable.'; end if;
  insert into purchases (user_id, kind, stripe_session_id, amount_cents, note, used_at, used_for)
  values (p_user, 'frais_legaux_sci', p_session, coalesce(p_amount, 0), 'Dossier ' || d.name, now(), d.id::text)
  on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  if p_with_creation then
    insert into purchases (user_id, kind, stripe_session_id, amount_cents, note, used_at, used_for)
    values (p_user, 'creation_sci', p_session, 0, 'Payée avec les frais légaux (montant total sur la ligne frais légaux)', now(), btrim(d.name))
    on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  end if;
  if d.fees_paid_at is null then
    perform set_config('iz.sci_admin', 'on', true);
    update sci_dossiers set fees_paid_at = now() where id = d.id;
    perform set_config('iz.sci_admin', 'off', true);
  end if;
  if p_submit then
    perform iz_sci_dossier_submit_internal(d.id, 'Dossier envoyé et payé', 'sci_dossier:' || p_session);
  else
    select * into c from app_config limit 1;
    if c.support_email is not null then
      insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
      values (null, 'alerte_exploitation', array[c.support_email], 'Création de SCI : création et frais légaux payés d''avance',
        format(E'Le client du dossier « %s » a payé la création et les frais légaux (%s €) avant de signer ses statuts.\nLe dossier sera à traiter à son envoi (Administration › Dossiers SCI).', d.name, to_char(coalesce(p_amount, 0) / 100.0, 'FM999990D00')),
        'sci_avance:' || p_session)
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
end $$;
revoke all on function public.iz_sci_dossier_paid(uuid, uuid, text, int, boolean, boolean) from public, anon, authenticated;

-- Envoi par le client d'un dossier dont les frais légaux sont déjà payés.
create or replace function public.iz_sci_submit(p_dossier uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d sci_dossiers;
begin
  if auth.uid() is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  select * into d from sci_dossiers where id = p_dossier and user_id = auth.uid() for update;
  if d.id is null then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
  if d.status <> 'brouillon' then return; end if;
  if d.fees_paid_at is null then raise exception 'Frais légaux à régler avant l''envoi.' using errcode = 'P0001'; end if;
  perform iz_sci_dossier_submit_internal(d.id, 'Dossier envoyé (frais légaux payés d''avance)', 'sci_envoi:' || d.id);
end $$;
revoke all on function public.iz_sci_submit(uuid) from public, anon;
grant execute on function public.iz_sci_submit(uuid) to authenticated;

notify pgrst, 'reload schema';
