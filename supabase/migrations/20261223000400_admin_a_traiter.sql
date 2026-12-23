-- =====================================================================
-- Immo-Zen – Administration « À traiter ».
-- 1. Incidents : chaque ligne porte sa référence et peut être marquée « traitée » ; un e-mail en échec peut être relancé.
-- 2. Prospects : statut « indésirable » (bouton « Indésirable »), y compris pour les messages déjà écartés par le filtre du site.
-- 3. Bilan de structuration payé : « rendu » une fois envoyé au client.
-- 4. L'e-mail d'alerte ouvre directement l'onglet Incidents.
-- Chaque action est réservée à l'administrateur et inscrite au journal.
-- Annulation : rollback/20261223000400_admin_a_traiter.down.sql
-- =====================================================================

-- ---------- incidents traités ----------
create table if not exists public.incident_acks (
  kind text not null check (kind in ('email', 'tache', 'stripe')),
  ref text not null check (char_length(ref) <= 200),
  handled_at timestamptz not null default now(),
  handled_by uuid,
  primary key (kind, ref)
);
alter table public.incident_acks enable row level security;
revoke all on public.incident_acks from anon, authenticated;   -- lue et écrite par les fonctions ci-dessous seulement
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant all on public.incident_acks to service_role'; end if;
end $$;

drop function if exists public.iz_admin_incidents();
create function public.iz_admin_incidents()
returns table (kind text, at timestamptz, status text, detail text, user_id uuid, ref text, handled_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform iz_require_admin();
  return query
  select x.kind, x.at, x.status, x.detail, x.user_id, x.ref, a.handled_at
    from (
      (select 'email'::text as kind, coalesce(o.sent_at, o.scheduled_at) as at, o.status, left(coalesce(o.last_error, ''), 300) || ' (' || o.kind || ', ' || o.attempts || ' essai(s))' as detail, o.user_id, o.id::text as ref
         from email_outbox o where o.status = 'echec' or (o.status = 'a_envoyer' and o.attempts > 0)
        order by 2 desc limit 200)
      union all
      (select 'tache'::text, j.started_at, j.status, j.job || ' : ' || left(j.details::text, 300), null::uuid, j.id::text
         from job_runs j where j.status <> 'ok' order by 2 desc limit 100)
      union all
      (select 'stripe'::text, e.received_at, e.status, e.type || coalesce(' : ' || e.error, ''), e.user_id, e.id
         from stripe_events e where e.status = 'erreur' order by 2 desc limit 100)
    ) x
    left join incident_acks a on a.kind = x.kind and a.ref = x.ref
   order by x.at desc;
end $$;

create or replace function public.iz_admin_incident_done(p_kind text, p_ref text, p_done boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform iz_require_admin();
  if p_done then
    insert into incident_acks (kind, ref, handled_by) values (p_kind, p_ref, auth.uid()) on conflict (kind, ref) do nothing;
  else
    delete from incident_acks where kind = p_kind and ref = p_ref;
  end if;
  insert into admin_audit (admin_id, action, details) values (auth.uid(), case when p_done then 'incident_traite' else 'incident_rouvert' end, jsonb_build_object('type', p_kind, 'ref', p_ref));
end $$;

/* E-mail abandonné : remis en file, il repart au prochain passage (5 minutes au plus). Un nouvel échec est signalé de nouveau. */
create or replace function public.iz_admin_email_retry(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_kind text;
begin
  perform iz_require_admin();
  update email_outbox set status = 'a_envoyer', attempts = 0, last_error = null, scheduled_at = now()
   where id = p_id and status = 'echec' returning user_id, kind into v_user, v_kind;
  if v_kind is null then raise exception 'Cet e-mail n''est plus en échec.'; end if;
  delete from incident_acks where kind = 'email' and ref = p_id::text;
  delete from ops_alerts where kind = 'email' and ref = p_id::text;
  insert into admin_audit (admin_id, action, target_user, details) values (auth.uid(), 'email_relance', v_user, jsonb_build_object('email', p_id, 'type', v_kind));
end $$;

-- ---------- prospects ----------
alter table public.platform_leads drop constraint if exists platform_leads_status_check;
alter table public.platform_leads add constraint platform_leads_status_check check (status in ('nouveau','contacte','demo','converti','perdu','spam'));

-- ---------- bilan de structuration rendu ----------
create or replace function public.iz_admin_purchase_done(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  perform iz_require_admin();
  update purchases set used_at = now(), used_for = 'Bilan rendu' where id = p_id and kind = 'bilan_structuration' and used_at is null returning user_id into v_user;
  if v_user is null then raise exception 'Bilan introuvable ou déjà rendu.'; end if;
  insert into admin_audit (admin_id, action, target_user, details) values (auth.uid(), 'bilan_rendu', v_user, jsonb_build_object('achat', p_id));
end $$;

revoke all on function public.iz_admin_incidents(), public.iz_admin_incident_done(text, text, boolean), public.iz_admin_email_retry(uuid), public.iz_admin_purchase_done(uuid) from public, anon;
grant execute on function public.iz_admin_incidents(), public.iz_admin_incident_done(text, text, boolean), public.iz_admin_email_retry(uuid), public.iz_admin_purchase_done(uuid) to authenticated;

-- ---------- e-mail d'alerte : lien vers l'onglet Incidents ----------
create or replace function public.iz_ops_check()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_to text;
  v_lines text[] := '{}';
  v_count int := 0;
  r record;
begin
  -- nouveaux incidents, jamais signalés
  for r in
    select 'email'::text as kind, o.id::text as ref,
           'E-mail « ' || o.kind || ' » abandonné après ' || o.attempts || ' essais : ' || left(coalesce(o.last_error, 'erreur inconnue'), 200) as detail
      from email_outbox o
     where o.status = 'echec' and o.kind <> 'alerte_exploitation'
       and not exists (select 1 from ops_alerts a where a.kind = 'email' and a.ref = o.id::text)
    union all
    select 'stripe', e.id, 'Événement Stripe ' || e.type || ' en erreur : ' || left(coalesce(e.error, ''), 200)
      from stripe_events e
     where e.status = 'erreur'
       and not exists (select 1 from ops_alerts a where a.kind = 'stripe' and a.ref = e.id)
    union all
    select 'tache', j.id::text, 'Tâche serveur « ' || j.job || ' » en erreur : ' || left(coalesce(j.details::text, ''), 200)
      from job_runs j
     where j.status = 'erreur'
       and not exists (select 1 from ops_alerts a where a.kind = 'tache' and a.ref = j.id::text)
    union all
    select 'quotidienne', current_date::text, 'La tâche quotidienne (échéances, relances) n’a pas abouti depuis plus de 26 heures.'
     where exists (select 1 from job_runs where job = 'daily')
       and not exists (select 1 from job_runs where job = 'daily' and status = 'ok' and started_at > now() - interval '26 hours')
       and not exists (select 1 from ops_alerts a where a.kind = 'quotidienne' and a.ref = current_date::text)
    limit 50
  loop
    insert into ops_alerts (kind, ref, detail) values (r.kind, r.ref, r.detail) on conflict do nothing;
    v_lines := v_lines || ('- ' || r.detail);
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then return 0; end if;

  select coalesce(nullif(trim(support_email), ''), 'contact@immo-zen.fr') into v_to from app_config limit 1;
  insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
  values (null, 'alerte_exploitation', array[coalesce(v_to, 'contact@immo-zen.fr')],
    'Immo-Zen – ' || v_count || ' incident(s) à vérifier',
    'Bonjour,' || chr(10) || chr(10) ||
    'Les incidents suivants viennent d’être détectés sur Immo-Zen :' || chr(10) || chr(10) ||
    array_to_string(v_lines, chr(10)) || chr(10) || chr(10) ||
    'Détail et suivi : Administration → Incidents ({{APP_URL}}#/admin?onglet=incidents).' || chr(10) ||
    'Chaque incident n’est signalé qu’une fois. Un e-mail en échec peut être renvoyé après correction de l’adresse ; un événement Stripe en erreur est renvoyé automatiquement par Stripe pendant 3 jours.',
    'alerte:' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'))
  on conflict (dedupe_key) do nothing;
  return v_count;
end $$;
revoke all on function public.iz_ops_check() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'grant execute on function public.iz_ops_check() to service_role'; end if;
end $$;

notify pgrst, 'reload schema';
