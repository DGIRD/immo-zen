-- Tests SQL : candidatures des locataires par lien (14/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('fc000000-0000-0000-0000-000000000001', 'bailleur-cand@example.test', now()),
  ('fc000000-0000-0000-0000-000000000002', 'autre-cand@example.test', now());

-- ---------- bailleur : lien de candidature
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fc000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.properties (id, title, status) values ('fc100000-0000-0000-0000-000000000001', 'T3 candidatures', 'acquis');
insert into public.application_links (id, property_id, title, rent_hc, charges_amount, deposit_amount, max_candidates)
  values ('fc200000-0000-0000-0000-000000000001', 'fc100000-0000-0000-0000-000000000001', 'T3 colocation', 1200, 100, 1200, 3);
select tests.ok((select token ~ '^[0-9a-f]{64}$' from public.application_links), 'lien : jeton aléatoire de 64 caractères');
update public.application_links set rent_hc = 1250, active = false;
select tests.fails($q$ update public.application_links set token = repeat('a', 64) $q$, 'lien : jeton non modifiable');
select tests.fails($q$ insert into public.application_links (property_id, title, rent_hc, max_candidates) values ('fc100000-0000-0000-0000-000000000001', 'x', 1, 9) $q$, 'lien : 6 colocataires au plus');
select tests.fails($q$ insert into public.rental_applications (user_id, property_id, consent_text) values ('fc000000-0000-0000-0000-000000000001', 'fc100000-0000-0000-0000-000000000001', 'ok') $q$,
  'dossier : création réservée à la fonction serveur');
update public.application_links set active = true;
commit;

-- ---------- fonction serveur (rôle service) : dossier, personnes, justificatifs
begin;
set local role service_role;
insert into public.rental_applications (id, user_id, link_id, property_id, consent_text, upload_token_hash, ip)
  values ('fc300000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'fc200000-0000-0000-0000-000000000001', 'fc100000-0000-0000-0000-000000000001',
    'Information lue', repeat('e', 64), '203.0.113.9');
select tests.ok((select purge_after <= now() + interval '1 day' from public.rental_applications), 'envoi en cours : supprimé après un jour s''il n''est pas terminé');
insert into public.application_people (id, application_id, user_id, role, first_name, last_name, email, situation, income_amount, income_period) values
  ('fc400000-0000-0000-0000-000000000001', 'fc300000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'candidat', 'Léa', 'Martin', 'lea@example.test', 'cdi', 2500, 'mensuel');
insert into public.application_people (id, application_id, user_id, role, candidate_id, guarantor_kind, first_name, last_name, income_amount, income_period) values
  ('fc400000-0000-0000-0000-000000000002', 'fc300000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'garant', 'fc400000-0000-0000-0000-000000000001', 'physique', 'Jean', 'Martin', 52000, 'annuel');
select tests.fails($q$ insert into public.application_people (application_id, user_id, role, last_name) values ('fc300000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'garant', 'Sans candidat') $q$,
  'garant : rattaché à un candidat');
select tests.fails($q$ insert into public.application_people (application_id, user_id, role, candidate_id, guarantor_kind, last_name) values ('fc300000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'garant', 'fc400000-0000-0000-0000-000000000001', 'visale', 'Visale') $q$,
  'garantie Visale : numéro de visa obligatoire');
insert into public.application_files (id, application_id, person_id, user_id, category, file_name, mime_type, size_bytes, storage_path) values
  ('fc500000-0000-0000-0000-000000000001', 'fc300000-0000-0000-0000-000000000001', 'fc400000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'identite', 'cni.pdf', 'application/pdf', 1000,
   'fc000000-0000-0000-0000-000000000001/candidatures/fc300000-0000-0000-0000-000000000001/a-cni.pdf'),
  ('fc500000-0000-0000-0000-000000000002', 'fc300000-0000-0000-0000-000000000001', 'fc400000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'bulletins_salaire', 'paie.pdf', 'application/pdf', 2000,
   'fc000000-0000-0000-0000-000000000001/candidatures/fc300000-0000-0000-0000-000000000001/b-paie.pdf');
select tests.fails($q$ insert into public.application_files (application_id, person_id, user_id, category, file_name, mime_type, size_bytes, storage_path) values
  ('fc300000-0000-0000-0000-000000000001', 'fc400000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'identite', 'gros.pdf', 'application/pdf', 20971521,
   'fc000000-0000-0000-0000-000000000001/candidatures/fc300000-0000-0000-0000-000000000001/c.pdf') $q$, 'justificatif : 20 Mo au plus');
select tests.fails($q$ insert into public.application_files (application_id, person_id, user_id, category, file_name, mime_type, size_bytes, storage_path) values
  ('fc300000-0000-0000-0000-000000000001', 'fc400000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'releve_bancaire', 'banque.pdf', 'application/pdf', 10,
   'fc000000-0000-0000-0000-000000000001/candidatures/fc300000-0000-0000-0000-000000000001/d.pdf') $q$, 'justificatif : catégorie hors décret n° 2015-1437 refusée');
select tests.fails($q$ insert into public.application_files (application_id, person_id, user_id, category, file_name, mime_type, size_bytes, storage_path) values
  ('fc300000-0000-0000-0000-000000000001', 'fc400000-0000-0000-0000-000000000001', 'fc000000-0000-0000-0000-000000000001', 'identite', 'x.pdf', 'application/pdf', 10,
   'fc000000-0000-0000-0000-000000000002/candidatures/fc300000-0000-0000-0000-000000000001/e.pdf') $q$, 'justificatif : rangé dans le dossier du bailleur');
update public.rental_applications set status = 'recue', upload_token_hash = null where id = 'fc300000-0000-0000-0000-000000000001';
select tests.ok((select submitted_at is not null and purge_after between now() + interval '89 days' and now() + interval '93 days' from public.rental_applications),
  'dossier reçu : suppression programmée 3 mois après le dépôt');
commit;

-- ---------- bailleur : lecture, décision, suppression
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fc000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select count(*) = 1 from public.rental_applications), 'bailleur : voit le dossier');
select tests.ok((select count(*) = 2 from public.application_people), 'bailleur : voit candidat et garant');
select tests.ok((select count(*) = 2 from public.application_files), 'bailleur : voit les justificatifs');
select tests.fails($q$ select upload_token_hash from public.rental_applications $q$, 'jeton d''envoi : illisible pour le bailleur');
select tests.fails($q$ select ip from public.rental_applications $q$, 'adresse IP du candidat : illisible pour le bailleur');
select tests.fails($q$ update public.application_people set income_amount = 9999 $q$, 'réponses du candidat : non modifiables');
select tests.fails($q$ update public.rental_applications set move_in_date = '2027-01-01' $q$, 'dossier : seule la décision se modifie');
update public.rental_applications set status = 'retenue';
select tests.ok((select decided_at is not null and purge_after is null from public.rental_applications), 'dossier retenu : conservé (bail)');
update public.rental_applications set status = 'refusee';
select tests.ok((select purge_after is not null from public.rental_applications), 'dossier refusé : suppression programmée');
delete from public.application_files where id = 'fc500000-0000-0000-0000-000000000002';
commit;
select tests.ok((select count(*) = 1 from public.storage_deletions where storage_path like '%/b-paie.pdf'), 'justificatif supprimé : fichier mis en file de suppression');

-- ---------- autre compte, visiteur anonyme : rien
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fc000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) = 0 from public.application_links), 'autre compte : aucun lien visible');
select tests.ok((select count(*) = 0 from public.rental_applications), 'autre compte : aucun dossier visible');
select tests.ok((select count(*) = 0 from public.application_people), 'autre compte : aucune personne visible');
select tests.ok((select count(*) = 0 from public.application_files), 'autre compte : aucun justificatif visible');
rollback;
begin;
set local role anon;
select tests.fails($q$ select count(*) from public.application_links $q$, 'visiteur anonyme : aucun accès aux liens');
select tests.fails($q$ select count(*) from public.rental_applications $q$, 'visiteur anonyme : aucun accès aux dossiers');
rollback;

-- ---------- purge (rôle service) : dossier non retenu de plus de 3 mois
begin;
set local role service_role;
-- dossier déposé il y a 4 mois
update public.rental_applications set status = 'recue' where id = 'fc300000-0000-0000-0000-000000000001';
commit;
update public.rental_applications set created_at = now() - interval '4 months', status = 'refusee' where id = 'fc300000-0000-0000-0000-000000000001';
begin;
set local role service_role;
select tests.ok((select public.iz_purge_applications() = 1), 'purge : dossier refusé de plus de 3 mois supprimé');
commit;
select tests.ok((select count(*) = 0 from public.application_people where application_id = 'fc300000-0000-0000-0000-000000000001'), 'purge : candidats et garants supprimés');
select tests.ok((select count(*) = 1 from public.storage_deletions where storage_path like '%/a-cni.pdf'), 'purge : justificatifs mis en file de suppression');

select 'Tests SQL candidatures passés' as fin;
