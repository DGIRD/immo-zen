-- Tests SQL : administration « À traiter » (23/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('e5000000-0000-0000-0000-000000000001', 'admin-traiter@example.test', now()), ('e5000000-0000-0000-0000-000000000002', 'client-traiter@example.test', now());
insert into public.admins (user_id) values ('e5000000-0000-0000-0000-000000000001');
insert into public.email_outbox (id, user_id, kind, to_emails, subject, body_text, dedupe_key, status, attempts, last_error) values
  ('e5e00000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'quittance', array['x@example.test'], 'Essai', 'Essai', 'traiter:1', 'echec', 5, 'Adresse refusée');
insert into public.purchases (id, user_id, kind, amount_cents) values ('e5a00000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'bilan_structuration', 29000);
insert into public.ops_alerts (kind, ref) values ('email', 'e5e00000-0000-0000-0000-000000000001') on conflict do nothing;

-- un abonné n'a accès à rien
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e5000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
do $$
declare q text;
begin
  foreach q in array array['select * from public.iz_admin_incidents()', 'select public.iz_admin_incident_done(''email'', ''x'')',
    'select public.iz_admin_email_retry(''e5e00000-0000-0000-0000-000000000001'')', 'select public.iz_admin_purchase_done(''e5a00000-0000-0000-0000-000000000001'')', 'select * from public.incident_acks'] loop
    begin execute q; exception when others then continue; end;
    raise exception 'ÉCHEC : ouvert à un abonné : %', q;
  end loop;
end $$;
select tests.ok(true, 'à traiter : fermé aux abonnés');
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e5000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select handled_at is null and kind = 'email' from public.iz_admin_incidents() where ref = 'e5e00000-0000-0000-0000-000000000001'), 'incident : référence, pas encore traité');
select public.iz_admin_incident_done('email', 'e5e00000-0000-0000-0000-000000000001');
select tests.ok((select handled_at is not null from public.iz_admin_incidents() where ref = 'e5e00000-0000-0000-0000-000000000001'), 'incident : marqué traité');
select public.iz_admin_incident_done('email', 'e5e00000-0000-0000-0000-000000000001', false);
select tests.ok((select handled_at is null from public.iz_admin_incidents() where ref = 'e5e00000-0000-0000-0000-000000000001'), 'incident : rouvert');
select public.iz_admin_email_retry('e5e00000-0000-0000-0000-000000000001');
do $$ begin
  begin perform public.iz_admin_email_retry('e5e00000-0000-0000-0000-000000000001'); exception when others then return; end;
  raise exception 'ÉCHEC : e-mail relancé deux fois';
end $$;
select public.iz_admin_purchase_done('e5a00000-0000-0000-0000-000000000001');
insert into public.platform_leads (name, status) values ('Robot', 'spam');
select tests.ok((select count(*) = 1 from public.platform_leads where name = 'Robot' and status = 'spam'), 'prospect : indésirable');
select tests.ok((select count(*) = 4 from public.admin_audit where admin_id = 'e5000000-0000-0000-0000-000000000001'), 'à traiter : chaque action au journal');
commit;

select tests.ok((select status = 'a_envoyer' and attempts = 0 and last_error is null from public.email_outbox where id = 'e5e00000-0000-0000-0000-000000000001'), 'e-mail relancé : remis en file');
select tests.ok(not exists (select 1 from public.ops_alerts where ref = 'e5e00000-0000-0000-0000-000000000001'), 'e-mail relancé : un nouvel échec sera signalé');
select tests.ok((select used_at is not null from public.purchases where id = 'e5a00000-0000-0000-0000-000000000001'), 'bilan : rendu');
update public.email_outbox set status = 'echec' where id = 'e5e00000-0000-0000-0000-000000000001';
select public.iz_ops_check();
select tests.ok(exists (select 1 from public.email_outbox where kind = 'alerte_exploitation' and body_text like '%#/admin?onglet=incidents%'), 'alerte : lien vers les incidents');

select 'Tests SQL à traiter passés' as fin;
