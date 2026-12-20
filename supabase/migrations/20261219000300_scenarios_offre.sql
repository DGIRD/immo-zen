-- =====================================================================
-- Immo-Zen – Scénarios d'offre d'un bien en prospection (19/12/2026)
-- Additive et idempotente. Annulation : supabase/rollback/20261219000300_scenarios_offre.down.sql
--
-- Jusqu'à 4 variantes de la simulation du bien, qui ne changent que le prix proposé (FAI), les travaux,
-- l'apport et la durée du crédit (avec son taux). Le reste vient de la simulation du bien.
-- Format d'un élément : {"id","name","price","works","downPayment","loanYears","interestRate","retained"?}
-- =====================================================================
alter table public.properties
  add column if not exists offer_scenarios jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'properties_offer_scenarios_check') then
    alter table public.properties add constraint properties_offer_scenarios_check
      check (jsonb_typeof(offer_scenarios) = 'array' and jsonb_array_length(offer_scenarios) <= 4
             and pg_column_size(offer_scenarios) <= 8192);
  end if;
end $$;
