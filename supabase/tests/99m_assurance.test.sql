-- Tests SQL : attestations d'assurance des locataires par lien (19/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('ae000000-0000-0000-0000-000000000001', 'bailleur-assur@example.test', now()),
  ('ae000000-0000-0000-0000-000000000002', 'autre-assur@example.test', now());

-- ---------- bailleur : bien, bail, locataires
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.properties (id, title, status, address, zip, city) values ('ae100000-0000-0000-0000-000000000001', 'F3 Pasteur', 'acquis', '98 rue Pasteur', '94120', 'Fontenay-sous-Bois');
insert into public.tenants (id, first_name, last_name, email) values
  ('ae200000-0000-0000-0000-000000000001', 'Léa', 'Martin', 'Lea@Example.test'),
  ('ae200000-0000-0000-0000-000000000002', 'Tom', 'Sans-Mail', null),
  ('ae200000-0000-0000-0000-000000000003', 'Hors', 'Bail', 'hors@example.test');
insert into public.leases (id, property_id, start_date, rent_hc, landlord_name) values ('ae300000-0000-0000-0000-000000000001', 'ae100000-0000-0000-0000-000000000001', '2026-01-01', 900, 'DG Invest');
insert into public.lease_tenants (lease_id, tenant_id) values
  ('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001'),
  ('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000002');

select tests.fails($q$ insert into public.insurance_requests (lease_id, tenant_id, property_id) values ('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001', 'ae100000-0000-0000-0000-000000000001') $q$,
  'demande : création réservée à iz_request_insurance');
select tests.fails($q$ select public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000003') $q$, 'demande : locataire absent du bail refusé');
select tests.ok((select (public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001') ->> 'queued')::boolean), 'demande : e-mail mis en file');
select tests.ok((select count(*) = 1 and bool_and(token ~ '^[0-9a-f]{64}$') and bool_and(expires_at > now() + interval '59 days') from public.insurance_requests), 'demande : lien aléatoire valable 60 jours');
select tests.ok((select to_emails = array['lea@example.test'] and body_text like '%{{APP_URL}}#/assurance?jeton=' || (select token from public.insurance_requests) || '%'
                   and body_text like '%98 rue Pasteur 94120 Fontenay-sous-Bois%' and body_text like '%DG Invest%' and reply_to = 'bailleur-assur@example.test'
                 from public.email_outbox where kind = 'attestation_assurance'), 'e-mail : lien personnel, logement, bailleur, réponse au bailleur');
-- renvoi : même demande, même lien
select public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001');
select tests.ok((select count(*) = 1 from public.insurance_requests), 'renvoi : pas de nouvelle demande');
select tests.ok((select count(*) = 2 from public.email_outbox where kind = 'attestation_assurance'), 'renvoi : nouvel e-mail');
-- locataire sans e-mail : lien seul
select tests.ok((select not (public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000002') ->> 'queued')::boolean), 'sans e-mail : lien seul, aucun envoi');
select tests.fails($q$ select upload_token_hash from public.insurance_requests $q$, 'jeton d''envoi : illisible pour le bailleur');
select tests.fails($q$ update public.insurance_requests set valid_until = '2030-01-01' $q$, 'demande : seuls l''annulation et les rappels se modifient');
update public.insurance_requests set auto_reminders = false where tenant_id = 'ae200000-0000-0000-0000-000000000002';
update public.insurance_requests set status = 'annulee' where tenant_id = 'ae200000-0000-0000-0000-000000000002';
select tests.fails($q$ update public.insurance_requests set status = 'en_attente' where tenant_id = 'ae200000-0000-0000-0000-000000000002' $q$, 'demande annulée : pas de retour en attente');
commit;

-- ---------- autre compte, visiteur anonyme : rien
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) = 0 from public.insurance_requests), 'autre compte : aucune demande visible');
select tests.fails($q$ select public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001') $q$, 'autre compte : demande sur le bail d''autrui refusée');
rollback;
begin;
set local role anon;
select tests.fails($q$ select count(*) from public.insurance_requests $q$, 'visiteur anonyme : aucun accès aux demandes');
select tests.fails($q$ select public.iz_request_insurance('ae300000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000001') $q$, 'visiteur anonyme : aucune demande possible');
select tests.fails($q$ select public.iz_insurance_followups() $q$, 'visiteur anonyme : rappels non déclenchables');
rollback;

-- ---------- rappels automatiques (tâche quotidienne)
update public.insurance_requests set last_sent_at = now() - interval '8 days' where tenant_id = 'ae200000-0000-0000-0000-000000000001' and status = 'en_attente';
begin;
set local role service_role;
select tests.ok((select public.iz_insurance_followups() = 1), 'rappel : envoyé 7 jours après la demande');
select tests.ok((select public.iz_insurance_followups() = 0), 'rappel : pas deux fois le même jour');
commit;
select tests.ok((select subject like 'Rappel%' from public.email_outbox where kind = 'attestation_assurance' order by created_at desc, subject limit 1), 'rappel : objet « Rappel »');
update public.insurance_requests set last_sent_at = now() - interval '8 days' where status = 'en_attente';
select public.iz_insurance_followups();
update public.insurance_requests set last_sent_at = now() - interval '8 days' where status = 'en_attente';
select tests.ok((select public.iz_insurance_followups() = 0 and (select reminders_sent = 2 from public.insurance_requests where status = 'en_attente')), 'rappels : deux au plus');

-- ---------- dépôt par la fonction serveur (rôle service) : document rangé, demande close
begin;
set local role service_role;
insert into public.documents (id, user_id, property_id, lease_id, tenant_id, category, title, storage_path, mime_type, size_bytes)
  values ('ae400000-0000-0000-0000-000000000001', 'ae000000-0000-0000-0000-000000000001', 'ae100000-0000-0000-0000-000000000001', 'ae300000-0000-0000-0000-000000000001',
          'ae200000-0000-0000-0000-000000000001', 'assurance', 'Attestation d’assurance habitation – Léa Martin',
          'ae000000-0000-0000-0000-000000000001/assurance/x/attestation.pdf', 'application/pdf', 1234);
update public.insurance_requests set valid_until = '2027-10-31' where document_id = 'ae400000-0000-0000-0000-000000000001';
commit;
select tests.ok((select status = 'recue' and received_at is not null and valid_until = '2027-10-31' from public.insurance_requests where tenant_id = 'ae200000-0000-0000-0000-000000000001'),
  'dépôt : demande close, attestation liée');
select tests.ok((select public.iz_insurance_followups() = 0), 'attestation reçue : plus de rappel');

-- ---------- suppression du document : la demande reste, sans lien vers le fichier
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
delete from public.documents where id = 'ae400000-0000-0000-0000-000000000001';
select tests.ok((select document_id is null from public.insurance_requests where tenant_id = 'ae200000-0000-0000-0000-000000000001'), 'document supprimé : demande conservée');
delete from public.insurance_requests;
select tests.ok((select count(*) = 0 from public.insurance_requests), 'bailleur : peut supprimer ses demandes');
commit;

select 'Tests SQL attestations d''assurance passés' as fin;
