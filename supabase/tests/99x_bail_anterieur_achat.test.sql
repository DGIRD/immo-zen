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
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-05-31') = 3, 'achat le 12/03 : prorata de mars, avril et mai');
select tests.ok((select min(period_start) = '2026-04-01' and min(rent_amount) = 900 from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001' and not purchase_prorata), 'achat le 12/03 : premier mois entier en avril');
select tests.ok((select period_start = '2026-03-12' and period_end = '2026-03-31' and rent_amount = 580.65 and charges_amount = 32.26 from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001' and purchase_prorata), 'mois de l''achat : 20 jours sur 31');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-05-31') = 0, 'mois de l''achat : relance sans doublon');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000002', '2026-05-31') = 3, 'achat le 01/03 : mars compté');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000003', '2026-05-31') = 3, 'bail postérieur à l''achat : inchangé');
select tests.ok((select min(period_start) from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000003') = '2026-03-20', 'bail postérieur à l''achat : prorata du premier mois conservé');
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000004', '2026-05-31') = 1, 'bail terminé à la fin du mois de l''achat : prorata seul');
-- date d'achat avancée : ancien prorata remplacé par le mois entier
update public.properties set acquired_at = '2026-02-10' where id = 'e7100000-0000-0000-0000-000000000001';
select public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-05-31');
select tests.ok((select string_agg(to_char(period_start, 'DD/MM') || ':' || rent_amount, ' ' order by period_start) from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001')
  = '10/02:610.71 01/03:900.00 01/04:900.00 01/05:900.00', 'date d''achat corrigée : prorata déplacé, mars entier');
update public.properties set acquired_at = '2026-03-12' where id = 'e7100000-0000-0000-0000-000000000001';
-- mois de l'achat déjà couvert par un loyer entier : pas de seconde ligne
insert into public.leases (id, property_id, start_date, rent_hc, charges_amount, receipt_auto_send, reminder_enabled, owner_confirmation_email) values
  ('e7200000-0000-0000-0000-000000000005', 'e7100000-0000-0000-0000-000000000001', '2020-05-10', 900, 50, true, true, true);
insert into public.rent_charges (lease_id, kind, period_start, period_end, due_date, rent_amount, charges_amount) values
  ('e7200000-0000-0000-0000-000000000005', 'loyer', '2026-03-01', '2026-03-31', '2026-03-05', 900, 50);
select public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000005', '2026-03-31');
select tests.ok((select count(*) from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000005') = 1, 'mois de l''achat déjà suivi en entier : pas de prorata en plus');
delete from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000005';
select public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000005', '2026-03-31');
commit;

-- ni e-mail de confirmation, ni relance, ni quittance automatique sur le mois de l'achat
select public.iz_daily_tasks('2026-03-14');
select public.iz_daily_tasks('2026-03-31');
select tests.ok(not exists (select 1 from public.email_outbox where lease_id = 'e7200000-0000-0000-0000-000000000005')
  and not exists (select 1 from public.reminders where lease_id = 'e7200000-0000-0000-0000-000000000005'), 'mois de l''achat : ni confirmation ni relance');
insert into public.payments (id, user_id, lease_id, amount, paid_on) values ('e7400000-0000-0000-0000-000000000001', 'e7000000-0000-0000-0000-000000000001', 'e7200000-0000-0000-0000-000000000005', 612.91, '2026-03-12');
insert into public.payment_allocations (user_id, payment_id, charge_id, amount)
  select user_id, 'e7400000-0000-0000-0000-000000000001', id, 612.91 from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000005';
select tests.ok(not exists (select 1 from public.receipts where lease_id = 'e7200000-0000-0000-0000-000000000005'), 'mois de l''achat réglé : pas de quittance automatique');

-- point de départ général plus tardif que l'achat : il l'emporte
insert into public.user_settings (user_id, rental_settings) values ('e7000000-0000-0000-0000-000000000001', '{"ledger_start_mode":"date","ledger_start_date":"2026-06-01"}')
  on conflict (user_id) do update set rental_settings = excluded.rental_settings;
delete from public.rent_charges where lease_id = 'e7200000-0000-0000-0000-000000000001';
select tests.ok(public.iz_generate_rent_charges('e7200000-0000-0000-0000-000000000001', '2026-07-31') = 2, 'réglage général postérieur à l''achat : juin et juillet');

select 'Tests SQL bail antérieur à l’achat passés' as fin;
