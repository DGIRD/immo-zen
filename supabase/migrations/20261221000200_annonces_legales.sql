-- Annonces légales commandées par API (Pappers Services) pour la création de SCI clé en main (21/12/2026).
--  * public.legal_notice_orders : une ligne par commande (mode test ou production), écrite par la fonction
--    « annonce-legale » avec le rôle service ; l'administrateur et le client du dossier la lisent ;
--  * une seule commande active (non annulée) par dossier et par mode : verrou posé AVANT l'appel à Pappers,
--    pour qu'un double clic ne paie pas deux annonces.
-- Annulation : rollback/20261221000200_annonces_legales.down.sql

create table if not exists public.legal_notice_orders (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.sci_dossiers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'pappers' check (provider in ('pappers')),
  mode text not null check (mode in ('test', 'production')),
  -- « Commande en cours » tant que Pappers n'a pas répondu, puis le statut Pappers
  -- (« En attente de paiement », « En cours », « Publiée », « Annulée ») ou « Échec » si l'appel a échoué
  status text not null default 'Commande en cours' check (char_length(status) between 1 and 60),
  id_commande bigint,
  departement text not null check (departement ~ '^(0[1-9]|1[0-9]|2[1-9]|[3-8][0-9]|9[0-5]|2A|2B|97[1-6])$'),
  journal_id text not null,
  journal text,
  type_id text not null,
  type_label text,
  content text not null check (char_length(content) between 20 and 20000),
  price_cents int,
  publication_date text,
  closing_date text,
  notice_number text,
  attestation_doc uuid references public.documents(id) on delete set null,
  justificatif_doc uuid references public.documents(id) on delete set null,
  error text check (char_length(error) <= 1000),
  ordered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mode, id_commande)
);
create unique index if not exists legal_notice_orders_active on public.legal_notice_orders (dossier_id, mode)
  where status not in ('Annulée', 'Échec');
create index if not exists legal_notice_orders_dossier on public.legal_notice_orders (dossier_id, created_at desc);

alter table public.legal_notice_orders enable row level security;
drop policy if exists legal_notice_orders_read on public.legal_notice_orders;
create policy legal_notice_orders_read on public.legal_notice_orders for select to authenticated
  using (user_id = auth.uid() or public.iz_is_admin());
revoke all on public.legal_notice_orders from anon, authenticated;
grant select on public.legal_notice_orders to authenticated;

notify pgrst, 'reload schema';
