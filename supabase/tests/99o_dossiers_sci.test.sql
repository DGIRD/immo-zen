-- Tests SQL : création de SCI clé en main (21/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('e1000000-0000-0000-0000-000000000001', 'sci-a@example.test', now()),
  ('e1000000-0000-0000-0000-000000000002', 'sci-b@example.test', now());
insert into storage.objects (bucket_id, name) values
  ('documents', 'e1000000-0000-0000-0000-000000000001/x/statuts.pdf'),
  ('documents', 'e1000000-0000-0000-0000-000000000001/y/autre.pdf');

-- ---------- le client crée et modifie son brouillon, sans pouvoir changer le statut
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.sci_dossiers (id, name, data, pieces, status, siren)
values ('e1d00000-0000-0000-0000-000000000001', 'SCI Les Tilleuls', '{"mode":"modele"}',
  '{"statuts":{"doc":"d1","path":"e1000000-0000-0000-0000-000000000001/x/statuts.pdf","title":"Statuts signés"}}', 'immatricule', '123456789');
select tests.ok((select status = 'brouillon' and siren is null from public.sci_dossiers), 'création : brouillon imposé');
update public.sci_dossiers set status = 'immatricule', data = '{"mode":"propres"}';
select tests.ok((select status = 'brouillon' and data ->> 'mode' = 'propres' from public.sci_dossiers), 'brouillon : réponses modifiables, statut non');
select tests.fails($q$ select public.iz_admin_sci_dossier('e1d00000-0000-0000-0000-000000000001', 'depose') $q$, 'étapes : réservées à l''administrateur');
select tests.fails($q$ select public.iz_sci_dossier_paid('e1000000-0000-0000-0000-000000000001', 'e1d00000-0000-0000-0000-000000000001', 'cs_x', 1, true) $q$, 'paiement : réservé au webhook');
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) from public.sci_dossiers) = 0, 'dossiers : chacun ne voit que les siens');
commit;

-- ---------- l'administrateur ne lit pas les pièces d'un brouillon
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select tests.ok((select count(*) from storage.objects where name like 'e1000000%') = 0, 'brouillon : pièces invisibles pour l''administrateur');
commit;

-- ---------- paiement encaissé (webhook, idempotent) : dossier envoyé, achats, support prévenu
update public.app_config set support_email = coalesce(support_email, 'support@example.test');
select public.iz_sci_dossier_paid('e1000000-0000-0000-0000-000000000001', 'e1d00000-0000-0000-0000-000000000001', 'cs_sci', 46680, true);
select public.iz_sci_dossier_paid('e1000000-0000-0000-0000-000000000001', 'e1d00000-0000-0000-0000-000000000001', 'cs_sci', 46680, true);
select tests.ok((select status = 'envoye' and submitted_at is not null and jsonb_array_length(events) = 1 from public.sci_dossiers), 'paiement : dossier envoyé une seule fois');
select tests.ok((select count(*) from public.purchases where user_id = 'e1000000-0000-0000-0000-000000000001') = 2, 'paiement : frais légaux et création enregistrés');
select tests.ok((select used_for = 'SCI Les Tilleuls' from public.purchases where stripe_session_id = 'cs_sci' and kind = 'creation_sci'), 'création : rattachée à la SCI du dossier');
select tests.ok((select count(*) from public.email_outbox where dedupe_key = 'sci_dossier:cs_sci') = 1, 'support prévenu');
select tests.ok((select body_text like '%https://immo-zen.fr/app/#/admin?onglet=dossiers&dossier=e1d00000-0000-0000-0000-000000000001%' from public.email_outbox where dedupe_key = 'sci_dossier:cs_sci'), 'e-mail au support : lien direct vers le dossier');

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
update public.sci_dossiers set data = '{"mode":"modele"}';
select tests.ok((select data ->> 'mode' = 'propres' from public.sci_dossiers), 'dossier envoyé : plus modifiable par le client');
commit;

-- ---------- l'administrateur lit les pièces du dossier (seulement elles) et fait avancer le dossier
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select tests.ok((select array_agg(name) from storage.objects where name like 'e1000000%') = array['e1000000-0000-0000-0000-000000000001/x/statuts.pdf'], 'administrateur : pièces du dossier seulement');
select public.iz_admin_sci_dossier('e1d00000-0000-0000-0000-000000000001', 'depose', 'Dépôt n° 123');
select tests.fails($q$ select public.iz_admin_sci_dossier('e1d00000-0000-0000-0000-000000000001', 'immatricule') $q$, 'immatriculation : SIREN obligatoire');
select public.iz_admin_sci_dossier('e1d00000-0000-0000-0000-000000000001', 'immatricule', null, '123 456 789');
select tests.ok((select status = 'immatricule' and siren = '123456789' and jsonb_array_length(events) = 3 from public.sci_dossiers), 'administrateur : étapes et SIREN enregistrés');
commit;
select tests.ok((select count(*) from public.email_outbox where kind = 'dossier_sci' and to_emails = array['sci-a@example.test']) = 2, 'client prévenu à chaque étape');

-- ---------- tout payer d'avance (22/12/2026) : frais légaux payés à l'étape des statuts, envoi plus tard sans repayer
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
insert into public.sci_dossiers (id, name, fees_paid_at) values ('e1d00000-0000-0000-0000-000000000002', 'SCI Avance', now());
select tests.ok((select fees_paid_at is null from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002'), 'paiement : non déclarable par le client');
select tests.fails($q$ select public.iz_sci_submit('e1d00000-0000-0000-0000-000000000002') $q$, 'envoi sans frais payés : refusé');
commit;
select public.iz_sci_dossier_paid('e1000000-0000-0000-0000-000000000001', 'e1d00000-0000-0000-0000-000000000002', 'cs_avance', 46680, true, false);
select tests.ok((select status = 'brouillon' and fees_paid_at is not null from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002'), 'paiement d''avance : frais payés, dossier encore en brouillon');
select tests.ok((select used_for = 'SCI Avance' from public.purchases where stripe_session_id = 'cs_avance' and kind = 'creation_sci'), 'paiement d''avance : statuts débloqués pour cette SCI');
select tests.ok((select count(*) from public.email_outbox where dedupe_key = 'sci_avance:cs_avance') = 1, 'paiement d''avance : support prévenu');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
update public.sci_dossiers set fees_paid_at = null, data = '{"mode":"modele"}' where id = 'e1d00000-0000-0000-0000-000000000002';
select tests.ok((select fees_paid_at is not null and data ->> 'mode' = 'modele' from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002'), 'brouillon payé : réponses modifiables, paiement conservé');
delete from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002';
select tests.ok((select count(*) from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002') = 1, 'brouillon payé : non supprimable');
select public.iz_sci_submit('e1d00000-0000-0000-0000-000000000002');
select tests.ok((select status = 'envoye' and submitted_at is not null from public.sci_dossiers where id = 'e1d00000-0000-0000-0000-000000000002'), 'envoi sans nouveau paiement');
commit;
select tests.ok((select count(*) from public.email_outbox where dedupe_key = 'sci_envoi:e1d00000-0000-0000-0000-000000000002') = 1, 'envoi : support prévenu');

-- ---------- messagerie du dossier et traces (22/12/2026)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.fails($q$ insert into public.sci_messages (dossier_id, body, author) values ('e1d00000-0000-0000-0000-000000000001', 'Faux message', 'immozen') $q$, 'message : le client n''écrit pas au nom d''Immo-Zen');
insert into public.sci_messages (dossier_id, body) values ('e1d00000-0000-0000-0000-000000000001', 'Bonjour, une question sur le siège.');
select tests.fails($q$ select public.iz_admin_sci_message('e1d00000-0000-0000-0000-000000000001', 'Réponse') $q$, 'réponse : réservée à l''administrateur');
commit;
select tests.ok((select count(*) from public.email_outbox where kind = 'alerte_exploitation' and subject like '%message du client' and reply_to = 'sci-a@example.test') = 1, 'message : contact prévenu, réponse directe au client');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.ok((select count(*) from public.sci_messages) = 0, 'messages : chacun ne voit que les siens');
select tests.fails($q$ insert into public.sci_messages (dossier_id, body) values ('e1d00000-0000-0000-0000-000000000001', 'Intrus') $q$, 'message : seulement sur ses propres dossiers');
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select public.iz_admin_sci_message('e1d00000-0000-0000-0000-000000000001', 'Le siège au domicile convient.');
select tests.ok((select count(*) from public.sci_messages where dossier_id = 'e1d00000-0000-0000-0000-000000000001') = 2, 'administrateur : fil complet, réponse enregistrée');
select public.iz_admin_sci_dossier('e1d00000-0000-0000-0000-000000000002', 'annonce', 'Annonce commandée');
commit;
select tests.ok((select count(*) from public.email_outbox where subject like '%réponse d''Immo-Zen' and to_emails = array['sci-a@example.test']) = 1, 'réponse : client prévenu');
select tests.ok((select count(*) from public.email_outbox where subject = '[Trace SCI] SCI Avance : annonce') = 1, 'trace : chaque action d''Immo-Zen envoyée au support');

select 'Tests SQL dossiers SCI passés' as fin;
