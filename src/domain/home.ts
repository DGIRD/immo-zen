/**
 * Accueil : « que faire maintenant ? ». Toutes les choses à faire du compte, de la plus urgente à la moins urgente ;
 * la première est mise en avant. Calcul sans effet : l'écran ne fait qu'afficher.
 */
import type { LedgerSettings } from './ledger.ts';
import { ledgerRows, ledgerSettings, ledgerTodo } from './ledger.ts';
import type { Lease, Property } from '../data/types.ts';
import { date, dateTime, money } from './format.ts';
import { isOwned } from './property.ts';
import { revisionPlan } from './irl.ts';
import { leaseTenants, monthLabel, tenantName } from './rental.ts';

type LedgerInput = Parameters<typeof ledgerRows>[0];
export type HomeInput = Omit<LedgerInput, 'leases'> & {
  leases: Lease[];
  properties: Property[];
  receipts: Parameters<typeof ledgerTodo>[2];
  leaseTenants: Parameters<typeof leaseTenants>[1];
  tenants: Parameters<typeof leaseTenants>[2];
  reminders: { id: string; lease_id: string; status: string; created_at: string }[];
  tasks: { id: string; property_id: string | null; title: string; due_date: string | null; done_at: string | null }[];
  contacts: { id: string; name: string; archived_at: string | null; next_follow_up: string | null }[];
};

export type HomeKind = 'loyer' | 'visite' | 'relance_a_valider' | 'quittances' | 'relance' | 'tache' | 'revision';
export interface HomeAction {
  key: string;
  kind: HomeKind;
  /** Date de référence (AAAA-MM-JJ) ; sert au tri dans une même priorité. */
  at: string;
  late: boolean;
  title: string;
  detail: string;
  /** Bouton principal : page à ouvrir (un loyer attendu ouvre la saisie du paiement à la place). */
  cta: string;
  to: string;
  pay?: { leaseId: string; month: string };
}

const DAY = 86400000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
const nDays = (n: number) => `${n} jour${n > 1 ? 's' : ''}`;

/** Rang d'une chose à faire : l'argent attendu d'abord, puis ce qui a une heure, puis le courant. */
const RANK: Record<HomeKind, number> = { loyer: 0, visite: 1, relance_a_valider: 2, quittances: 3, relance: 4, tache: 4, revision: 5 };

export function homeActions(d: HomeInput, today: string, settings: LedgerSettings = ledgerSettings(null)): HomeAction[] {
  const horizon = addDays(today, 7);
  const lease = (id: string) => d.leases.find((l) => l.id === id);
  const place = (id: string) => d.properties.find((p) => p.id === lease(id)?.property_id)?.title ?? 'Bail';
  const who = (id: string) => leaseTenants(id, d.leaseTenants, d.tenants).map(tenantName).join(' et ');
  const out: (HomeAction & { rank?: number })[] = [];

  // loyers en retard : une ligne par bail (mêmes montants que Loyers et paiements)
  const todo = ledgerTodo(ledgerRows(d, settings, today), d.allocations, d.receipts, settings);
  const byLease = new Map<string, typeof todo.unpaid>();
  for (const r of todo.unpaid) byLease.set(r.lease_id, [...(byLease.get(r.lease_id) ?? []), r]);
  for (const [id, list] of byLease) {
    const rows = [...list].sort((a, b) => a.month.localeCompare(b.month));
    const first = rows[0]!;
    const due = [first.loyer, first.report, ...first.others].map((c) => c?.due_date).filter((x): x is string => !!x).sort()[0] ?? `${first.month}-01`;
    const late = Math.max(0, days(due, today));
    const name = who(id);
    const rest = rows.reduce((s, r) => s + r.overdueRest, 0);
    const since = late ? `attendu depuis ${nDays(late)}` : 'attendu aujourd’hui';
    out.push({ key: `loyer:${id}`, kind: 'loyer', at: due, late: true,
      title: rows.length > 1 ? `${rows.length} loyers ${name ? `de ${name} ` : ''}sont en retard` : `Le loyer ${name ? `de ${name} ` : ''}est ${since}`,
      detail: `${place(id)}, ${rows.length > 1 ? `depuis ${monthLabel(`${first.month}-01`)}` : monthLabel(`${first.month}-01`)}, reste ${money(rest)}`,
      cta: 'Je l’ai reçu', to: `/baux/${id}`, pay: { leaseId: id, month: first.month } });
  }

  for (const p of d.properties) {
    const day = p.visit_at?.slice(0, 10);
    if (day && day >= today && day <= horizon) {
      out.push({ key: `visite:${p.id}`, kind: 'visite', at: p.visit_at!, late: false, rank: day <= addDays(today, 1) ? 1 : 4,
        title: `Visite : ${p.title}`, detail: `${day === today ? 'Aujourd’hui, ' : day === addDays(today, 1) ? 'Demain, ' : ''}${dateTime(p.visit_at)}`, cta: 'Ouvrir la fiche', to: `/bien/${p.id}` });
    }
    if (p.follow_up_date && p.follow_up_date <= today && p.status !== 'archive' && !isOwned(p)) {
      out.push({ key: `relance:${p.id}`, kind: 'relance', at: p.follow_up_date, late: p.follow_up_date < today,
        title: `Relancer : ${p.title}`, detail: [p.next_action, `prévu le ${date(p.follow_up_date)}`].filter(Boolean).join(', '), cta: 'Ouvrir la fiche', to: `/bien/${p.id}` });
    }
  }

  for (const r of d.reminders) {
    if (r.status !== 'brouillon') continue;
    out.push({ key: `valider:${r.id}`, kind: 'relance_a_valider', at: r.created_at.slice(0, 10), late: false,
      title: `Une relance attend votre accord${who(r.lease_id) ? ` : ${who(r.lease_id)}` : ''}`, detail: `${place(r.lease_id)}, rien n’est envoyé sans vous`, cta: 'Relire et envoyer', to: `/baux/${r.lease_id}` });
  }

  const receipts = todo.toReceipt;
  if (receipts.length) {
    const places = [...new Set(receipts.map((r) => place(r.lease_id)))];
    out.push({ key: 'quittances', kind: 'quittances', at: `${receipts.map((r) => r.month).sort()[0]!}-28`, late: false,
      title: receipts.length > 1 ? `${receipts.length} quittances sont prêtes` : 'Une quittance est prête',
      detail: `Loyer réglé : ${places.slice(0, 3).join(', ')}${places.length > 3 ? ` et ${places.length - 3} autre${places.length > 4 ? 's' : ''}` : ''}`,
      cta: 'Voir et envoyer', to: '/loyers?afficher=a_traiter' });
  }

  for (const c of d.contacts) {
    if (c.archived_at || !c.next_follow_up || c.next_follow_up > today) continue;
    out.push({ key: `contact:${c.id}`, kind: 'relance', at: c.next_follow_up, late: c.next_follow_up < today,
      title: `Relancer : ${c.name}`, detail: `Contact, prévu le ${date(c.next_follow_up)}`, cta: 'Ouvrir le contact', to: `/contacts/${c.id}` });
  }
  for (const t of d.tasks) {
    if (t.done_at || !t.due_date || t.due_date > horizon) continue;
    out.push({ key: `tache:${t.id}`, kind: 'tache', at: t.due_date, late: t.due_date < today,
      title: t.title, detail: [d.properties.find((p) => p.id === t.property_id)?.title, `pour le ${date(t.due_date)}`].filter(Boolean).join(', '), cta: 'Ouvrir la fiche', to: `/bien/${t.property_id}` });
  }
  for (const l of d.leases) {
    if (!l.irl_enabled || revisionPlan(l, today, d.properties.find((p) => p.id === l.property_id)?.dpe ?? null).block) continue;
    out.push({ key: `revision:${l.id}`, kind: 'revision', at: today, late: false,
      title: `Le loyer de ${place(l.id)} peut être révisé`, detail: 'Le nouveau loyer est calculé avec l’indice publié', cta: 'Voir le nouveau loyer', to: `/baux/${l.id}` });
  }

  return out.sort((a, b) => (a.rank ?? RANK[a.kind]) - (b.rank ?? RANK[b.kind]) || a.at.localeCompare(b.at) || a.title.localeCompare(b.title, 'fr'))
    .map(({ rank: _r, ...x }) => x);
}

/** Titre de l'accueil. */
export const homeTitle = (n: number) => (n === 0 ? 'Bonjour, rien d’urgent' : n === 1 ? 'Bonjour, une chose à faire' : `Bonjour, ${n} choses à faire`);
