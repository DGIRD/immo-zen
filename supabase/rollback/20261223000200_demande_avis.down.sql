-- Annule 20261223000200_demande_avis.sql (les demandes d'avis en file ou envoyées sont effacées).
drop function if exists public.iz_queue_review_requests(text[], timestamptz);
create or replace function public.iz_unsubscribe(p_token uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update site_subscribers set unsubscribed_at = coalesce(unsubscribed_at, now()), marketing_consent = false,
         irl_alert_month = null, paris_alert = false, welcome_step = 0, updated_at = now()
   where unsubscribe_token = p_token returning id into v_id;
  return case when v_id is null then 'inconnu' else 'desinscrit' end;
end $$;
delete from public.email_outbox where kind = 'demande_avis';
alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur','attestation_assurance','dossier_sci'));
alter table public.email_outbox drop constraint if exists email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template is null or template in ('bienvenue'));
notify pgrst, 'reload schema';
