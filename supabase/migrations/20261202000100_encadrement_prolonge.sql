-- Encadrement des loyers prolongé jusqu'au 23 novembre 2028 (loi n° 2026-1072 du 21 novembre 2026).
-- À Paris, l'arrêté du 23 novembre 2026 proroge la grille du 12 juin 2026 : les plafonds restent valables
-- jusqu'à la grille suivante (30 juin 2027, comme les années précédentes).
alter table public.market_config alter column encadrement_end set default '2028-11-23';
update public.market_config set encadrement_end = '2028-11-23' where encadrement_end = '2026-11-23';
update public.rent_caps set valid_to = '2027-06-30'
  where territory = 'Paris' and valid_from = '2026-07-01' and valid_to = '2026-11-24';
