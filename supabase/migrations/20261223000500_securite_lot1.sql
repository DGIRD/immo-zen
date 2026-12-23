-- =====================================================================
-- Immo-Zen – Sécurité, lot 1.
-- 1. Double authentification de l'administration : dès qu'un administrateur a enregistré son application de codes,
--    les droits d'administration demandent une session validée par un code (niveau « aal2 » du jeton).
--    Il peut la suspendre depuis son compte (code de moins de 10 minutes exigé) puis la réactiver.
-- 2. Plafonds quotidiens d'envoi par compte : relances de loyer (50) et demandes de signature (40, vérifié par la fonction serveur).
-- 3. Relance : envoyée aux adresses des locataires du bail seulement.
-- Annulation : rollback/20261223000500_securite_lot1.down.sql
-- =====================================================================

-- ---------- double authentification ----------
create table if not exists public.mfa_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  suspended_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.mfa_settings enable row level security;
revoke all on public.mfa_settings from anon, authenticated;   -- lue et écrite par les fonctions ci-dessous seulement

/* Session acceptable : code vérifié, ou aucun appareil enregistré, ou double authentification suspendue. */
create or replace function public.iz_mfa_ok()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified')
      or exists (select 1 from mfa_settings s where s.user_id = auth.uid() and s.suspended_at is not null)
$$;
revoke all on function public.iz_mfa_ok() from public, anon, authenticated;

create or replace function public.iz_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid()) and iz_mfa_ok()
$$;

create or replace function public.iz_require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from admins where user_id = auth.uid()) then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if not iz_mfa_ok() then
    raise exception 'Code de double authentification demandé : rouvrez l''administration et saisissez-le.' using errcode = '42501';
  end if;
end $$;

/* État affiché dans « Compte » et à l'entrée de l'administration. */
create or replace function public.iz_mfa_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified'),
    'suspended_at', (select s.suspended_at from mfa_settings s where s.user_id = auth.uid()),
    'ok', iz_mfa_ok())
$$;
revoke all on function public.iz_mfa_status() from public, anon;
grant execute on function public.iz_mfa_status() to authenticated;

/* Suspension : code vérifié depuis moins de 10 minutes, pour qu'un mot de passe volé ou un appareil resté ouvert n'y suffise pas. */
create or replace function public.iz_mfa_suspend(p_suspend boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_last bigint;
begin
  if not exists (select 1 from admins where user_id = auth.uid()) then
    raise exception 'Réservé aux administrateurs.' using errcode = '42501';
  end if;
  if p_suspend is null then raise exception 'Choix manquant.' using errcode = 'check_violation'; end if;
  if p_suspend then
    select max((a ->> 'timestamp')::bigint) into v_last
      from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a where a ->> 'method' = 'totp';
    if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' or coalesce(v_last, 0) < extract(epoch from now()) - 600 then
      raise exception 'Saisissez un code de votre application pour suspendre la double authentification.' using errcode = '42501';
    end if;
  end if;
  insert into mfa_settings (user_id, suspended_at) values (auth.uid(), case when p_suspend then now() end)
  on conflict (user_id) do update set suspended_at = excluded.suspended_at, updated_at = now();
  insert into admin_audit (admin_id, action, details)
  values (auth.uid(), case when p_suspend then 'double_authentification_suspendue' else 'double_authentification_reactivee' end, '{}'::jsonb);
end $$;
revoke all on function public.iz_mfa_suspend(boolean) from public, anon;
grant execute on function public.iz_mfa_suspend(boolean) to authenticated;

-- ---------- plafonds d'envoi ----------
create table if not exists public.mail_quota (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('relance', 'signature')),
  day date not null,
  sent int not null default 0,
  primary key (user_id, kind, day)
);
alter table public.mail_quota enable row level security;
revoke all on public.mail_quota from anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant all on public.mail_quota, public.mfa_settings to service_role'; end if;
end $$;

/* Réserve p_count envois pour la journée (heure de Paris) ; false si le plafond serait dépassé. Une seule requête : pas de contournement par envois simultanés. */
create or replace function public.iz_take_mail_quota(p_user uuid, p_kind text, p_count int, p_max int)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_day date := iz_today_paris();
begin
  if p_count < 1 or p_count > p_max then return false; end if;
  delete from mail_quota where user_id = p_user and day < v_day - 30;
  insert into mail_quota as q (user_id, kind, day, sent) values (p_user, p_kind, v_day, p_count)
  on conflict (user_id, kind, day) do update set sent = q.sent + excluded.sent where q.sent + excluded.sent <= p_max;
  return found;
end $$;
revoke all on function public.iz_take_mail_quota(uuid, text, int, int) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.iz_take_mail_quota(uuid, text, int, int) to service_role';
  end if;
end $$;

-- Envoi d'une relance validée par le propriétaire (après aperçu) : locataires du bail seulement, 50 par jour et par compte
create or replace function public.iz_queue_reminder(p_reminder uuid)
returns public.reminders language plpgsql security definer set search_path = public as $$
declare m reminders%rowtype; v_due numeric; v_to text[];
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
  select array_agg(distinct trim(t.email)) into v_to
    from lease_tenants lt join tenants t on t.id = lt.tenant_id
   where lt.lease_id = m.lease_id and lower(trim(t.email)) in (select lower(trim(r)) from unnest(m.recipients) r);
  if v_to is null then
    raise exception 'L''adresse de cette relance n''est plus celle d''un locataire du bail : préparez une nouvelle relance.' using errcode = 'check_violation';
  end if;
  if not iz_take_mail_quota(m.user_id, 'relance', 1, 50) then
    raise exception 'Vous avez déjà envoyé 50 relances aujourd''hui : réessayez demain.' using errcode = 'check_violation';
  end if;
  insert into email_outbox (user_id, kind, to_emails, subject, body_text, reminder_id, lease_id, dedupe_key)
  values (m.user_id, 'relance', v_to, m.subject, m.body, m.id, m.lease_id, 'relance:' || m.id)
  on conflict (dedupe_key) do nothing;
  update reminders set status = 'a_envoyer', recipients = v_to where id = m.id returning * into m;
  return m;
end $$;
