-- Annule 20261221000100_dossiers_sci.sql (les achats « frais_legaux_sci » enregistrés sont supprimés).
drop policy if exists iz_documents_admin_sci_read on storage.objects;
drop function if exists public.iz_admin_can_read_sci(text);
drop function if exists public.iz_admin_sci_dossier(uuid, text, text, text);
drop function if exists public.iz_sci_dossier_paid(uuid, uuid, text, int, boolean);
drop table if exists public.sci_dossiers;
drop function if exists public.iz_sci_dossier_rules();
delete from public.purchases where kind = 'frais_legaux_sci';
alter table public.purchases drop constraint if exists purchases_kind_check;
alter table public.purchases add constraint purchases_kind_check check (kind in ('creation_sci', 'bilan_structuration'));
delete from public.email_outbox where kind = 'dossier_sci';
alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur','attestation_assurance'));
delete from public.plans where code = 'frais_legaux_sci';
notify pgrst, 'reload schema';
