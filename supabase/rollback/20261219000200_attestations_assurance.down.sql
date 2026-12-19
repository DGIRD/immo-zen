-- Retour arrière de 20261219000200_attestations_assurance.sql
-- (les attestations déjà reçues restent dans les documents, catégorie « assurance »)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'immozen-rappels-assurance';
  end if;
end $$;
drop trigger if exists iz_insurance_document_added on public.documents;
drop table if exists public.insurance_requests;
drop function if exists public.iz_insurance_followups();
drop function if exists public.iz_request_insurance(uuid, uuid);
drop function if exists public.iz__queue_insurance_email(uuid, boolean);
drop function if exists public.iz_insurance_document_added();
drop function if exists public.iz_insurance_request_rules();
delete from public.email_outbox where kind = 'attestation_assurance';
alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur'));
notify pgrst, 'reload schema';
