-- Retour arrière de 20261219000300_scenarios_offre.sql (les scénarios d'offre saisis sont perdus)
alter table public.properties drop constraint if exists properties_offer_scenarios_check;
alter table public.properties drop column if exists offer_scenarios;
