/**
 * Administration › À traiter : tout ce qui attend une action, du plus urgent au moins urgent.
 * Calcul sans effet, à partir des listes déjà chargées par l'administration.
 */
import type { Incident, Lead, Purchase } from '../data/platform.ts';
import { SCI_STATUS_LABELS, type SciDossierRow } from '../data/sciDossiers.ts';
import type { StoredCap } from '../data/market.ts';
import { currentBenchmarks, quarterOf, type RateBenchmark, type UsuryRate } from './loanRates.ts';
import { date } from './format.ts';

export type AdminTab = 'traiter' | 'comptes' | 'prospects' | 'inscrits' | 'dossiers' | 'achats' | 'offres' | 'acces' | 'marche' | 'incidents' | 'journal';
export interface AdminTodo {
  key: string;
  kind: 'dossier' | 'message' | 'bilan' | 'prospect' | 'incident' | 'marche';
  at: string;
  /** Urgent : un client attend, ou une donnée est déjà périmée. */
  urgent: boolean;
  title: string;
  detail: string;
  tab: AdminTab;
  /** Identifiant de l'élément (dossier, prospect, achat, référence de l'incident). */
  ref: string;
  incident?: Incident;
}

/** Prospect écarté : marqué indésirable, ou classé par le filtre du formulaire du site. */
export const isSpamLead = (l: Pick<Lead, 'status' | 'source'>) => l.status === 'spam' || (l.source ?? '').startsWith('Site (indésirable)');

/** Dernier jour où chaque donnée de marché est valable, et si elle est à mettre à jour maintenant (15 jours avant la fin). */
export function marketDue(d: { usury: UsuryRate[]; benchmarks: RateBenchmark[]; caps: Pick<StoredCap, 'territory' | 'valid_to'>[] }, today: string): { label: string; before: string; due: boolean; late: boolean }[] {
  const DAY = 86_400_000;
  const plus = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
  const line = (label: string, before: string) => ({ label, before, late: before <= today, due: before <= plus(today, 15) });
  const out: { label: string; before: string; due: boolean; late: boolean }[] = [];
  // taux d'usure : publiés chaque trimestre ; à jour jusqu'à la fin du dernier trimestre saisi
  const q = quarterOf(today);
  const lastUsury = d.usury.map((u) => u.valid_to).filter((x): x is string => !!x).sort().at(-1) ?? null;
  out.push(line('Taux d’usure', lastUsury ? plus(lastUsury, 1) : q.from));
  // barème des taux de crédit : facultatif ; signalé seulement s'il a déjà été rempli
  const bench = currentBenchmarks(d.benchmarks, today);
  if (bench) out.push(line('Barème des taux de crédit', plus(bench.on, 45)));
  // plafonds d'encadrement : fin de validité la plus proche parmi les territoires (dernière période de chacun)
  const ends = new Map<string, string>();
  for (const c of d.caps) if (c.valid_to && c.valid_to > (ends.get(c.territory) ?? '')) ends.set(c.territory, c.valid_to);
  for (const [t, end] of [...ends].sort((a, b) => a[1].localeCompare(b[1])).slice(0, 9)) if (plus(end, 1) <= plus(today, 30)) out.push(line(`Plafonds de loyer, ${t}`, plus(end, 1)));
  return out;
}

const INCIDENT_LABEL: Record<Incident['kind'], string> = { email: 'E-mail non envoyé', tache: 'Tâche serveur en erreur', stripe: 'Événement de paiement en erreur' };

export function adminTodos(d: {
  leads: Lead[]; dossiers: SciDossierRow[]; purchases: Purchase[]; incidents: Incident[];
  market: { usury: UsuryRate[]; benchmarks: RateBenchmark[]; caps: Pick<StoredCap, 'territory' | 'valid_to'>[] } | null;
  emailOf: (userId: string | null) => string | null;
}, today: string): AdminTodo[] {
  const out: AdminTodo[] = [];
  const NEXT: Partial<Record<SciDossierRow['status'], string>> = {
    envoye: 'À relire, puis commander l’annonce légale', annonce: 'À déposer au guichet unique', regularisation: 'Complément à envoyer au greffe', depose: 'Déposé : attendre le Kbis ou une demande du greffe',
  };
  for (const r of d.dossiers) {
    if (r.unanswered) out.push({ key: `message:${r.id}`, kind: 'message', at: r.unanswered, urgent: true, title: `Répondre au client de ${r.name}`, detail: `${r.email ?? 'Client'} a écrit le ${date(r.unanswered)}`, tab: 'dossiers', ref: r.id });
    const next = NEXT[r.status];
    if (next && r.status !== 'depose') out.push({ key: `dossier:${r.id}`, kind: 'dossier', at: r.events.at(-1)?.at ?? r.submitted_at ?? r.updated_at, urgent: true, title: `Dossier ${r.name}`, detail: `${SCI_STATUS_LABELS[r.status]}. ${next}`, tab: 'dossiers', ref: r.id });
  }
  for (const p of d.purchases) {
    if (p.kind !== 'bilan_structuration' || p.used_at) continue;
    out.push({ key: `bilan:${p.id}`, kind: 'bilan', at: p.created_at, urgent: true, title: 'Bilan de structuration à rendre', detail: `${d.emailOf(p.user_id) ?? 'Client'}, payé le ${date(p.created_at)}`, tab: 'achats', ref: p.id });
  }
  for (const l of d.leads) {
    if (isSpamLead(l)) continue;
    const follow = l.next_follow_up && l.next_follow_up <= today && !['converti', 'perdu'].includes(l.status);
    if (l.status !== 'nouveau' && !follow) continue;
    out.push({ key: `prospect:${l.id}`, kind: 'prospect', at: follow ? l.next_follow_up! : l.created_at, urgent: false,
      title: l.status === 'nouveau' ? `Répondre à ${l.name}` : `Relancer ${l.name}`, detail: [l.source, l.email ?? l.phone, l.notes?.replace(/\s+/g, ' ').slice(0, 140)].filter(Boolean).join(' · '), tab: 'prospects', ref: l.id });
  }
  for (const i of d.incidents) {
    // un e-mail encore en file est réessayé tout seul ; une tâche en cours n'est pas une panne
    if (i.handled_at || i.status === 'a_envoyer' || i.status === 'en_cours') continue;
    out.push({ key: `incident:${i.kind}:${i.ref ?? i.at}`, kind: 'incident', at: i.at, urgent: i.kind === 'stripe', title: INCIDENT_LABEL[i.kind], detail: i.detail, tab: 'incidents', ref: i.ref ?? '', incident: i });
  }
  if (d.market) {
    for (const m of marketDue(d.market, today)) {
      if (m.due) out.push({ key: `marche:${m.label}`, kind: 'marche', at: m.before, urgent: m.late, title: `${m.label} à mettre à jour`, detail: m.late ? `Périmé depuis le ${date(m.before)}` : `Avant le ${date(m.before)}`, tab: 'marche', ref: m.label });
    }
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at.localeCompare(b.at));
}
