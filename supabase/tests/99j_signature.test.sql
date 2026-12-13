-- Tests SQL : signature électronique des baux (13/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

grant usage on schema tests to service_role;
grant execute on all functions in schema tests to service_role;

insert into auth.users (id, email, created_at) values
  ('f9d00000-0000-0000-0000-000000000001', 'bailleur-sign@example.test', now()),
  ('f9d00000-0000-0000-0000-000000000002', 'autre-sign@example.test', now());

-- ---------- bailleur : signature enregistrée, bail
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9d00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.properties (id, title, status) values ('f9d10000-0000-0000-0000-000000000001', 'T2 signature', 'acquis');
insert into public.leases (id, property_id, start_date, rent_hc, charges_amount) values ('f9d20000-0000-0000-0000-000000000001', 'f9d10000-0000-0000-0000-000000000001', '2026-12-15', 800, 50);
insert into public.landlord_signatures (image, signer_name) values ('data:image/png;base64,iVBORw0KGgo=', 'Paul Bailleur');
select tests.ok((select signer_name = 'Paul Bailleur' from public.landlord_signatures), 'signature du bailleur enregistrée dans son compte');
update public.landlord_signatures set image = 'data:image/png;base64,QUJD';
select tests.fails($q$ update public.landlord_signatures set image = 'data:image/jpeg;base64,QUJD' $q$, 'signature du bailleur : image PNG uniquement');
select tests.fails($q$ insert into public.sign_requests (user_id, title, file_name, landlord_name, original_path, original_sha256, expires_at)
  values ('f9d00000-0000-0000-0000-000000000001', 'Bail', 'b.pdf', 'Paul', 'f9d00000-0000-0000-0000-000000000001/x.pdf', repeat('a', 64), now() + interval '30 days') $q$,
  'procédure : création réservée à la fonction serveur');
commit;

-- ---------- fonction serveur (rôle service) : procédure, signataires, journal
begin;
set local role service_role;
insert into public.sign_requests (id, user_id, lease_id, property_id, title, file_name, landlord_name, original_path, original_sha256, expires_at)
  values ('f9d30000-0000-0000-0000-000000000001', 'f9d00000-0000-0000-0000-000000000001', 'f9d20000-0000-0000-0000-000000000001', 'f9d10000-0000-0000-0000-000000000001',
    'Bail T2', 'bail.pdf', 'Paul Bailleur', 'f9d00000-0000-0000-0000-000000000001/signatures/f9d30000-0000-0000-0000-000000000001/original.pdf', repeat('a', 64), now() + interval '30 days');
select tests.fails($q$ insert into public.sign_requests (user_id, lease_id, title, file_name, landlord_name, original_path, original_sha256, expires_at)
  values ('f9d00000-0000-0000-0000-000000000001', 'f9d20000-0000-0000-0000-000000000001', 'Bail', 'b.pdf', 'Paul', 'f9d00000-0000-0000-0000-000000000001/y.pdf', repeat('b', 64), now() + interval '30 days') $q$,
  'une seule procédure en cours par bail');
select tests.fails($q$ insert into public.sign_requests (user_id, title, file_name, landlord_name, original_path, original_sha256, expires_at)
  values ('f9d00000-0000-0000-0000-000000000001', 'Bail', 'b.pdf', 'Paul', 'f9d00000-0000-0000-0000-000000000002/z.pdf', repeat('b', 64), now() + interval '30 days') $q$,
  'document soumis : rangé dans le dossier du bailleur');
insert into public.sign_signers (id, request_id, user_id, role, name, email, box, signed_at, signature_image, ip) values
  ('f9d40000-0000-0000-0000-000000000001', 'f9d30000-0000-0000-0000-000000000001', 'f9d00000-0000-0000-0000-000000000001', 'bailleur', 'Paul Bailleur', 'paul@example.test', 0, now(), 'data:image/png;base64,QUJD', '203.0.113.7');
insert into public.sign_signers (id, request_id, user_id, role, name, email, box, token_hash, otp_hash) values
  ('f9d40000-0000-0000-0000-000000000002', 'f9d30000-0000-0000-0000-000000000001', 'f9d00000-0000-0000-0000-000000000001', 'locataire', 'Léa Martin', 'lea@example.test', 1, repeat('c', 64), repeat('d', 64));
select tests.fails($q$ update public.sign_signers set signed_at = now() - interval '1 day' where id = 'f9d40000-0000-0000-0000-000000000001' $q$, 'signature apposée : heure non modifiable');
select tests.fails($q$ update public.sign_signers set signed_at = now() where id = 'f9d40000-0000-0000-0000-000000000002' $q$, 'signature sans image refusée');
select tests.fails($q$ update public.sign_requests set status = 'signe' where id = 'f9d30000-0000-0000-0000-000000000001' $q$, 'procédure signée : bail signé et empreinte obligatoires');
insert into public.sign_events (request_id, signer_id, user_id, event, ip) values ('f9d30000-0000-0000-0000-000000000001', 'f9d40000-0000-0000-0000-000000000001', 'f9d00000-0000-0000-0000-000000000001', 'signature', '203.0.113.7');
select tests.fails($q$ update public.sign_events set at = now() - interval '1 day' $q$, 'journal : non modifiable');
commit;

-- ---------- bailleur : lecture seule, jetons illisibles
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9d00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select count(*) = 1 from public.sign_requests), 'bailleur : voit sa procédure');
select tests.ok((select count(*) = 2 from public.sign_signers), 'bailleur : voit ses signataires');
select tests.ok((select count(*) = 1 from public.sign_events), 'bailleur : voit le journal');
select tests.ok((select signed_at is not null from public.sign_signers where role = 'bailleur'), 'bailleur : date et heure de sa signature lisibles');
select tests.fails($q$ select token_hash from public.sign_signers $q$, 'jeton du lien : illisible pour le bailleur');
select tests.fails($q$ select otp_hash from public.sign_signers $q$, 'code à usage unique : illisible pour le bailleur');
select tests.fails($q$ update public.sign_requests set status = 'annule' $q$, 'procédure : modification réservée à la fonction serveur');
select tests.fails($q$ insert into public.sign_events (request_id, user_id, event) values ('f9d30000-0000-0000-0000-000000000001', 'f9d00000-0000-0000-0000-000000000001', 'signature') $q$, 'journal : écriture réservée à la fonction serveur');
commit;

-- ---------- autre compte : rien
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9d00000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) = 0 from public.sign_requests), 'autre compte : aucune procédure visible');
select tests.ok((select count(*) = 0 from public.sign_signers), 'autre compte : aucun signataire visible');
select tests.ok((select count(*) = 0 from public.landlord_signatures), 'autre compte : signature du bailleur invisible');
rollback;

begin;
set local role anon;
select tests.fails($q$ select count(*) from public.sign_requests $q$, 'visiteur anonyme : aucun accès');
rollback;

select 'Tests SQL signature électronique passés' as fin;
