-- Tests SQL : paiement de l'offre société (19/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

insert into auth.users (id, email, created_at) values
  ('fe000000-0000-0000-0000-000000000001', 'societe-a@example.test', now() - interval '90 days'),
  ('fe000000-0000-0000-0000-000000000002', 'societe-b@example.test', now() - interval '90 days');
update public.app_config set enforce_subscription = true, trial_days = 30;
insert into public.subscriptions (user_id, status, plan_code, source, stripe_customer_id, stripe_subscription_id, current_period_end, stripe_updated_at, societe_slots)
values ('fe000000-0000-0000-0000-000000000001', 'active', 'pro_annuel', 'stripe', 'cus_fe1', 'sub_fe1', now() + interval '1 year', 1, 1);

-- ---------- Pro + 1 option société : 2 sociétés suivies, la 3e refusée ; un foyer n'est pas compté
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select (public.iz_my_societe_offer() ->> 'allowance')::int) = 2, 'Pro + option : 2 sociétés autorisées');
insert into public.entities (name, kind) values ('Foyer', 'foyer'), ('SCI A', 'sci_is'), ('SCI B', 'sci_ir');
select tests.fails($q$ insert into public.entities (name, kind) values ('SCI C', 'sci_is') $q$, 'Pro + option : 3e société refusée');
update public.entities set archived_at = now() where name = 'SCI B';
insert into public.entities (name, kind) values ('SCI C', 'sci_is');
select tests.ok(true, 'société archivée : place libérée');
select tests.fails($q$ update public.entities set archived_at = null where name = 'SCI B' $q$, 'réactivation refusée au-delà de la limite');
select tests.fails($q$ update public.entities set kind = 'holding' where name = 'Foyer' $q$, 'foyer changé en société : compté');
-- création de SCI : à payer sans achat
select tests.ok((select (public.iz_use_sci_credit('SCI Les Tilleuls') ->> 'ok')::boolean) = false, 'création de SCI : à payer sans achat');
select tests.fails($q$ insert into public.purchases (user_id, kind) values ('fe000000-0000-0000-0000-000000000001', 'creation_sci') $q$, 'achat : non inscriptible par l''utilisateur');
commit;

-- ---------- achats enregistrés par le webhook (idempotents) ; le bilan comprend une création de SCI
select public.iz_record_purchase('fe000000-0000-0000-0000-000000000001', 'creation_sci', 'cs_1', 11880);
select public.iz_record_purchase('fe000000-0000-0000-0000-000000000001', 'creation_sci', 'cs_1', 11880);
select public.iz_record_purchase('fe000000-0000-0000-0000-000000000002', 'bilan_structuration', 'cs_2', 29000);
select tests.ok((select count(*) from public.purchases where user_id = 'fe000000-0000-0000-0000-000000000001') = 1, 'achat : enregistré une seule fois');
select tests.ok((select count(*) from public.purchases where user_id = 'fe000000-0000-0000-0000-000000000002' and kind = 'creation_sci' and amount_cents = 0) = 1, 'bilan : création de SCI comprise');

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select tests.ok((select public.iz_use_sci_credit('SCI Les Tilleuls') ->> 'reason') = 'credit_utilise', 'création de SCI : crédit utilisé');
select tests.ok((select public.iz_use_sci_credit('sci les tilleuls ') ->> 'reason') = 'deja_payee', 'même SCI : nouveaux PDF sans repayer');
select tests.ok((select (public.iz_use_sci_credit('SCI Autre') ->> 'ok')::boolean) = false, 'autre SCI : à payer');
select tests.ok((select count(*) from public.purchases) = 1, 'achats : chacun ne voit que les siens');
commit;

-- ---------- sans formule Pro ni option : aucune société ; limites désactivées : tout est permis
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select tests.fails($q$ insert into public.entities (name, kind) values ('SCI D', 'sci_is') $q$, 'Découverte : société refusée');
insert into public.entities (name, kind) values ('Foyer B', 'foyer');
select tests.ok(true, 'Découverte : foyer autorisé');
commit;
update public.app_config set enforce_subscription = false;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
insert into public.entities (name, kind) values ('SCI D', 'sci_is'), ('SCI E', 'holding');
select tests.ok((public.iz_my_societe_offer() ->> 'allowance') is null, 'lancement : sociétés illimitées');
select tests.ok((select public.iz_use_sci_credit('SCI Gratuite') ->> 'reason') = 'credit_utilise', 'lancement : statuts de SCI payés (crédit du bilan utilisé), pas offerts (22/12/2026)');
select tests.ok((select (public.iz_use_sci_credit('SCI Seconde') ->> 'ok')::boolean) = false, 'lancement : seconde SCI à payer');
commit;

select 'Tests SQL offre société passés' as fin;
