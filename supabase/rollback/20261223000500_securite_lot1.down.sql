-- Annule 20261223000500_securite_lot1.sql (l'administration ne demande plus de code ; plafonds d'envoi supprimés).
create or replace function public.iz_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid())
$$;
create or replace function public.iz_require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from admins where user_id = auth.uid()) then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
end $$;
create or replace function public.iz_queue_reminder(p_reminder uuid)
returns public.reminders language plpgsql security definer set search_path = public as $$
declare m reminders%rowtype; v_due numeric;
begin
  select * into m from reminders where id = p_reminder and user_id = auth.uid() for update;
  if not found then raise exception 'Relance introuvable.' using errcode = 'insufficient_privilege'; end if;
  if m.status <> 'brouillon' then raise exception 'Cette relance n''est plus un brouillon.' using errcode = 'check_violation'; end if;
  if cardinality(m.recipients) = 0 then raise exception 'Aucun destinataire : renseignez l''e-mail du locataire.' using errcode = 'check_violation'; end if;
  v_due := iz_charges_remaining(m.charge_ids);
  if v_due <= 0 then
    update reminders set status = 'annule', error = 'Dette réglée avant l''envoi' where id = m.id returning * into m;
    return m;
  end if;
  insert into email_outbox (user_id, kind, to_emails, subject, body_text, reminder_id, lease_id, dedupe_key)
  values (m.user_id, 'relance', m.recipients, m.subject, m.body, m.id, m.lease_id, 'relance:' || m.id)
  on conflict (dedupe_key) do nothing;
  update reminders set status = 'a_envoyer' where id = m.id returning * into m;
  return m;
end $$;
drop function if exists public.iz_mfa_suspend(boolean);
drop function if exists public.iz_mfa_status();
drop function if exists public.iz_mfa_ok();
drop function if exists public.iz_take_mail_quota(uuid, text, int, int);
drop table if exists public.mfa_settings;
drop table if exists public.mail_quota;
