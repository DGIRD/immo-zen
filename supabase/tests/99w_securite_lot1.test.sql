-- Tests SQL : sécurité, lot 1 (double authentification de l'administration, plafonds d'envoi, 23/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('e6000000-0000-0000-0000-000000000001', 'admin-mfa@example.test', now()), ('e6000000-0000-0000-0000-000000000002', 'abonne-mfa@example.test', now());
insert into public.admins (user_id) values ('e6000000-0000-0000-0000-000000000001');

-- ---------- aucun appareil enregistré : l'administrateur n'est pas bloqué
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
select tests.ok(public.iz_is_admin(), 'double authentification : sans appareil enregistré, administration ouverte');
select tests.ok((select not (s->>'enabled')::boolean and (s->>'ok')::boolean from public.iz_mfa_status() s), 'état : non activée');
select tests.fails($q$ select public.iz_mfa_suspend(true) $q$, 'suspension impossible sans code');
rollback;

-- ---------- appareil en cours d'enregistrement : pas encore de blocage ; vérifié : code exigé
insert into auth.mfa_factors (user_id, status) values ('e6000000-0000-0000-0000-000000000001', 'unverified');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
select tests.ok(public.iz_is_admin(), 'appareil non confirmé : administration ouverte');
rollback;
update auth.mfa_factors set status = 'verified' where user_id = 'e6000000-0000-0000-0000-000000000001';

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
select tests.ok(not public.iz_is_admin(), 'mot de passe seul : pas de droits d''administration');
select tests.ok((select is_admin from public.iz_my_access()), 'mot de passe seul : le menu Administration reste proposé');
select tests.ok((select (s->>'enabled')::boolean and not (s->>'ok')::boolean from public.iz_mfa_status() s), 'état : code demandé');
select tests.fails($q$ select * from public.iz_admin_users() $q$, 'mot de passe seul : liste des comptes refusée');
select tests.fails($q$ select * from public.iz_admin_incidents() $q$, 'mot de passe seul : incidents refusés');
select tests.ok((select count(*) = 0 from public.admin_audit), 'mot de passe seul : journal illisible');
select tests.fails($q$ select public.iz_mfa_suspend(true) $q$, 'mot de passe seul : suspension refusée');
select tests.fails($q$ insert into public.mfa_settings (user_id, suspended_at) values (auth.uid(), now()) $q$, 'réglage : écriture directe refusée');
select tests.fails($q$ select public.iz_mfa_ok() $q$, 'fonction interne : non exécutable');
-- jeton sans niveau : traité comme un mot de passe seul
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok(not public.iz_is_admin(), 'jeton sans niveau : refusé');
rollback;

-- ---------- code vérifié ; suspension puis réactivation
begin;
set local role authenticated;
select set_config('request.jwt.claims', format('{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2","amr":[{"method":"totp","timestamp":%s},{"method":"password","timestamp":%s}]}',
  extract(epoch from now())::bigint - 3600, extract(epoch from now())::bigint), true);
select tests.ok(public.iz_is_admin(), 'code vérifié : administration ouverte');
select tests.ok((select count(*) > 0 from public.iz_admin_users()), 'code vérifié : liste des comptes');
select tests.fails($q$ select public.iz_mfa_suspend(true) $q$, 'suspension : code de plus de 10 minutes refusé');
select set_config('request.jwt.claims', format('{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2","amr":[{"method":"totp","timestamp":%s}]}', extract(epoch from now())::bigint - 30), true);
select public.iz_mfa_suspend(true);
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
select tests.ok(public.iz_is_admin(), 'suspendue : administration ouverte sans code');
select tests.ok((select s->>'suspended_at' is not null and (s->>'ok')::boolean from public.iz_mfa_status() s), 'état : suspendue');
select public.iz_mfa_suspend(false);
select tests.ok(not public.iz_is_admin(), 'réactivée : code de nouveau demandé');
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}', true);
select tests.ok((select count(*) = 2 from public.admin_audit where action like 'double_authentification_%'), 'suspension et réactivation inscrites au journal');
-- un abonné
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal2"}', true);
select tests.ok(not public.iz_is_admin(), 'abonné : jamais administrateur');
select tests.fails($q$ select public.iz_mfa_suspend(false) $q$, 'abonné : réglage réservé aux administrateurs');
select tests.fails($q$ select public.iz_take_mail_quota(auth.uid(), 'relance', 1, 1000) $q$, 'plafond : compteur non accessible');
select tests.fails($q$ select * from public.mail_quota $q$, 'plafond : table non lisible');
rollback;

-- ---------- plafonds et destinataires des relances
begin;
select tests.ok(public.iz_take_mail_quota('e6000000-0000-0000-0000-000000000002', 'signature', 39, 40), 'plafond : 39 sur 40 acceptés');
select tests.ok(not public.iz_take_mail_quota('e6000000-0000-0000-0000-000000000002', 'signature', 2, 40), 'plafond : dépassement refusé en bloc');
select tests.ok(public.iz_take_mail_quota('e6000000-0000-0000-0000-000000000002', 'signature', 1, 40), 'plafond : dernier envoi accepté');
select tests.ok(not public.iz_take_mail_quota('e6000000-0000-0000-0000-000000000002', 'signature', 1, 40), 'plafond : atteint');
select tests.ok(not public.iz_take_mail_quota('e6000000-0000-0000-0000-000000000002', 'relance', 0, 40), 'plafond : nombre nul refusé');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e6000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
insert into public.properties (id, title, status, acquired_at) values ('e6100000-0000-0000-0000-000000000001', 'T2 relance', 'acquis', '1989-01-01');
insert into public.leases (id, property_id, start_date, rent_hc, charges_amount) values ('e6200000-0000-0000-0000-000000000001', 'e6100000-0000-0000-0000-000000000001', '2026-01-01', 800, 0);
insert into public.tenants (id, first_name, last_name, email) values ('e6300000-0000-0000-0000-000000000001', 'Léa', 'Martin', 'Lea.Mfa@example.test');
insert into public.lease_tenants (lease_id, tenant_id) values ('e6200000-0000-0000-0000-000000000001', 'e6300000-0000-0000-0000-000000000001');
select public.iz_generate_rent_charges('e6200000-0000-0000-0000-000000000001', '2026-03-31');
insert into public.reminders (id, lease_id, subject, body, recipients, charge_ids)
  select ('e640000' || g || '-0000-0000-0000-000000000001')::uuid, 'e6200000-0000-0000-0000-000000000001', 'Rappel', 'Bonjour',
         case g when 1 then array['inconnu@example.test'] when 2 then array['lea.mfa@example.test', 'inconnu@example.test'] else array['lea.mfa@example.test'] end,
         (select array_agg(id) from public.rent_charges where lease_id = 'e6200000-0000-0000-0000-000000000001')
    from generate_series(1, 3) g;
select tests.fails($q$ select public.iz_queue_reminder('e6400001-0000-0000-0000-000000000001') $q$, 'relance : destinataire étranger au bail refusé');
select tests.ok((select recipients = array['Lea.Mfa@example.test'] from public.iz_queue_reminder('e6400002-0000-0000-0000-000000000001')), 'relance : seuls les locataires du bail la reçoivent');
reset role;
update public.mail_quota set sent = 50 where kind = 'relance';
set local role authenticated;
select tests.fails($q$ select public.iz_queue_reminder('e6400003-0000-0000-0000-000000000001') $q$, 'relance : 50 par jour au plus');
rollback;
\echo 'Tests sécurité lot 1 passés.'
