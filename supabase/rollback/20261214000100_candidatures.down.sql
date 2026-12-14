-- Retour arrière de 20261214000100_candidatures.sql
-- (les justificatifs déjà déposés restent dans le stockage « documents », dossier <bailleur>/candidatures/)
drop table if exists public.application_files;
drop table if exists public.application_people;
drop table if exists public.rental_applications;
drop table if exists public.application_links;
drop function if exists public.iz_purge_applications();
drop function if exists public.iz_application_file_deleted();
drop function if exists public.iz_application_rules();
drop function if exists public.iz_application_link_touch();
notify pgrst, 'reload schema';
