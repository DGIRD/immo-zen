-- Annulation de 20261222000100_paiement_sci.sql : statuts gratuits pendant la phase de lancement, frais légaux payés à l'envoi seulement.
create or replace function public.iz_use_sci_credit(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c app_config; v_name text := lower(btrim(coalesce(p_name, ''))); v_id uuid;
begin
  if u is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  if char_length(v_name) = 0 or char_length(v_name) > 160 then raise exception 'Dénomination invalide.' using errcode = '22023'; end if;
  select * into c from app_config limit 1;
  if not coalesce(c.enforce_subscription, false) then return jsonb_build_object('ok', true, 'reason', 'lancement'); end if;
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

drop function if exists public.iz_sci_submit(uuid);
drop function if exists public.iz_sci_dossier_paid(uuid, uuid, text, int, boolean, boolean);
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
drop function if exists public.iz_sci_dossier_submit_internal(uuid, text, text);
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
drop policy if exists sci_dossiers_delete on public.sci_dossiers;
create policy sci_dossiers_delete on public.sci_dossiers for delete to authenticated using (user_id = auth.uid() and status = 'brouillon');
alter table public.sci_dossiers drop column if exists fees_paid_at;
notify pgrst, 'reload schema';
