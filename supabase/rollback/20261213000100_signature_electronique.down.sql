-- Retour arrière de 20261213000100_signature_electronique.sql
drop table if exists public.sign_events;
drop table if exists public.sign_signers;
drop table if exists public.sign_requests;
drop table if exists public.landlord_signatures;
drop function if exists public.iz_sign_signer_lock();
drop function if exists public.iz_sign_events_append_only();
drop function if exists public.iz_landlord_signature_touch();
notify pgrst, 'reload schema';
