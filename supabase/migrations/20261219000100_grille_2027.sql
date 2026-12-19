-- Grille tarifaire validée le 19/12/2026 (alignée sur la concurrence : Rentila, Logio, logiciels LMNP).
--  * Découverte gratuite sans limite de durée : 1 bien détenu, 5 en prospection (plus de « consultation seule »
--    à la fin des 30 premiers jours ; un ancien abonné revient aussi en Découverte).
--  * Essentiel 6,90 €/mois ou 69 €/an, jusqu'à 5 biens ; Patrimoine 12,90 € ou 129 €, biens illimités ;
--    Pro 24,90 € ou 249 €, déclaration (liasse LMNP) et sociétés incluses.
--  * Les identifiants de prix Stripe des formules sont effacés : les anciens prix ne doivent plus être facturés.
--    Créer les nouveaux prix dans Stripe, puis les saisir dans Administration › Offres et tarifs.

update public.plan_tiers set max_owned = 5, updated_at = now() where code = 'essentiel';
update public.plan_tiers set max_owned = null, updated_at = now() where code = 'patrimoine';

update public.plans p set amount_cents = v.cents, stripe_price_id = null
  from (values
    ('essentiel_mensuel', 690),
    ('essentiel_annuel', 6900),
    ('patrimoine_mensuel', 1290),
    ('patrimoine_annuel', 12900),
    ('pro_mensuel', 2490),
    ('pro_annuel', 24900)
  ) as v(code, cents)
 where p.code = v.code and p.amount_cents <> v.cents;

create or replace function public.iz_access_state(p_user uuid default auth.uid())
returns table (has_access boolean, reason text, until timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  c app_config;
  s subscriptions;
  v_created timestamptz;
begin
  select * into c from app_config limit 1;
  if p_user is null then return query select false, 'anonyme', null::timestamptz; return; end if;
  if exists (select 1 from admins where user_id = p_user) then return query select true, 'administrateur', null::timestamptz; return; end if;
  select * into s from subscriptions where user_id = p_user;
  if s.status in ('active','trialing','past_due') then
    return query select true, 'abonnement_' || s.status, s.current_period_end; return;
  end if;
  if s.status = 'canceled' and s.current_period_end > now() then
    return query select true, 'resilie_fin_de_periode', s.current_period_end; return;
  end if;
  select created_at into v_created from auth.users where id = p_user;
  if v_created + make_interval(days => coalesce(c.trial_days, 0)) > now() then
    return query select true, 'essai', v_created + make_interval(days => c.trial_days); return;
  end if;
  if not coalesce(c.enforce_subscription, false) then
    return query select true, 'acces_libre', null::timestamptz; return;
  end if;
  -- sans abonnement : offre Découverte gratuite, sans limite de durée (limites de la formule Découverte)
  return query select true, 'gratuit', null::timestamptz;
end $$;

notify pgrst, 'reload schema';
