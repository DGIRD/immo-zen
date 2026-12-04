-- Retour arrière de 20261205000100_gestion_deleguee.sql
drop table if exists public.management_statements;
drop table if exists public.management_requests;
drop table if exists public.management_applications;
drop table if exists public.management_mandates;
drop function if exists public.iz_management_child_owner();
drop function if exists public.iz_mandate_property_owner();
drop function if exists public.iz_statement_lock();
drop function if exists public.iz_mandate_keep();
drop function if exists public.iz_mandate_number();
notify pgrst, 'reload schema';
