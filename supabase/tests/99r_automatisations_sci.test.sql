-- Tests SQL : automatisations du suivi des dossiers SCI (22/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values ('e4000000-0000-0000-0000-000000000001', 'sci-auto@example.test', now());
update public.app_config set support_email = coalesce(support_email, 'support@example.test');
insert into public.sci_dossiers (id, user_id, name, data, pieces) values ('e4d00000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000001', 'SCI Auto',
  '{"taxRegime":"is","partners":[{"civility":"M.","firstName":"Jean","lastName":"Auto","cash":900},{"civility":"Mme","firstName":"Anne","lastName":"Auto","cash":100}]}',
  '{"id-M. Jean AUTO":{"doc":"x","path":"e4000000-0000-0000-0000-000000000001/a/id.pdf","title":"Pièce d''identité de M. Jean AUTO","check":{"ok":false,"notes":["Pièce expirée le 01/01/2020."],"at":"2026-12-22"}},
    "siege":{"doc":"y","path":"e4000000-0000-0000-0000-000000000001/a/siege.pdf","title":"Justificatif du siège","check":{"ok":true,"notes":[],"at":"2026-12-22"}}}');
select public.iz_sci_dossier_paid('e4000000-0000-0000-0000-000000000001', 'e4d00000-0000-0000-0000-000000000001', 'cs_auto', 34800, false);

select tests.ok((select body_text like '%Contrôle automatique des pièces%Pièce d''identité de M. Jean AUTO : à vérifier (Pièce expirée le 01/01/2020.)%Justificatif du siège : conforme%'
  from public.email_outbox where dedupe_key = 'sci_dossier:cs_auto'), 'dossier reçu : contrôle des pièces résumé dans l''e-mail au support');
select tests.ok((select body_text like '%#/admin?onglet=dossiers&dossier=e4d00000-0000-0000-0000-000000000001%' from public.email_outbox where dedupe_key = 'sci_dossier:cs_auto'), 'dossier reçu : lien direct');

-- le client ne se marque pas lui-même une pièce refusée
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e4000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.fails($q$ select public.iz_admin_sci_piece_refuse('e4d00000-0000-0000-0000-000000000001', 'siege', 'Motif') $q$, 'refus : réservé à l''administrateur');
select tests.fails($q$ select public.iz_sci_piece_replace('e4d00000-0000-0000-0000-000000000001', 'siege', '{"doc":"z","path":"e4000000-0000-0000-0000-000000000001/b/s.pdf","title":"Nouveau"}') $q$, 'nouveau dépôt : seulement pour une pièce refusée');
commit;

-- l'administrateur refuse la pièce d'identité
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select public.iz_admin_sci_piece_refuse('e4d00000-0000-0000-0000-000000000001', 'id-M. Jean AUTO', 'Carte expirée : joignez une pièce en cours de validité.');
commit;
select tests.ok((select refused ? 'id-M. Jean AUTO' from public.sci_dossiers where id = 'e4d00000-0000-0000-0000-000000000001'), 'refus : pièce marquée');
select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key like 'sci_refus:e4d00000-0000-0000-0000-000000000001:%' and 'sci-auto@example.test' = any(to_emails)), 'refus : client prévenu par e-mail');
select tests.ok((select count(*) = 1 from public.sci_messages where dossier_id = 'e4d00000-0000-0000-0000-000000000001' and author = 'immozen' and body like 'Pièce à remplacer%'), 'refus : message dans le fil du dossier');
select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key like 'sci_trace_refus:e4d00000%'), 'refus : trace au support');

-- relances : pièce refusée depuis 4 jours, dossier sans avancée depuis 4 jours
select set_config('iz.sci_admin', 'on', false);
update public.sci_dossiers set refused = jsonb_set(refused, '{id-M. Jean AUTO,at}', to_jsonb(now() - interval '4 days')),
  submitted_at = now() - interval '4 days', events = jsonb_build_array(jsonb_build_object('at', now() - interval '4 days', 'status', 'envoye'))
where id = 'e4d00000-0000-0000-0000-000000000001';
select set_config('iz.sci_admin', 'off', false);
delete from public.sci_messages where dossier_id = 'e4d00000-0000-0000-0000-000000000001';
select public.iz_sci_followups();
select public.iz_sci_followups();
select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key like 'sci_rappel_piece:e4d00000%'), 'relance : rappel au client, une seule fois par période de 3 jours');
select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key like 'sci_inactif:e4d00000%' and subject like '[Suivi SCI] SCI Auto : aucune avancée depuis 4 jours'), 'relance : alerte au support après 3 jours sans avancée');

-- le client redépose la pièce
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e4000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.fails($q$ select public.iz_sci_piece_replace('e4d00000-0000-0000-0000-000000000001', 'id-M. Jean AUTO', '{"doc":"z","path":"autre/b/s.pdf","title":"Nouvelle"}') $q$, 'nouveau dépôt : fichier du compte uniquement');
select public.iz_sci_piece_replace('e4d00000-0000-0000-0000-000000000001', 'id-M. Jean AUTO', '{"doc":"z","path":"e4000000-0000-0000-0000-000000000001/b/id.pdf","title":"Pièce d''identité de M. Jean AUTO","check":{"ok":true,"notes":[],"at":"2026-12-22"}}');
commit;
select tests.ok((select not (refused ? 'id-M. Jean AUTO') and pieces -> 'id-M. Jean AUTO' ->> 'doc' = 'z' from public.sci_dossiers where id = 'e4d00000-0000-0000-0000-000000000001'), 'nouveau dépôt : pièce remplacée, refus levé');
select tests.ok((select count(*) = 1 from public.email_outbox where dedupe_key like 'sci_redepot:e4d00000%' and body_text like '%conforme%'), 'nouveau dépôt : support prévenu, avec le contrôle');

-- immatriculation : SCI ajoutée aux sociétés du client si la formule le permet (sinon, message)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select public.iz_admin_sci_dossier('e4d00000-0000-0000-0000-000000000001', 'immatricule', null, '912345678');
commit;
select tests.ok((select count(*) = 1 from public.email_outbox where user_id = 'e4000000-0000-0000-0000-000000000001' and subject = 'Création de SCI Auto : SCI immatriculée'
  and (body_text like '%ajoutée à vos sociétés%' or body_text like '%Ajoutez-la à vos sociétés%')), 'immatriculation : client prévenu, sociétés mises à jour ou à compléter');
select tests.ok((select count(*) <= 1 from public.entities where user_id = 'e4000000-0000-0000-0000-000000000001' and siren = '912345678'), 'immatriculation : pas de doublon');
select tests.ok(not exists (select 1 from public.entities where user_id = 'e4000000-0000-0000-0000-000000000001' and siren = '912345678' and (kind <> 'sci_is' or (members -> 0 ->> 'share')::numeric <> 90)), 'immatriculation : SCI à l''IS, quotes-parts reprises des apports');

select 'Tests SQL automatisations SCI passés' as fin;
