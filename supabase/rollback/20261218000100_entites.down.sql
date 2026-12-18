-- Retour arrière de 20261218000100_entites.sql
alter table if exists public.properties drop constraint if exists properties_entity_fk;
drop index if exists public.properties_entity_idx;
alter table if exists public.properties drop column if exists entity_id;
drop table if exists public.entities;
notify pgrst, 'reload schema';
