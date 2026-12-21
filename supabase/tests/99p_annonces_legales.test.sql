-- Tests SQL : annonces légales commandées par API (21/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('e2000000-0000-0000-0000-000000000001', 'al-a@example.test', now()),
  ('e2000000-0000-0000-0000-000000000002', 'al-b@example.test', now());
insert into public.sci_dossiers (id, user_id, name) values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'SCI Annonce');

-- rôle service (fonction annonce-legale) : verrou avant l'appel, puis mise à jour
insert into public.legal_notice_orders (id, dossier_id, user_id, mode, departement, journal_id, type_id, content)
values ('e2a00000-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'production', '94', 'j1', 't1', 'Avis de constitution : SCI Annonce, capital 1 000 euros.');
select tests.fails($q$ insert into public.legal_notice_orders (dossier_id, user_id, mode, departement, journal_id, type_id, content)
  values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'production', '94', 'j1', 't1', 'Avis de constitution : deuxième commande.') $q$,
  'verrou : une seule commande active par dossier et par mode');
select tests.fails($q$ insert into public.legal_notice_orders (dossier_id, user_id, mode, departement, journal_id, type_id, content)
  values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'test', '98', 'j1', 't1', 'Avis de constitution : Monaco.') $q$,
  'département : contrôlé');
insert into public.legal_notice_orders (dossier_id, user_id, mode, departement, journal_id, type_id, content)
values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'test', '2A', 'j1', 't1', 'Avis de constitution : essai en préproduction.');
update public.legal_notice_orders set status = 'Annulée' where id = 'e2a00000-0000-0000-0000-000000000001';
insert into public.legal_notice_orders (dossier_id, user_id, mode, departement, journal_id, type_id, content)
values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'production', '94', 'j1', 't1', 'Avis de constitution : nouvelle commande après annulation.');
select tests.ok(true, 'verrou : levé quand la commande est annulée');

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select count(*) from public.legal_notice_orders) = 3, 'client : voit les annonces de son dossier');
select tests.fails($q$ insert into public.legal_notice_orders (dossier_id, user_id, mode, departement, journal_id, type_id, content)
  values ('e2d00000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'test', '75', 'j', 't', 'Avis de constitution : commande directe.') $q$, 'client : ne commande pas lui-même');
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) from public.legal_notice_orders) = 0, 'autre compte : ne voit rien');
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select tests.ok((select count(*) from public.legal_notice_orders) = 3, 'administrateur : voit toutes les commandes');
select tests.fails($q$ update public.legal_notice_orders set status = 'Publiée' $q$, 'administrateur : écritures réservées à la fonction');
commit;

delete from public.sci_dossiers where id = 'e2d00000-0000-0000-0000-000000000001';
select tests.ok((select count(*) from public.legal_notice_orders) = 0, 'dossier supprimé : commandes supprimées');
do $$ begin raise notice 'Tests annonces légales passés'; end $$;
