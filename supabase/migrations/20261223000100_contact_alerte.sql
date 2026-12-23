-- =====================================================================
-- Immo-Zen – Formulaire de contact du site : e-mail d'alerte rétabli et filtre des messages indésirables.
-- La fonction en production était revenue à la version sans e-mail (20261018000300) : elle est recréée ici avec l'envoi
-- à l'adresse de contact. Un message indésirable (même texte déjà reçu d'une autre adresse dans les 90 jours, ou trois
-- liens et plus) reste visible dans Administration → Prospects commerciaux, classé « perdu », sans e-mail.
-- Annulation : rollback/20261223000100_contact_alerte.down.sql
-- =====================================================================

/* Texte d'un message sans lien, ponctuation ni majuscules, pour comparer deux demandes. */
create or replace function public.iz_lead_text(p text)
returns text language sql immutable set search_path = public as $$
  select trim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '(https?://|www\.)\S+', ' ', 'g'), '[^[:alnum:]]+', ' ', 'g'))
$$;
revoke all on function public.iz_lead_text(text) from public, anon, authenticated;

create or replace function public.iz_submit_lead(p_name text, p_email text, p_phone text, p_message text, p_topic text default null, p_website text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_to text; v_topic text; v_text text; v_spam boolean;
begin
  if coalesce(p_website, '') <> '' then return true; end if;            -- champ piège rempli : robot, ignoré sans erreur
  p_name := trim(coalesce(p_name, '')); p_email := lower(trim(coalesce(p_email, '')));
  if char_length(p_name) not between 2 and 200 then raise exception 'Indiquez votre nom.' using errcode = 'check_violation'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(p_email) > 200 then raise exception 'Adresse e-mail invalide.' using errcode = 'check_violation'; end if;
  if char_length(coalesce(p_message, '')) > 4000 or char_length(coalesce(p_phone, '')) > 40 then raise exception 'Message trop long.' using errcode = 'check_violation'; end if;
  if (select count(*) from platform_leads where email = p_email and created_at > now() - interval '1 day') >= 3
     or (select count(*) from platform_leads where source like 'Site%' and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de demandes : réessayez plus tard.' using errcode = 'check_violation';
  end if;
  v_topic := nullif(trim(coalesce(p_topic, '')), '');
  -- indésirable : texte déjà reçu d'une autre adresse (liens ignorés), ou au moins trois liens dans le message
  v_text := iz_lead_text(p_message);
  v_spam := (select count(*) from regexp_matches(coalesce(p_message, ''), 'https?://', 'gi')) >= 3
    or (char_length(v_text) >= 40 and exists (select 1 from platform_leads
          where source like 'Site%' and created_at > now() - interval '90 days' and email <> p_email and iz_lead_text(notes) = v_text));

  insert into platform_leads (name, email, phone, source, status, notes)
  values (left(p_name, 200), p_email, nullif(left(trim(coalesce(p_phone, '')), 40), ''),
          left(case when v_spam then 'Site (indésirable)' else 'Site' end || coalesce(' – ' || v_topic, ''), 120),
          case when v_spam then 'perdu' else 'nouveau' end, nullif(left(trim(coalesce(p_message, '')), 4000), ''))
  returning id into v_id;
  if v_spam then return true; end if;                                     -- gardée en administration, sans e-mail

  -- notification à l'équipe (adresse de support réglée en administration, sinon contact@immo-zen.fr)
  select coalesce(nullif(trim(support_email), ''), 'contact@immo-zen.fr') into v_to from app_config limit 1;
  insert into email_outbox (user_id, kind, to_emails, subject, body_text, reply_to, dedupe_key)
  values (null, 'contact_site', array[coalesce(v_to, 'contact@immo-zen.fr')],
    left('Site Immo-Zen – ' || coalesce(v_topic, 'Demande de contact') || ' – ' || left(p_name, 200), 200),
    'Nouvelle demande reçue depuis le formulaire « Être recontacté » du site.' || chr(10) || chr(10) ||
    'Nom : ' || left(p_name, 200) || chr(10) ||
    'E-mail : ' || p_email || chr(10) ||
    'Téléphone : ' || coalesce(nullif(left(trim(coalesce(p_phone, '')), 40), ''), '—') || chr(10) ||
    'Sujet : ' || coalesce(v_topic, '—') || chr(10) || chr(10) ||
    'Message :' || chr(10) || coalesce(nullif(left(trim(coalesce(p_message, '')), 4000), ''), '(aucun message)') || chr(10) || chr(10) ||
    'Répondez directement à cet e-mail pour écrire au visiteur. La demande figure aussi dans Administration → Prospects commerciaux.',
    p_email, 'contact:' || v_id);
  return true;
end $$;
revoke all on function public.iz_submit_lead(text, text, text, text, text, text) from public;
grant execute on function public.iz_submit_lead(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
