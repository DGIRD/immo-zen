-- Tests SQL : signature électronique des documents de création de SCI (22/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values ('e3000000-0000-0000-0000-000000000001', 'sci-sign@example.test', now());
insert into public.sci_dossiers (id, user_id, name, data) values ('e3d00000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'SCI Signée', '{}');

begin;
set local role service_role;
insert into public.sign_requests (id, user_id, kind, sci_dossier_id, doc_key, title, file_name, landlord_name, original_path, original_sha256, expires_at)
values ('e3e00000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'statuts', 'e3d00000-0000-0000-0000-000000000001', 'statuts',
  'Statuts de SCI Signée', 'statuts.pdf', 'SCI Signée', 'e3000000-0000-0000-0000-000000000001/signatures/s/original.pdf', repeat('a', 64), now() + interval '30 days');
insert into public.sign_signers (request_id, user_id, role, name, email, box)
values ('e3e00000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'signataire', 'Anne Associée', 'anne@example.test', 0);
select tests.fails($q$ insert into public.sign_requests (user_id, kind, sci_dossier_id, doc_key, title, file_name, landlord_name, original_path, original_sha256, expires_at)
  values ('e3000000-0000-0000-0000-000000000001', 'statuts', 'e3d00000-0000-0000-0000-000000000001', 'statuts', 'Statuts', 's.pdf', 'SCI', 'e3000000-0000-0000-0000-000000000001/x.pdf', repeat('b', 64), now() + interval '1 day') $q$,
  'une seule signature en cours par pièce du dossier');
select tests.fails($q$ update public.sign_requests set kind = 'contrat' $q$, 'type de document contrôlé');
update public.sign_requests set status = 'signe', completed_at = now(), signed_path = 'e3000000-0000-0000-0000-000000000001/d/statuts_signe.pdf', signed_sha256 = repeat('c', 64)
where id = 'e3e00000-0000-0000-0000-000000000001';
commit;

select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key = 'sci_signe:e3e00000-0000-0000-0000-000000000001'
  and subject like '[Trace SCI] SCI Signée : Statuts de SCI Signée signé%' and to_emails = array[(select support_email from public.app_config limit 1)]), 'document signé : trace envoyée au support');
select tests.ok((select kind = 'bail' from public.sign_requests where sci_dossier_id is null limit 1) is not false, 'procédures existantes : baux par défaut');

select tests.ok((select bool_and(body_text like '%#/admin?onglet=dossiers&dossier=%') from public.email_outbox where dedupe_key like 'sci_message:%' and reply_to is not null), 'message du client : lien direct vers le dossier');

select 'Tests SQL signature des documents de SCI passés' as fin;
