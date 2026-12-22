-- Annulation de 20261222000200_messages_sci.sql
drop table if exists public.sci_messages cascade;
drop function if exists public.iz_sci_message_notify();
drop function if exists public.iz_admin_sci_message(uuid, text);
create or replace function public.iz_admin_sci_dossier(p_dossier uuid, p_status text, p_note text default null, p_siren text default null)
returns sci_dossiers language plpgsql security definer set search_path = public as $$
declare d sci_dossiers; v_email text; v_msg text;
begin
  if not public.iz_is_admin() then raise exception 'Réservé à l''administrateur.' using errcode = '42501'; end if;
  if p_status not in ('envoye', 'annonce', 'depose', 'regularisation', 'immatricule', 'annule') then raise exception 'Statut inconnu.' using errcode = '22023'; end if;
  if p_siren is not null and replace(p_siren, ' ', '') !~ '^[0-9]{9}$' then raise exception 'SIREN invalide (9 chiffres).' using errcode = '22023'; end if;
  if p_status = 'immatricule' and coalesce(replace(p_siren, ' ', ''), '') = '' then raise exception 'Indiquez le SIREN.' using errcode = '22023'; end if;
  perform set_config('iz.sci_admin', 'on', true);
  update sci_dossiers set status = p_status, siren = coalesce(replace(p_siren, ' ', ''), siren),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'status', p_status, 'note', nullif(btrim(coalesce(p_note, '')), '')))
  where id = p_dossier and status <> 'brouillon' returning * into d;
  perform set_config('iz.sci_admin', 'off', true);
  if d.id is null then raise exception 'Dossier introuvable ou pas encore envoyé.'; end if;
  select email into v_email from auth.users where id = d.user_id;
  v_msg := case p_status
    when 'envoye' then 'Votre dossier est bien reçu : nous le relisons.'
    when 'annonce' then 'L’annonce légale de constitution est commandée.'
    when 'depose' then 'Le dossier est déposé au guichet unique. Le greffe l’instruit en général en une à deux semaines.'
    when 'regularisation' then 'Le greffe demande un complément : voir la note ci-dessous et votre dossier dans Immo-Zen.'
    when 'immatricule' then format('Votre SCI est immatriculée (SIREN %s). Le Kbis vous est transmis ; ajoutez la SCI à vos sociétés dans Immo-Zen.', d.siren)
    else 'Votre dossier est clos.' end;
  if v_email is not null then
    insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
    values (d.user_id, 'dossier_sci', array[v_email], format('Création de %s : %s', d.name, case p_status when 'immatricule' then 'SCI immatriculée' when 'regularisation' then 'complément demandé' else 'le dossier avance' end),
      v_msg || coalesce(E'\n\n' || nullif(btrim(coalesce(p_note, '')), ''), '') || E'\n\nSuivre le dossier : https://immo-zen.fr/app/#/creer-sci',
      'sci_dossier:' || d.id || ':' || jsonb_array_length(d.events));
  end if;
  return d;
end $$;
revoke all on function public.iz_admin_sci_dossier(uuid, text, text, text) from public, anon;
grant execute on function public.iz_admin_sci_dossier(uuid, text, text, text) to authenticated;
notify pgrst, 'reload schema';
