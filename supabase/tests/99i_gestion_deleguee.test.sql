-- Tests SQL : gestion déléguée (mandats, candidatures, demandes, relevés), 05/12/2026.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('f9c00000-0000-0000-0000-000000000001', 'gestion-admin@example.test', now()),
  ('f9c00000-0000-0000-0000-000000000002', 'gestion-abonne@example.test', now());
insert into public.admins (user_id) values ('f9c00000-0000-0000-0000-000000000001');

-- ---------- administrateur
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9c00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.properties (id, title, status) values ('f9c10000-0000-0000-0000-000000000001', 'T2 Boucry', 'acquis'), ('f9c10000-0000-0000-0000-000000000002', 'Studio', 'acquis');
insert into public.management_mandates (id, property_id, mandant_name, number) values ('f9c20000-0000-0000-0000-000000000001', 'f9c10000-0000-0000-0000-000000000001', 'Jean Dupont', 42);
insert into public.management_mandates (id, property_id, mandant_name) values ('f9c20000-0000-0000-0000-000000000002', 'f9c10000-0000-0000-0000-000000000002', 'SCI Les Tilleuls');
select tests.ok((select array_agg(number order by number) = array[1, 2] from public.management_mandates), 'registre : numéros chronologiques attribués par le serveur (la valeur envoyée est ignorée)');
update public.management_mandates set number = 7, mandant_name = 'Jean Dupont-Martin' where id = 'f9c20000-0000-0000-0000-000000000001';
select tests.ok((select number = 1 and version = 2 from public.management_mandates where id = 'f9c20000-0000-0000-0000-000000000001'), 'registre : numéro non modifiable, version incrémentée');
select tests.ok((select fee_gestion_pct = 0.049 and fee_gestion_min = 29.90 and fee_location_pct = 0.80 and fee_gli_pct = 0.025 and exclusivity_days = 60
                   from public.management_mandates where id = 'f9c20000-0000-0000-0000-000000000001'), 'honoraires par défaut : 4,9 % (min. 29,90 €), location 80 %, GLI 2,5 %, exclusivité 60 jours');
select tests.fails($q$ update public.management_mandates set status = 'resilie' where id = 'f9c20000-0000-0000-0000-000000000001' $q$, 'résiliation : date de fin obligatoire');
select tests.fails($q$ insert into public.management_mandates (property_id, mandant_name, fee_gestion_pct) values ('f9c10000-0000-0000-0000-000000000001', 'X', 0.5) $q$, 'honoraires de gestion plafonnés (30 %)');
update public.management_mandates set status = 'actif', signed_on = '2026-07-29' where id = 'f9c20000-0000-0000-0000-000000000001';
select tests.fails($q$ delete from public.management_mandates where id = 'f9c20000-0000-0000-0000-000000000001' $q$, 'registre : un mandat actif ne se supprime pas');
delete from public.management_mandates where id = 'f9c20000-0000-0000-0000-000000000002';
select tests.ok((select count(*) = 1 from public.management_mandates), 'brouillon supprimable');

insert into public.management_applications (mandate_id, name, monthly_income) values ('f9c20000-0000-0000-0000-000000000001', 'Candidat A', 4500);
select tests.fails($q$ insert into public.management_applications (mandate_id, name, status) values ('f9c20000-0000-0000-0000-000000000001', 'Candidat B', 'refusee') $q$, 'candidature refusée : motif obligatoire');
insert into public.management_requests (mandate_id, title, quotes) values ('f9c20000-0000-0000-0000-000000000001', 'Fuite sous évier', '[{"supplier":"Plombier","amount":180,"chosen":true}]');
select tests.ok((select status = 'nouvelle' and urgency = 'normale' from public.management_requests), 'demande créée');

insert into public.management_statements (id, mandate_id, month, collected, fees, payout) values ('f9c30000-0000-0000-0000-000000000001', 'f9c20000-0000-0000-0000-000000000001', '2026-10-01', 1050, 77.70, 972.30);
select tests.fails($q$ insert into public.management_statements (mandate_id, month) values ('f9c20000-0000-0000-0000-000000000001', '2026-10-01') $q$, 'relevé : un seul par mandat et par mois');
select tests.fails($q$ insert into public.management_statements (mandate_id, month) values ('f9c20000-0000-0000-0000-000000000001', '2026-10-15') $q$, 'relevé : premier jour du mois');
update public.management_statements set status = 'verse', paid_on = '2026-10-08' where id = 'f9c30000-0000-0000-0000-000000000001';
select tests.fails($q$ update public.management_statements set payout = 0 where id = 'f9c30000-0000-0000-0000-000000000001' $q$, 'relevé versé : verrouillé');
select tests.fails($q$ delete from public.management_statements where id = 'f9c30000-0000-0000-0000-000000000001' $q$, 'relevé versé : non supprimable');
commit;

-- ---------- abonné non administrateur : aucun accès, même à ses propres lignes
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9c00000-0000-0000-0000-000000000002","role":"authenticated"}', true);
insert into public.properties (id, title, status) values ('f9c10000-0000-0000-0000-000000000003', 'Bien abonné', 'acquis');
select tests.ok((select count(*) = 0 from public.management_mandates), 'abonné : ne voit aucun mandat');
select tests.ok((select count(*) = 0 from public.management_requests), 'abonné : ne voit aucune demande');
select tests.fails($q$ insert into public.management_mandates (property_id, mandant_name) values ('f9c10000-0000-0000-0000-000000000003', 'Moi') $q$, 'abonné : création de mandat refusée (réservé à l''administrateur)');
select tests.fails($q$ insert into public.management_requests (mandate_id, title) values ('f9c20000-0000-0000-0000-000000000001', 'Intrusion') $q$, 'abonné : demande sur le mandat d''un autre compte refusée');
rollback;

-- ---------- administrateur : un mandat ne vise que ses propres biens
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9c00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.fails($q$ insert into public.management_mandates (property_id, mandant_name) values ('f9c10000-0000-0000-0000-000000000099', 'X') $q$, 'mandat : bien inexistant ou d''un autre compte refusé');
rollback;

delete from public.admins where user_id = 'f9c00000-0000-0000-0000-000000000001';
select 'Tests SQL gestion déléguée passés' as fin;
