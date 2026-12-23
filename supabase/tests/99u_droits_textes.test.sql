-- Tests SQL : droits resserrés et e-mails de bienvenue (23/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'), 'droits : aucun accès direct aux tables pour un visiteur');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')), 'droits : pas de vidage de table pour un compte connecté');
select tests.ok(not exists (
  select 1 from unnest(array['iz__plan_refuse', 'iz__tenant_leases', 'iz_access_state', 'iz_charge_receipted', 'iz_require_admin', 'iz_plan_check_contact', 'iz_plan_check_property', 'iz_plan_check_scenario']) n
  join pg_proc p on p.proname = n and p.pronamespace = 'public'::regnamespace
  where has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')), 'droits : fonctions internes fermées');
select tests.ok(not has_table_privilege('authenticated', 'public.' || t, p), 'droits : ' || p || ' retiré sur ' || t)
  from (values ('plan_tiers', 'insert'), ('plan_tiers', 'delete'), ('rent_cap_zones', 'update'), ('tdfc_submissions', 'insert'), ('tdfc_mandates', 'update'), ('sci_messages', 'delete'), ('site_subscribers', 'update'), ('site_visits', 'select'), ('plans', 'update')) x(t, p);
select tests.ok(has_column_privilege('authenticated', 'public.plans', 'stripe_price_id', 'update') and not has_column_privilege('authenticated', 'public.plans', 'code', 'update')
  and has_table_privilege('authenticated', 'public.plan_tiers', 'update') and has_table_privilege('authenticated', 'public.properties', 'insert, update, delete')
  and has_table_privilege('authenticated', 'public.site_subscribers', 'delete'), 'droits : réglages de l''administrateur et saisies conservés');
create table public.essai_droits (id int);
select tests.ok(not has_table_privilege('authenticated', 'public.essai_droits', 'select') and not has_table_privilege('anon', 'public.essai_droits', 'select'), 'droits : une nouvelle table est fermée par défaut');
drop table public.essai_droits;

select tests.ok(not exists (select 1 from generate_series(1, 3) s, public.iz_welcome_message(s, gen_random_uuid()) m where m.subject || m.body ~ '30 jours|69 €|3 biens|fin de l’essai'), 'bienvenue : plus d''essai de 30 jours ni d''ancien prix');
select tests.ok((select m.body ~ 'sans limite de durée' and m.body ~ '5 projets d’achat' from public.iz_welcome_message(3, gen_random_uuid()) m), 'bienvenue : offre gratuite sans limite de durée');

select 'Tests SQL droits et textes passés' as fin;
