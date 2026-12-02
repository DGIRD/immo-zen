-- Annulation de 20261202000100_encadrement_prolonge.sql
alter table public.market_config alter column encadrement_end set default '2026-11-23';
update public.market_config set encadrement_end = '2026-11-23' where encadrement_end = '2028-11-23';
update public.rent_caps set valid_to = '2026-11-24'
  where territory = 'Paris' and valid_from = '2026-07-01' and valid_to = '2027-06-30';
