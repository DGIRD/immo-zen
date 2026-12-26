-- Annulation de 20261226000100_bail_anterieur_achat.sql : échéancier depuis le début du bail.
create or replace function public.iz_generate_rent_charges(p_lease uuid, p_until date default null)
returns int language plpgsql security invoker set search_path = public as $$
declare
  l leases%rowtype; m date; me date; ps date; pe date; dim int; ratio numeric; v_until date; v_due date; v_from date; n int := 0; k int;
begin
  select * into l from leases where id = p_lease;
  if not found then raise exception 'Bail introuvable.'; end if;
  v_until := coalesce(p_until, iz_today_paris());
  if l.end_date is not null then v_until := least(v_until, l.end_date); end if;
  select case when s.rental_settings ->> 'ledger_start_mode' = 'date' and coalesce(s.rental_settings ->> 'ledger_start_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
              then (s.rental_settings ->> 'ledger_start_date')::date end
    into v_from from user_settings s where s.user_id = l.user_id;
  v_from := greatest(l.start_date, coalesce(v_from, l.start_date));
  m := date_trunc('month', v_from)::date;
  while m <= v_until loop
    me := (m + interval '1 month' - interval '1 day')::date;
    ps := greatest(m, l.start_date);
    pe := least(me, coalesce(l.end_date, me));
    dim := extract(day from me)::int;
    ratio := (pe - ps + 1)::numeric / dim;
    v_due := least(greatest(m + (l.payment_day - 1), ps), pe);
    insert into rent_charges (user_id, lease_id, kind, period_start, period_end, due_date, rent_amount, charges_amount)
    values (l.user_id, l.id, 'loyer', ps, pe, v_due, round(l.rent_hc * ratio, 2), round(l.charges_amount * ratio, 2))
    on conflict do nothing;
    get diagnostics k = row_count;
    n := n + k;
    m := (m + interval '1 month')::date;
  end loop;
  return n;
end $$;

drop function if exists public.iz_rent_start_after_purchase(date, date);
