-- Annulation de 20261222000300_signature_sci.sql (les procédures de SCI sont supprimées).
drop trigger if exists iz_sign_sci_trace on public.sign_requests;
drop function if exists public.iz_sign_sci_trace();
delete from public.sign_requests where kind <> 'bail';
delete from public.sign_signers where role = 'signataire';
alter table public.sign_signers drop constraint if exists sign_signers_role_check;
alter table public.sign_signers add constraint sign_signers_role_check check (role in ('bailleur', 'locataire'));
drop index if exists public.sign_requests_open_sci;
alter table public.sign_requests drop column if exists doc_key;
alter table public.sign_requests drop column if exists sci_dossier_id;
alter table public.sign_requests drop constraint if exists sign_requests_kind_check;
alter table public.sign_requests drop column if exists kind;
notify pgrst, 'reload schema';
