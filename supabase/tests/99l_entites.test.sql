-- Tests SQL : structures de détention (18/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('fd000000-0000-0000-0000-000000000001', 'bailleur-ent@example.test', now()),
  ('fd000000-0000-0000-0000-000000000002', 'autre-ent@example.test', now());

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.entities (id, name, kind, siren, members)
  values ('fd100000-0000-0000-0000-000000000001', 'SCI Test', 'sci_is', '123456789', '[{"name":"A","share":95},{"name":"B","share":5}]');
insert into public.properties (id, title, status, entity_id) values ('fd200000-0000-0000-0000-000000000001', 'T2 en SCI', 'acquis', 'fd100000-0000-0000-0000-000000000001');
select tests.ok((select entity_id = 'fd100000-0000-0000-0000-000000000001' from public.properties where id = 'fd200000-0000-0000-0000-000000000001'), 'bien rattaché à la SCI');
update public.entities set name = 'SCI Test bis' where id = 'fd100000-0000-0000-0000-000000000001';
select tests.ok((select version = 2 from public.entities), 'structure : version incrémentée');
select tests.fails($q$ insert into public.entities (name, kind, siren) values ('X', 'sci_is', '12') $q$, 'structure : SIREN à 9 chiffres');
select tests.fails($q$ insert into public.entities (name, kind) values ('X', 'societe_civile') $q$, 'structure : type contrôlé');
select tests.fails($q$ insert into public.entities (name, kind, fiscal_year_end) values ('X', 'sci_is', '13-01') $q$, 'structure : clôture MM-JJ');
select tests.fails($q$ insert into public.entities (name, kind, members) values ('X', 'sci_is', '{}') $q$, 'structure : associés en liste');
delete from public.entities where id = 'fd100000-0000-0000-0000-000000000001';
select tests.ok((select entity_id is null from public.properties where id = 'fd200000-0000-0000-0000-000000000001'), 'structure supprimée : bien conservé, détaché');
insert into public.entities (id, name, kind) values ('fd100000-0000-0000-0000-000000000002', 'Indivision', 'indivision');
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) = 0 from public.entities), 'autre compte : aucune structure visible');
insert into public.properties (id, title, status) values ('fd200000-0000-0000-0000-000000000002', 'Bien autre', 'acquis');
select tests.fails($q$ update public.properties set entity_id = 'fd100000-0000-0000-0000-000000000002' where id = 'fd200000-0000-0000-0000-000000000002' $q$,
  'autre compte : impossible de rattacher un bien à la structure d''un autre');
rollback;
begin;
set local role anon;
select tests.fails($q$ select count(*) from public.entities $q$, 'visiteur anonyme : aucun accès aux structures');
rollback;

select 'Tests SQL structures passés' as fin;
