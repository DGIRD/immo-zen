-- =====================================================================
-- Immo-Zen – Demande d'avis (Trustpilot) par e-mail aux utilisateurs.
--   iz_queue_review_requests(adresses, date) met en file un message par compte, à partir d'une liste validée à la main.
--   Un seul message par compte, jamais à une adresse désinscrite ; une désinscription avant la date annule l'envoi.
-- Annulation : rollback/20261223000200_demande_avis.down.sql
-- =====================================================================

alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('confirmation_paiement','quittance','relance','relance_a_valider','invitation_locataire','contact_site','facture_abonnement','alerte_exploitation','inscription_site','alerte_irl','bienvenue','alerte_bailleur','attestation_assurance','dossier_sci','demande_avis'));
alter table public.email_outbox drop constraint if exists email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template is null or template in ('bienvenue','avis'));

create or replace function public.iz_unsubscribe(p_token uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_email text;
begin
  update site_subscribers set unsubscribed_at = coalesce(unsubscribed_at, now()), marketing_consent = false,
         irl_alert_month = null, paris_alert = false, welcome_step = 0, updated_at = now()
   where unsubscribe_token = p_token returning id, email into v_id, v_email;
  if v_id is null then return 'inconnu'; end if;
  update email_outbox set status = 'annule' where kind = 'demande_avis' and status = 'a_envoyer' and lower(to_emails[1]) = v_email;
  return 'desinscrit';
end $$;
revoke all on function public.iz_unsubscribe(uuid) from public;
grant execute on function public.iz_unsubscribe(uuid) to anon, authenticated;

create or replace function public.iz_queue_review_requests(p_emails text[], p_at timestamptz)
returns int language plpgsql security definer set search_path = public as $$
declare v_user record; v_sub site_subscribers%rowtype; v_unsub text; v_n int := 0; v_added int;
begin
  for v_user in
    select u.id, lower(u.email) as email from auth.users u
     where u.email_confirmed_at is not null and lower(u.email) in (select lower(trim(e)) from unnest(p_emails) e)
  loop
    -- fiche sans accord commercial : elle porte seulement le lien de désinscription
    insert into site_subscribers (email, first_source, sources) values (v_user.email, 'compte', array['compte'])
      on conflict (email) do nothing;
    select * into v_sub from site_subscribers where email = v_user.email;
    continue when v_sub.unsubscribed_at is not null;
    v_unsub := 'https://immo-zen.fr/inscription.html?desinscrire=' || v_sub.unsubscribe_token;
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, template, template_data, scheduled_at, dedupe_key)
    values (v_user.id, 'demande_avis', array[v_user.email], 'Que pensez-vous d’Immo-Zen ?',
      'Bonjour,' || chr(10) || chr(10) ||
      'Vous avez créé un compte sur Immo-Zen, et votre avis nous intéresse.' || chr(10) || chr(10) ||
      'Qu’il soit positif ou négatif, il nous aide à améliorer l’application et éclaire les autres propriétaires bailleurs. Cela prend environ deux minutes :' || chr(10) ||
      'https://fr.trustpilot.com/evaluate/immo-zen.fr' || chr(10) || chr(10) ||
      'Un problème, une fonction qui manque ? Répondez simplement à cet e-mail, nous vous lirons avec attention.' || chr(10) || chr(10) ||
      'Merci pour votre confiance,' || chr(10) || 'L’équipe Immo-Zen' || chr(10) || chr(10) ||
      'Vous recevez cet e-mail car vous avez un compte Immo-Zen. Ne plus recevoir ce type de message : ' || v_unsub,
      'avis', jsonb_build_object('unsub', v_unsub), p_at, 'avis:' || v_user.id)
    on conflict (dedupe_key) do nothing;
    get diagnostics v_added = row_count;
    v_n := v_n + v_added;
  end loop;
  return v_n;
end $$;
revoke all on function public.iz_queue_review_requests(text[], timestamptz) from public, anon, authenticated;

notify pgrst, 'reload schema';
