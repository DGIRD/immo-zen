-- Annule 20261223000400_admin_a_traiter.sql (les marques « traité » sont effacées ; les prospects indésirables redeviennent « perdu »).
drop function if exists public.iz_admin_incident_done(text, text, boolean);
drop function if exists public.iz_admin_email_retry(uuid);
drop function if exists public.iz_admin_purchase_done(uuid);
drop function if exists public.iz_admin_incidents();
create or replace function public.iz_admin_incidents()
returns table (kind text, at timestamptz, status text, detail text, user_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  perform iz_require_admin();
  return query
    (select 'email'::text, coalesce(o.sent_at, o.scheduled_at), o.status, left(coalesce(o.last_error, ''), 300) || ' (' || o.kind || ', ' || o.attempts || ' essai(s))', o.user_id
       from email_outbox o where o.status = 'echec' or (o.status = 'a_envoyer' and o.attempts > 0)
      order by 2 desc limit 200)
    union all
    (select 'tache'::text, j.started_at, j.status, j.job || ' : ' || left(j.details::text, 300), null::uuid
       from job_runs j where j.status <> 'ok' order by 2 desc limit 100)
    union all
    (select 'stripe'::text, e.received_at, e.status, e.type || coalesce(' : ' || e.error, ''), e.user_id
       from stripe_events e where e.status = 'erreur' order by 2 desc limit 100);
end $$;
revoke all on function public.iz_admin_incidents() from public, anon;
grant execute on function public.iz_admin_incidents() to authenticated;
drop table if exists public.incident_acks;
update public.platform_leads set status = 'perdu' where status = 'spam';
alter table public.platform_leads drop constraint if exists platform_leads_status_check;
alter table public.platform_leads add constraint platform_leads_status_check check (status in ('nouveau','contacte','demo','converti','perdu'));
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
    'Détail et suivi : Administration → Incidents ({{APP_URL}}#/admin).' || chr(10) ||
    'Chaque incident n’est signalé qu’une fois. Un e-mail en échec peut être renvoyé après correction de l’adresse ; un événement Stripe en erreur est renvoyé automatiquement par Stripe pendant 3 jours.',
    'alerte:' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'))
  on conflict (dedupe_key) do nothing;
  return v_count;
end $$;
revoke all on function public.iz_ops_check() from public, anon, authenticated;
notify pgrst, 'reload schema';
