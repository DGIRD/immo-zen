-- Retour à la grille du 18/10/2026 (les identifiants de prix Stripe effacés sont à ressaisir à la main).
update public.plan_tiers set max_owned = 3, updated_at = now() where code = 'essentiel';
update public.plan_tiers set max_owned = 10, updated_at = now() where code = 'patrimoine';
update public.plans p set amount_cents = v.cents
  from (values ('essentiel_mensuel', 990), ('essentiel_annuel', 9900), ('patrimoine_mensuel', 1990),
               ('patrimoine_annuel', 19900), ('pro_mensuel', 3990), ('pro_annuel', 39900)) as v(code, cents)
 where p.code = v.code;
-- iz_access_state : réappliquer la définition de 20261020000100_baux_espace_locataire.sql (« decouverte_terminee »).
