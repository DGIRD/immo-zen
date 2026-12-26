-- Tests SQL : bail commencé avant l'achat du bien (26/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values ('e7000000-0000-0000-0000-000000000001', 'occupe@example.test', now());
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e7000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.properties (id, title, status, acquired_at) values
  ('e7100000-0000-0000-0000-000000000001', 'Acheté occupé le 12', 'acquis', '2026-03-12'),
  ('e7100000-0000-0000-0000-000000000002', 'Acheté occupé un 1er', 'acquis', '2026-03-01');
insert into public.leases (id, property_id, start_date, end_date, rent_hc, charges_amount) values
  ('e7200000-0000-0000-0000-000000000001', 'e7100000-0000-0000-0000-000000000001', '2020-05-10', null, 900, 50),
  ('e7200000-0000-0000-0000-000000000002', 'e7100000-0000-0000-0000-000000000002', '2020-05-10', null, 900, 50),
  ('e7200000-0000-0000-0000-000000000003', 'e7100000-0000-0000-0000-000000000001', '2026-03-20', null, 900, 50),
  ('e7200000-0000-0000-0000-000000000004', 'e7100000-0000-0000-0000-000000000001', '2020-05-10', '2026-03-31', 900, 50);
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-05-31') = 2, 'achat le 12/03 : avril et mai seulement');
select tests.ok((select min(period_start) = '2026-04-01' and min(rent_amount) = 900 from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001'), 'achat le 12/03 : première ligne en avril, mois entier');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000002', '2026-05-31') = 3, 'achat le 01/03 : mars compté');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000003', '2026-05-31') = 3, 'bail postérieur à l''achat : inchangé');
select tests.ok((select min(period_start) from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000003') = '2026-03-20', 'bail postérieur à l''achat : prorata du premier mois conservé');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000004', '2026-05-31') = 0, 'bail terminé avant le premier mois plein : aucune ligne');
commit;

-- point de départ général plus tardif que l'achat : il l'emporte
insert into public.user_settings (user_id, rental_settings) values ('e7000000-0000-0000-0000-000000000001', '{"ledger_start_mode":"date","ledger_start_date":"2026-06-01"}')
  on conflict (user_id) do update set rental_settings = excluded.rental_settings;
delete from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001';
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-07-31') = 2, 'réglage général postérieur à l''achat : juin et juillet');

select 'Tests SQL bail antérieur à l’achat passés' as fin;
