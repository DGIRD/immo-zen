-- Tests SQL : formulaire de contact du site, e-mail d'alerte et messages indésirables (23/12/2026).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on

begin;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select tests.ok(public.iz_submit_lead('Paul Robot', 'paul@spam-un.test', null, 'Une simulation chiffrée avant l''achat, pouvez-vous confirmer vos tarifs ? https://un.test/fr/immo-zen', 'Partenariat'), 'contact : première demande acceptée');
select tests.ok(public.iz_submit_lead('Jean Robot', 'jean@spam-deux.test', null, 'Une simulation chiffrée avant l''achat, pouvez-vous confirmer vos tarifs ? https://deux.test/fr/immo-zen', 'Partenariat'), 'contact : même texte d''une autre adresse, accepté sans erreur');
select tests.ok(public.iz_submit_lead('Lien Robot', 'liens@spam-trois.test', null, 'Voir https://a.test https://b.test http://c.test'), 'contact : message de liens accepté sans erreur');
select tests.ok(public.iz_submit_lead('Anne Vrai', 'anne@exemple.test', null, 'Bonjour, merci de me rappeler. Mon annonce : https://annonce.test/1'), 'contact : demande normale avec un lien');
select tests.ok(public.iz_submit_lead('Luc Vrai', 'luc@exemple.test', null, 'Merci de me rappeler.'), 'contact : message court');
select tests.ok(public.iz_submit_lead('Eva Vrai', 'eva@exemple.test', null, 'Merci de me rappeler.'), 'contact : même message court d''une autre personne');
select tests.ok(public.iz_submit_lead('Anne Vrai', 'anne@exemple.test', null, 'Bonjour, merci de me rappeler. Mon annonce : https://annonce.test/1'), 'contact : relance de la même personne');
select tests.fails($q$ select public.iz_lead_text('x') $q$, 'contact : fonction interne non appelable par un visiteur');
commit;

select tests.ok((select status = 'nouveau' and source = 'Site – Partenariat' from public.platform_leads where email = 'paul@spam-un.test'), 'contact : première demande à traiter');
select tests.ok((select count(*) from public.platform_leads where email in ('jean@spam-deux.test', 'liens@spam-trois.test') and status = 'perdu' and source like 'Site (indésirable)%') = 2, 'contact : indésirables classés, visibles en administration');
select tests.ok(not exists (select 1 from public.email_outbox where kind = 'contact_site' and reply_to in ('jean@spam-deux.test', 'liens@spam-trois.test')), 'contact : aucun e-mail pour un indésirable');
select tests.ok((select count(*) from public.email_outbox where kind = 'contact_site' and reply_to in ('paul@spam-un.test', 'anne@exemple.test', 'luc@exemple.test', 'eva@exemple.test')) = 5, 'contact : un e-mail d''alerte par vraie demande');

select 'Tests SQL alerte du formulaire de contact passés' as fin;
