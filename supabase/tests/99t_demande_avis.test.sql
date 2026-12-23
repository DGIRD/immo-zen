-- Tests SQL : demande d'avis par e-mail (un message par compte, date respectée, désinscription).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

alter table auth.users add column if not exists email_confirmed_at timestamptz;   -- présente chez Supabase, absente de l'émulation
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'avis-un@example.test', now()), (gen_random_uuid(), 'avis-deux@example.test', now()),
  (gen_random_uuid(), 'avis-parti@example.test', now()), (gen_random_uuid(), 'avis-non-confirme@example.test', null);
insert into public.site_subscribers (email, first_source, unsubscribed_at) values ('avis-parti@example.test', 'lettre', now());

select tests.ok(public.iz_queue_review_requests(array['Avis-Un@example.test','avis-deux@example.test','avis-parti@example.test','avis-non-confirme@example.test','inconnu@example.test'], now() + interval '10 days') = 2,
  'avis : seuls les comptes confirmés et non désinscrits');
select tests.ok(public.iz_queue_review_requests(array['avis-un@example.test'], now()) = 0, 'avis : un seul message par compte');
select tests.ok((select count(*) from public.email_outbox where kind = 'demande_avis' and status = 'a_envoyer' and scheduled_at > now() + interval '9 days'
  and template = 'avis' and template_data->>'unsub' like 'https://immo-zen.fr/inscription.html?desinscrire=%') = 2, 'avis : date et lien de désinscription');
select tests.ok(not exists (select 1 from public.iz_claim_outbox(100) where kind = 'demande_avis'), 'avis : rien ne part avant la date');
select tests.ok(not (select marketing_consent from public.site_subscribers where email = 'avis-un@example.test'), 'avis : aucun accord commercial créé');

select unsubscribe_token as jeton from public.site_subscribers where email = 'avis-un@example.test' \gset
begin;
set local role anon;
select public.iz_unsubscribe(:'jeton'::uuid);
commit;
select tests.ok((select status from public.email_outbox where kind = 'demande_avis' and to_emails[1] = 'avis-un@example.test') = 'annule', 'avis : désinscription avant la date, envoi annulé');
select tests.ok((select status from public.email_outbox where kind = 'demande_avis' and to_emails[1] = 'avis-deux@example.test') = 'a_envoyer', 'avis : les autres envois restent prévus');
select tests.ok(not has_function_privilege('authenticated', 'public.iz_queue_review_requests(text[], timestamptz)', 'execute'), 'avis : mise en file réservée au serveur');

select 'Tests SQL demande d’avis passés' as fin;
