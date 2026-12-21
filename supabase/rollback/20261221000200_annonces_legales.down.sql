-- Annule 20261221000200_annonces_legales.sql (l'historique des commandes est perdu ; les annonces restent chez Pappers).
drop table if exists public.legal_notice_orders;
notify pgrst, 'reload schema';
