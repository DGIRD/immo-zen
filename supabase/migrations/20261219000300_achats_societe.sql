-- Paiement en ligne de l'offre société (grille du 19/12/2026).
--  * Option société : 4,90 €/mois par structure suivie au-delà de celle incluse dans Pro ; ligne en quantité
--    ajoutée à l'abonnement Stripe, recopiée par le webhook dans subscriptions.societe_slots.
--  * Création de SCI (99 € HT, 79 € HT avec Pro) et bilan de structuration (290 €) : paiements uniques,
--    enregistrés par le webhook dans public.purchases. Un bilan payé donne aussi droit à une création de SCI
--    (prix « déduit »). Une création de SCI payée sert à générer les statuts d'une SCI (même nom ensuite).
--  * Limites appliquées seulement quand « Appliquer les limites des formules » est activé (1er mars 2027).
-- Annulation : rollback/20261219000300_achats_societe.down.sql

alter table public.subscriptions add column if not exists societe_slots int not null default 0 check (societe_slots between 0 and 100);

-- Prix affichés (TTC, centimes) ; identifiants Stripe à saisir dans Administration › Offres et tarifs.
insert into public.plans (code, label, amount_cents, billing_interval, tier, kind, sort, active) values
  ('option_societe',       'Option société (par structure, mensuel)', 490,   'month', null, 'option', 91, true),
  ('creation_sci',         'Création de SCI',                          11880, 'year',  null, 'option', 92, true),
  ('creation_sci_pro',     'Création de SCI (formule Pro)',            9480,  'year',  null, 'option', 93, true),
  ('bilan_structuration',  'Bilan de structuration',                   29000, 'year',  null, 'option', 94, true)
on conflict (code) do nothing;

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('creation_sci', 'bilan_structuration')),
  stripe_session_id text,
  amount_cents int not null default 0 check (amount_cents >= 0),
  note text check (char_length(note) <= 200),
  used_at timestamptz,
  used_for text check (char_length(used_for) <= 160),
  created_at timestamptz not null default now()
);
create unique index if not exists purchases_session_kind on public.purchases (stripe_session_id, kind) where stripe_session_id is not null;
create index if not exists purchases_user on public.purchases (user_id);
alter table public.purchases enable row level security;
drop policy if exists purchases_read on public.purchases;
create policy purchases_read on public.purchases for select to authenticated using (user_id = auth.uid() or public.iz_is_admin());
revoke insert, update, delete on public.purchases from anon, authenticated;
grant select on public.purchases to authenticated;

-- Achat encaissé (appelé par le webhook, clé de service) ; idempotent par session Stripe.
create or replace function public.iz_record_purchase(p_user uuid, p_kind text, p_session text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into purchases (user_id, kind, stripe_session_id, amount_cents)
  values (p_user, p_kind, p_session, coalesce(p_amount, 0))
  on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  -- bilan de structuration : la création de SCI qui suit est comprise (prix déduit)
  if p_kind = 'bilan_structuration' then
    insert into purchases (user_id, kind, stripe_session_id, amount_cents, note)
    values (p_user, 'creation_sci', p_session, 0, 'Comprise dans le bilan de structuration')
    on conflict (stripe_session_id, kind) where stripe_session_id is not null do nothing;
  end if;
end $$;
revoke all on function public.iz_record_purchase(uuid, text, text, int) from public, anon, authenticated;

-- Statuts d'une SCI : autorisés si les limites ne s'appliquent pas, pour un administrateur, pour une SCI déjà
-- payée (même nom), ou en utilisant une création de SCI payée et pas encore utilisée.
create or replace function public.iz_use_sci_credit(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c app_config; v_name text := lower(btrim(coalesce(p_name, ''))); v_id uuid;
begin
  if u is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  if char_length(v_name) = 0 or char_length(v_name) > 160 then raise exception 'Dénomination invalide.' using errcode = '22023'; end if;
  select * into c from app_config limit 1;
  if not coalesce(c.enforce_subscription, false) then return jsonb_build_object('ok', true, 'reason', 'lancement'); end if;
  if exists (select 1 from admins where user_id = u) then return jsonb_build_object('ok', true, 'reason', 'administrateur'); end if;
  perform pg_advisory_xact_lock(hashtextextended('iz_sci:' || u::text, 0));
  if exists (select 1 from purchases where user_id = u and kind = 'creation_sci' and lower(used_for) = v_name) then
    return jsonb_build_object('ok', true, 'reason', 'deja_payee');
  end if;
  select id into v_id from purchases where user_id = u and kind = 'creation_sci' and used_at is null order by created_at limit 1 for update;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'a_payer'); end if;
  update purchases set used_at = now(), used_for = btrim(p_name) where id = v_id;
  return jsonb_build_object('ok', true, 'reason', 'credit_utilise');
end $$;
revoke all on function public.iz_use_sci_credit(text) from public, anon;
grant execute on function public.iz_use_sci_credit(text) to authenticated;

-- Sociétés suivies autorisées : 1 incluse en Pro, plus l'option société (null : illimité).
create or replace function public.iz_societe_allowance(p_user uuid)
returns int language plpgsql stable security definer set search_path = public as $$
declare c app_config; v_slots int;
begin
  select * into c from app_config limit 1;
  if not coalesce(c.enforce_subscription, false) or exists (select 1 from admins where user_id = p_user) then return null; end if;
  select coalesce(societe_slots, 0) into v_slots from subscriptions
   where user_id = p_user and status in ('active', 'trialing', 'past_due') and source = 'stripe';
  return (case when iz_user_tier(p_user) = 'pro' then 1 else 0 end) + coalesce(v_slots, 0);
end $$;
revoke all on function public.iz_societe_allowance(uuid) from public, anon, authenticated;

create or replace function public.iz_plan_check_entity()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_max int; n int;
begin
  if new.kind = 'foyer' or new.archived_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.archived_at is null and old.kind <> 'foyer' then return new; end if;
  v_max := iz_societe_allowance(new.user_id);
  if v_max is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('iz_plan:' || new.user_id::text, 0));
  select count(*) into n from entities where user_id = new.user_id and kind <> 'foyer' and archived_at is null and id <> new.id;
  if n >= v_max then
    raise exception '%', case when v_max = 0
      then 'Le suivi d''une société demande la formule Pro (une société incluse) ou l''option société : « Mon compte › Abonnement ».'
      else format('%s société(s) suivie(s) au plus avec votre abonnement : ajoutez une option société dans « Mon compte › Abonnement ».', v_max) end
      using errcode = 'P0001', hint = 'iz_plan_limit';
  end if;
  return new;
end $$;
drop trigger if exists iz_plan_check_entity on public.entities;
create trigger iz_plan_check_entity before insert or update of kind, archived_at on public.entities
  for each row execute function public.iz_plan_check_entity();

-- Formule du compte : sociétés autorisées et achats disponibles, pour l'interface.
create or replace function public.iz_my_societe_offer()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Session expirée.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'allowance', iz_societe_allowance(u),
    'slots', coalesce((select societe_slots from subscriptions where user_id = u), 0),
    'used', (select count(*) from entities where user_id = u and kind <> 'foyer' and archived_at is null),
    'sci_credits', (select count(*) from purchases where user_id = u and kind = 'creation_sci' and used_at is null),
    'sci_paid_for', coalesce((select jsonb_agg(used_for order by used_at) from purchases where user_id = u and kind = 'creation_sci' and used_for is not null), '[]'::jsonb),
    'bilans', (select count(*) from purchases where user_id = u and kind = 'bilan_structuration'));
end $$;
revoke all on function public.iz_my_societe_offer() from public, anon;
grant execute on function public.iz_my_societe_offer() to authenticated;

notify pgrst, 'reload schema';
