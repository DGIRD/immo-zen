-- Signature électronique des documents de création de SCI (22/12/2026) : statuts, pouvoir des gérants,
-- déclarations de non-condamnation. Même procédure que les baux (fonction serveur « signature ») :
--  * sign_requests : type de document (kind), dossier SCI et clé de la pièce (doc_key : statuts, pouvoir, dnc-<nom>) ;
--  * sign_signers  : rôle « signataire » (associé, gérant), en plus de bailleur / locataire ;
--  * document signé : e-mail de trace à contact@immo-zen.fr (app_config.support_email).
-- Additive et idempotente. Annulation : rollback/20261222000300_signature_sci.down.sql

alter table public.sign_requests add column if not exists kind text not null default 'bail';
alter table public.sign_requests drop constraint if exists sign_requests_kind_check;
alter table public.sign_requests add constraint sign_requests_kind_check check (kind in ('bail', 'statuts', 'pouvoir', 'dnc'));
alter table public.sign_requests add column if not exists sci_dossier_id uuid references public.sci_dossiers(id) on delete set null;
alter table public.sign_requests add column if not exists doc_key text check (doc_key is null or char_length(doc_key) between 1 and 200);
-- une seule procédure en cours par pièce du dossier
create unique index if not exists sign_requests_open_sci on public.sign_requests (sci_dossier_id, doc_key) where status = 'en_cours' and sci_dossier_id is not null;

alter table public.sign_signers drop constraint if exists sign_signers_role_check;
alter table public.sign_signers add constraint sign_signers_role_check check (role in ('bailleur', 'locataire', 'signataire'));

grant select on public.sci_dossiers to service_role;

-- Document de SCI signé par tous : trace au support.
create or replace function public.iz_sign_sci_trace() returns trigger language plpgsql security definer set search_path = public as $$
declare c app_config; v_name text; v_email text;
begin
  if new.sci_dossier_id is null or new.status <> 'signe' or old.status = 'signe' then return new; end if;
  select * into c from app_config limit 1;
  if c.support_email is null then return new; end if;
  select name into v_name from sci_dossiers where id = new.sci_dossier_id;
  select email into v_email from auth.users where id = new.user_id;
  insert into email_outbox (user_id, kind, to_emails, subject, body_text, dedupe_key)
  values (null, 'alerte_exploitation', array[c.support_email], format('[Trace SCI] %s : %s signé électroniquement', coalesce(v_name, 'SCI'), new.title),
    format(E'Le document « %s » de la SCI %s est signé par tous les signataires (%s, heure de Paris).\nCompte : %s\n\nLe document signé et son dossier de preuve sont rangés dans les documents du client.',
      new.title, coalesce(v_name, ''), to_char(coalesce(new.completed_at, now()) at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'), coalesce(v_email, new.user_id::text)),
    'sci_signe:' || new.id)
  on conflict (dedupe_key) do nothing;
  return new;
end $$;
revoke all on function public.iz_sign_sci_trace() from public, anon, authenticated;
drop trigger if exists iz_sign_sci_trace on public.sign_requests;
create trigger iz_sign_sci_trace after update of status on public.sign_requests for each row execute function public.iz_sign_sci_trace();

notify pgrst, 'reload schema';
