/**
 * Gestion déléguée (administrateur seul, en attendant la carte professionnelle G) : fonctions pures.
 * Mandats (registre, durée, reconduction), honoraires et relevé de gestion mensuel, indicateurs
 * d'investisseur, calendrier des échéances, sélection des candidats et circuit des demandes.
 *
 * Tarifs par défaut alignés sur le marché observé (mandat Manda, juillet 2026) : mise en location
 * 80 % du loyer charges comprises, gestion 4,9 % TTC des sommes encaissées avec un minimum de 29,90 €
 * par mois et par lot, garantie loyers impayés 2,5 % TTC, exclusivité de 60 jours, préavis de 3 mois.
 * Améliorations : reconduction limitée, aide fiscale incluse, relevé consultable, sélection motivée.
 */
import type { Lease, Payment, Property, RentCharge } from '../data/types.ts';
import { chargeMonth } from './ledger.ts';
import { addDays, dayDiff, daysInMonth, iso, leaseState, parts } from './rental.ts';
import { round2 } from './simulator.ts';

// ------------------------------------------------------------------ types (tables management_*)

export type MandateStatus = 'brouillon' | 'actif' | 'suspendu' | 'resilie';
export interface Mandate {
  id: string; user_id: string; property_id: string; number: number; registered_on: string;
  mandant_kind: 'physique' | 'morale'; mandant_name: string; mandant_company_id: string | null; mandant_email: string | null;
  mandant_phone: string | null; mandant_address: string | null; mandant_rib_received: boolean;
  signed_on: string | null; start_date: string; duration_months: number; tacit_renewal: boolean; max_renewals: number;
  notice_months: number; exclusivity_days: number;
  tier: 'standard' | 'premium'; mission_location: boolean; mission_gestion: boolean; mission_gli: boolean;
  fee_location_pct: number; fee_gestion_pct: number; fee_gestion_min: number; fee_gli_pct: number; vat_rate: number;
  works_auto_threshold: number; payout_days: number; fiscal_included: boolean;
  listing_published_on: string | null; listing_views: number | null;
  status: MandateStatus; terminated_on: string | null; termination_reason: string | null; notes: string | null;
  version: number; created_at: string; updated_at: string;
}

export type ApplicationStatus = 'recue' | 'incomplete' | 'refusee' | 'prevalidee' | 'retenue';
export type Guarantee = 'aucune' | 'visale' | 'garant' | 'gli';
export interface MandateApplication {
  id: string; user_id: string; mandate_id: string; name: string; email: string | null; occupants: number; monthly_income: number;
  guarantee: Guarantee; guarantor_income: number; documents_complete: boolean; move_in: string | null;
  status: ApplicationStatus; refusal_reason: string | null; notes: string | null; version: number; created_at: string; updated_at: string;
}

export type RequestKind = 'documents_paiements' | 'administratif' | 'technique';
export type RequestStatus = 'nouvelle' | 'en_cours' | 'devis' | 'a_valider' | 'validee' | 'planifiee' | 'terminee' | 'annulee';
export interface Quote { supplier: string; amount: number; chosen?: boolean }
export interface ManagementRequest {
  id: string; user_id: string; mandate_id: string; kind: RequestKind; category: string | null; title: string; description: string | null;
  requester: 'locataire' | 'proprietaire' | 'gestionnaire'; urgency: 'normale' | 'urgente'; status: RequestStatus; quotes: Quote[];
  charged_to: 'proprietaire' | 'locataire'; owner_decision: 'auto' | 'acceptee' | 'refusee' | null; decided_at: string | null;
  scheduled_on: string | null; final_cost: number | null; closed_at: string | null; version: number; created_at: string; updated_at: string;
}

export interface StatementLine { kind: StatementLineKind; label: string; amount: number }
export type StatementLineKind = 'encaissement' | 'honoraires_gestion' | 'gli' | 'honoraires_location' | 'travaux' | 'report';
export interface ManagementStatement {
  id: string; user_id: string; mandate_id: string; month: string; called: number; collected: number; fees: number; works: number; payout: number;
  lines: StatementLine[]; status: 'arrete' | 'verse'; paid_on: string | null; version: number; created_at: string; updated_at: string;
}

export type MandateInput = Omit<Mandate, 'id' | 'user_id' | 'number' | 'registered_on' | 'version' | 'created_at' | 'updated_at'>;
export type ApplicationInput = Omit<MandateApplication, 'id' | 'user_id' | 'version' | 'created_at' | 'updated_at'>;
export type RequestInput = Omit<ManagementRequest, 'id' | 'user_id' | 'version' | 'created_at' | 'updated_at'>;

// ------------------------------------------------------------------ libellés

export const MANDATE_STATUS_LABELS: Record<MandateStatus, string> = { brouillon: 'Brouillon', actif: 'Actif', suspendu: 'Suspendu', resilie: 'Résilié' };
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  recue: 'Reçue', incomplete: 'Incomplète', refusee: 'Refusée', prevalidee: 'Prévalidée', retenue: 'Retenue',
};
export const GUARANTEE_LABELS: Record<Guarantee, string> = { aucune: 'Aucune', visale: 'Visale', garant: 'Garant physique', gli: 'Éligible à l’assurance loyers impayés' };
export const REQUEST_KIND_LABELS: Record<RequestKind, string> = {
  documents_paiements: 'Documents et paiements', administratif: 'Demande administrative', technique: 'Intervention technique',
};
export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  nouvelle: 'Nouvelle', en_cours: 'En cours', devis: 'Devis demandés', a_valider: 'À valider par le propriétaire', validee: 'Validée',
  planifiee: 'Intervention planifiée', terminee: 'Terminée', annulee: 'Annulée',
};
/** Catégories d'intervention technique (triage). */
export const TECH_CATEGORIES = ['Plomberie', 'Électricité', 'Chauffage et eau chaude', 'Serrurerie', 'Électroménager', 'Humidité et infiltration', 'Menuiserie', 'Nuisibles', 'Autre'];
export const LINE_LABELS: Record<StatementLineKind, string> = {
  encaissement: 'Loyers et charges encaissés', honoraires_gestion: 'Honoraires de gestion', gli: 'Garantie loyers impayés',
  honoraires_location: 'Honoraires de mise en location', travaux: 'Travaux et interventions', report: 'Solde débiteur du mois précédent',
};

/** Valeurs d'un nouveau mandat (offre standard). */
export function defaultMandate(propertyId: string, today: string): MandateInput {
  return {
    property_id: propertyId, mandant_kind: 'physique', mandant_name: '', mandant_company_id: null, mandant_email: null, mandant_phone: null,
    mandant_address: null, mandant_rib_received: false, signed_on: null, start_date: today, duration_months: 12, tacit_renewal: true,
    max_renewals: 9, notice_months: 3, exclusivity_days: 60, tier: 'standard', mission_location: true, mission_gestion: true, mission_gli: false,
    fee_location_pct: 0.8, fee_gestion_pct: 0.049, fee_gestion_min: 29.9, fee_gli_pct: 0.025, vat_rate: 0.2, works_auto_threshold: 300,
    payout_days: 5, fiscal_included: true, listing_published_on: null, listing_views: null, status: 'brouillon', terminated_on: null,
    termination_reason: null, notes: null,
  };
}

/** Grille premium : 6,9 % (min. 34,90 €), location 100 %, travaux validés jusqu'à 500 €. */
export function applyTier(m: MandateInput, tier: Mandate['tier']): MandateInput {
  return tier === 'premium'
    ? { ...m, tier, fee_gestion_pct: 0.069, fee_gestion_min: 34.9, fee_location_pct: 1, works_auto_threshold: 500 }
    : { ...m, tier, fee_gestion_pct: 0.049, fee_gestion_min: 29.9, fee_location_pct: 0.8, works_auto_threshold: 300 };
}

/** Contrôles de saisie (mêmes règles que la base). */
export function mandateErrors(m: MandateInput): Partial<Record<'mandant_name' | 'mandant_email' | 'mandant_company_id' | 'start_date' | 'terminated_on' | 'fees', string>> {
  const e: ReturnType<typeof mandateErrors> = {};
  if (!m.mandant_name.trim()) e.mandant_name = 'Nom du mandant requis.';
  if (m.mandant_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.mandant_email)) e.mandant_email = 'Adresse e-mail invalide.';
  if (m.mandant_company_id && !/^\d{9}$/.test(m.mandant_company_id)) e.mandant_company_id = 'Le SIREN compte 9 chiffres.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.start_date)) e.start_date = 'Date de prise d’effet requise.';
  if (m.status === 'resilie' && !m.terminated_on) e.terminated_on = 'Date de résiliation requise.';
  if (m.fee_gestion_pct > 0.3 || m.fee_location_pct > 2 || m.fee_gli_pct > 0.1) e.fees = 'Taux d’honoraires hors des limites (gestion ≤ 30 %, location ≤ 200 %, assurance loyers impayés ≤ 10 %).';
  if (!m.mission_location && !m.mission_gestion) e.fees = 'Cochez au moins la mise en location ou la gestion.';
  return e;
}

// ------------------------------------------------------------------ registre et durée

/** Référence du registre : M + année d'inscription + numéro sur 4 chiffres (ex. M2026-0001). */
export const mandateReference = (m: Pick<Mandate, 'number' | 'registered_on'>) => `M${m.registered_on.slice(0, 4)}-${String(m.number).padStart(4, '0')}`;

export function addMonthsDate(date: string, n: number): string {
  const [y, m, d] = parts(date);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return iso(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export interface MandateTerm {
  /** Fin de la période en cours (veille de la date anniversaire). */
  periodEnd: string;
  /** Reconductions déjà intervenues. */
  renewals: number;
  /** Date limite pour dénoncer avant la fin de la période en cours. */
  noticeDeadline: string;
  /** Plus de reconduction possible après la période en cours. */
  lastPeriod: boolean;
  /** Mandat arrivé à son terme (sans reconduction possible ou non reconductible). */
  expired: boolean;
}

/** Période en cours d'un mandat reconductible tacitement, dans la limite du nombre de reconductions. */
export function mandateTerm(m: Pick<Mandate, 'start_date' | 'duration_months' | 'tacit_renewal' | 'max_renewals' | 'notice_months'>, today: string): MandateTerm {
  const maxPeriods = m.tacit_renewal ? m.max_renewals + 1 : 1;
  let k = 1;
  let end = addDays(addMonthsDate(m.start_date, m.duration_months), -1);
  while (end < today && k < maxPeriods) { k += 1; end = addDays(addMonthsDate(m.start_date, m.duration_months * k), -1); }
  return {
    periodEnd: end, renewals: k - 1, noticeDeadline: addDays(addMonthsDate(addDays(end, 1), -m.notice_months), -1),
    lastPeriod: k >= maxPeriods, expired: end < today,
  };
}

/** Exclusivité de la mise en location : jusqu'à la date de mise en ligne + n jours. */
export function exclusivityEnd(m: Pick<Mandate, 'listing_published_on' | 'exclusivity_days'>): string | null {
  return m.listing_published_on && m.exclusivity_days > 0 ? addDays(m.listing_published_on, m.exclusivity_days) : null;
}

// ------------------------------------------------------------------ honoraires et relevé

export const ht = (ttc: number, vat: number) => round2(ttc / (1 + vat));

/** Honoraires de gestion d'un mois : % des sommes encaissées, minimum mensuel s'il y a eu un encaissement. */
export function gestionFee(m: Pick<Mandate, 'mission_gestion' | 'fee_gestion_pct' | 'fee_gestion_min'>, collected: number): number {
  if (!m.mission_gestion || collected <= 0) return 0;
  return round2(Math.min(collected, Math.max(collected * m.fee_gestion_pct, m.fee_gestion_min)));
}

export interface StatementInput {
  leases: Pick<Lease, 'id' | 'property_id' | 'start_date' | 'end_date' | 'rent_hc' | 'charges_amount'>[];
  charges: Pick<RentCharge, 'lease_id' | 'kind' | 'period_start' | 'due_date' | 'rent_amount' | 'charges_amount' | 'cancelled_at'>[];
  payments: Pick<Payment, 'lease_id' | 'amount' | 'paid_on'>[];
  requests: Pick<ManagementRequest, 'mandate_id' | 'status' | 'final_cost' | 'closed_at' | 'charged_to' | 'title'>[];
  /** Solde débiteur reporté du mois précédent. */
  carryIn?: number;
}

export interface StatementDraft {
  month: string; called: number; collected: number; fees: number; works: number;
  /** Montant à verser (jamais négatif : un solde débiteur est reporté sur le mois suivant). */
  payout: number; lines: StatementLine[];
  /** Solde débiteur reporté sur le mois suivant (positif). */
  carryOut?: number;
}

/**
 * Relevé de gestion d'un mois (AAAA-MM) : appelé et encaissé sur les baux du bien, honoraires de gestion
 * et de GLI sur l'encaissé, honoraires de mise en location le mois d'entrée d'un nouveau locataire,
 * interventions terminées dans le mois à la charge du propriétaire. Le dépôt de garantie, conservé par le
 * mandataire, n'entre pas dans le relevé.
 */
export function statementFor(m: Pick<Mandate, 'id' | 'property_id' | 'start_date' | 'mission_gestion' | 'mission_gli' | 'mission_location' | 'fee_gestion_pct' | 'fee_gestion_min' | 'fee_gli_pct' | 'fee_location_pct'>,
  month: string, d: StatementInput): StatementDraft {
  const leases = d.leases.filter((l) => l.property_id === m.property_id);
  const ids = new Set(leases.map((l) => l.id));
  const called = round2(d.charges.filter((c) => ids.has(c.lease_id) && !c.cancelled_at && chargeMonth(c) === month).reduce((a, c) => a + c.rent_amount + c.charges_amount, 0));
  const collected = round2(d.payments.filter((p) => ids.has(p.lease_id) && p.paid_on.slice(0, 7) === month).reduce((a, p) => a + p.amount, 0));
  const lines: StatementLine[] = [];
  if (collected) lines.push({ kind: 'encaissement', label: LINE_LABELS.encaissement, amount: collected });
  const g = gestionFee(m, collected);
  if (g) lines.push({ kind: 'honoraires_gestion', label: `${LINE_LABELS.honoraires_gestion} (${pctLabel(m.fee_gestion_pct)}, min. ${m.fee_gestion_min.toFixed(2).replace('.', ',')} €)`, amount: -g });
  const gli = m.mission_gli && collected > 0 ? round2(collected * m.fee_gli_pct) : 0;
  if (gli) lines.push({ kind: 'gli', label: `${LINE_LABELS.gli} (${pctLabel(m.fee_gli_pct)})`, amount: -gli });
  let location = 0;
  if (m.mission_location) {
    for (const l of leases) {
      if (l.start_date.slice(0, 7) === month && l.start_date >= m.start_date) {
        const f = round2((l.rent_hc + l.charges_amount) * m.fee_location_pct);
        location += f;
        lines.push({ kind: 'honoraires_location', label: `${LINE_LABELS.honoraires_location} (${pctLabel(m.fee_location_pct)} du loyer charges comprises)`, amount: -f });
      }
    }
  }
  let works = 0;
  for (const r of d.requests) {
    if (r.mandate_id === m.id && r.status === 'terminee' && r.charged_to === 'proprietaire' && r.final_cost && r.closed_at?.slice(0, 7) === month) {
      works += r.final_cost;
      lines.push({ kind: 'travaux', label: r.title, amount: -r.final_cost });
    }
  }
  const fees = round2(g + gli + location);
  works = round2(works);
  const carryIn = round2(Math.max(0, d.carryIn ?? 0));
  if (carryIn) lines.push({ kind: 'report', label: LINE_LABELS.report, amount: -carryIn });
  const balance = round2(collected - fees - works - carryIn);
  return { month, called, collected, fees, works, payout: Math.max(0, balance), lines, ...(balance < 0 ? { carryOut: -balance } : {}) };
}

/**
 * Relevés successifs, du plus ancien au plus récent : un solde débiteur (honoraires de mise en location
 * ou travaux supérieurs à l'encaissé) est reporté sur le mois suivant au lieu d'être réclamé au propriétaire.
 * Les relevés déjà arrêtés font foi pour le report. Renvoie du plus récent au plus ancien.
 */
export function statementSeries(m: Parameters<typeof statementFor>[0], months: string[], d: StatementInput,
  stored: Pick<ManagementStatement, 'month' | 'collected' | 'fees' | 'works' | 'payout' | 'lines'>[] = []): StatementDraft[] {
  const byMonth = new Map(stored.map((s) => [s.month.slice(0, 7), s]));
  const out: StatementDraft[] = [];
  let carry = 0;
  for (const month of [...months].sort()) {
    const draft = statementFor(m, month, { ...d, carryIn: carry });
    out.push(draft);
    const s = byMonth.get(month);
    if (s) {
      // relevé arrêté : son report fait foi (encaissé − honoraires − travaux − report reçu, quand négatif)
      const reported = -(s.lines.find((l) => l.kind === 'report')?.amount ?? 0);
      const bal = round2(s.collected - s.fees - s.works - reported);
      carry = bal < 0 ? -bal : 0;
    } else carry = draft.carryOut ?? 0;
  }
  return out.reverse();
}

const pctLabel = (x: number) => `${(Math.round(x * 10000) / 100).toString().replace('.', ',')} %`;

/** Mois (AAAA-MM) couverts par le mandat jusqu'au mois de `today` inclus, du plus récent au plus ancien ;
 *  `from` : premier mois utile (entrée du premier locataire), s'il est postérieur à la prise d'effet. */
export function mandateMonths(m: Pick<Mandate, 'start_date' | 'terminated_on'>, today: string, limit = 24, from?: string | null): string[] {
  const out: string[] = [];
  const last = (m.terminated_on && m.terminated_on < today ? m.terminated_on : today).slice(0, 7);
  const first = from && from.slice(0, 7) > m.start_date.slice(0, 7) ? from.slice(0, 7) : m.start_date.slice(0, 7);
  let cur = last;
  while (cur >= first && out.length < limit) {
    out.push(cur);
    const [y, mo] = cur.split('-').map(Number) as [number, number];
    cur = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
  }
  return out;
}

/** Date limite du versement : n jours ouvrés (lundi-vendredi) après la fin du mois encaissé. */
export function payoutDeadline(month: string, businessDays: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  let d = iso(y, m, daysInMonth(y, m));
  let left = businessDays;
  while (left > 0) {
    d = addDays(d, 1);
    const [yy, mm, dd] = parts(d);
    const wd = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

// ------------------------------------------------------------------ vacance et indicateurs d'investisseur

/** Jours sans bail en cours entre deux dates incluses (vacance locative). */
export function vacancyDays(leases: Pick<Lease, 'start_date' | 'end_date'>[], from: string, to: string): number {
  if (to < from) return 0;
  let vacant = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!leases.some((l) => l.start_date <= d && (!l.end_date || l.end_date >= d))) vacant += 1;
  }
  return vacant;
}

export interface InvestorKpis {
  /** Loyer charges comprises du bail en cours (mensuel). */
  rentCc: number;
  /** Rendement brut : loyer HC annuel / coût d'acquisition. */
  grossYield: number | null;
  /** Rendement net de charges et d'honoraires (avant impôt et crédit). */
  netYield: number | null;
  /** Cash-flow mensuel après honoraires, charges et mensualité de crédit. */
  monthlyCashflow: number;
  /** Honoraires annuels estimés (gestion + GLI). */
  annualFees: number;
  /** Charges annuelles non récupérables saisies sur le bien. */
  annualCharges: number;
  vacancyDays: number;
  vacancyCost: number;
  occupancy: number;
}

/** Indicateurs d'investisseur sur l'année civile de `today` (jusqu'à aujourd'hui). */
export function investorKpis(p: Pick<Property, 'acquisition_cost' | 'property_tax_annual' | 'copro_charges_annual' | 'pno_annual' | 'other_charges_annual' | 'loan_monthly_payment' | 'loan_insurance_monthly'>,
  m: Pick<Mandate, 'mission_gestion' | 'fee_gestion_pct' | 'fee_gestion_min' | 'mission_gli' | 'fee_gli_pct' | 'start_date'>,
  leases: Pick<Lease, 'start_date' | 'end_date' | 'rent_hc' | 'charges_amount'>[], today: string): InvestorKpis {
  const active = leases.find((l) => leaseState(l, today) === 'actif');
  const rentCc = active ? round2(active.rent_hc + active.charges_amount) : 0;
  const rentHc = active?.rent_hc ?? 0;
  const monthlyFees = round2(gestionFee(m, rentCc) + (m.mission_gli ? rentCc * m.fee_gli_pct : 0));
  const annualFees = round2(monthlyFees * 12);
  const annualCharges = round2((p.property_tax_annual ?? 0) + (p.copro_charges_annual ?? 0) + (p.pno_annual ?? 0) + (p.other_charges_annual ?? 0));
  const cost = p.acquisition_cost ?? 0;
  const loan = (p.loan_monthly_payment ?? 0) + (p.loan_insurance_monthly ?? 0);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const from = m.start_date > yearStart ? m.start_date : yearStart;
  const span = Math.max(0, dayDiff(from, today) + 1);
  const vac = span ? vacancyDays(leases, from, today) : 0;
  return {
    rentCc,
    grossYield: cost > 0 && rentHc ? round4((rentHc * 12) / cost) : null,
    netYield: cost > 0 && rentHc ? round4((rentHc * 12 - annualCharges - annualFees) / cost) : null,
    monthlyCashflow: round2(rentCc - monthlyFees - annualCharges / 12 - loan),
    annualFees, annualCharges, vacancyDays: vac,
    vacancyCost: round2((rentCc * 12 / 365) * vac),
    occupancy: span ? round4((span - vac) / span) : 0,
  };
}
const round4 = (x: number) => Math.round(x * 10000) / 10000;

// ------------------------------------------------------------------ calendrier des échéances

export type DeadlineKind = 'mandat' | 'irl' | 'bail' | 'assurance' | 'charges' | 'depot' | 'dpe' | 'exclusivite' | 'versement';
export interface Deadline { date: string; kind: DeadlineKind; label: string; action: string; overdue: boolean }

/** Échéances à venir (et en retard) d'un mandat : rien ne doit reposer sur la mémoire du gestionnaire. */
export function deadlines(m: Mandate, p: Pick<Property, 'dpe'>, leases: Lease[], statements: Pick<ManagementStatement, 'month' | 'status'>[], today: string, horizonDays = 365): Deadline[] {
  const out: Deadline[] = [];
  const limit = addDays(today, horizonDays);
  const push = (date: string, kind: DeadlineKind, label: string, action: string) => { if (date <= limit) out.push({ date, kind, label, action, overdue: date < today }); };

  if (m.status === 'actif' || m.status === 'suspendu') {
    const t = mandateTerm(m, today);
    if (t.lastPeriod) push(t.periodEnd, 'mandat', `Fin du mandat ${mandateReference(m)} (dernière période)`, 'Proposer un nouveau mandat au propriétaire');
    else push(t.noticeDeadline, 'mandat', `Date limite de dénonciation du mandat ${mandateReference(m)}`, `Sans dénonciation, reconduction jusqu’au ${frDate(addDays(addMonthsDate(addDays(t.periodEnd, 1), m.duration_months), -1))}`);
  }
  const ex = exclusivityEnd(m);
  if (ex && ex >= today) push(ex, 'exclusivite', 'Fin de l’exclusivité de mise en location', 'Le propriétaire peut ensuite louer par lui-même');

  for (const l of leases.filter((x) => x.property_id === m.property_id)) {
    const state = leaseState(l, today);
    if (state === 'termine') {
      // dépôt de garantie : 1 mois si l'état des lieux est conforme, 2 mois sinon
      if (l.end_date && l.deposit_amount > 0 && addMonthsDate(l.end_date, 2) >= today) {
        push(addMonthsDate(l.end_date, 1), 'depot', 'Restitution du dépôt de garantie (état des lieux conforme)', 'Comparer les états des lieux et chiffrer les retenues');
      }
      continue;
    }
    if (state !== 'actif') continue;
    if (l.irl_enabled && p.dpe !== 'F' && p.dpe !== 'G') {
      let a = addMonthsDate(l.start_date, 12);
      while (a <= (l.last_revision_on ?? l.start_date) || a < addDays(today, -30)) a = addMonthsDate(a, 12);
      push(a, 'irl', 'Révision annuelle du loyer (IRL)', 'Calculer le nouveau loyer et informer le locataire');
    }
    // assurance habitation du locataire : attestation chaque année à la date anniversaire
    let ins = addMonthsDate(l.start_date, 12);
    while (ins < today) ins = addMonthsDate(ins, 12);
    push(ins, 'assurance', 'Attestation d’assurance habitation du locataire', 'Demander l’attestation, mise en demeure si absente');
    if (l.charges_mode === 'provision') {
      const y = Number(today.slice(0, 4));
      const reg = `${today.slice(5) <= '06-30' ? y : y + 1}-06-30`;
      push(reg, 'charges', 'Régularisation annuelle des charges', 'Importer le décompte du syndic et calculer le solde');
    }
    // échéance du bail : vide 3 ans (congé 6 mois avant), meublé 1 an (congé 3 mois avant)
    const kind = l.contract?.kind ?? (l.furnished ? 'meuble' : 'vide');
    if (l.end_date) push(l.end_date, 'bail', 'Fin du bail', 'Préparer l’état des lieux de sortie et la relocation');
    else if (kind === 'vide' || kind === 'meuble') {
      const years = kind === 'meuble' ? 1 : 3;
      const notice = kind === 'meuble' ? 3 : 6;
      let end = addDays(addMonthsDate(l.start_date, 12 * years), -1);
      while (addMonthsDate(end, -notice) < today) end = addDays(addMonthsDate(addDays(end, 1), 12 * years), -1);
      push(addMonthsDate(end, -notice), 'bail', `Date limite du congé bailleur (échéance du bail le ${frDate(end)})`, 'Conseiller le propriétaire : reconduction, vente ou reprise');
    }
  }

  // loi Climat et résilience : logements interdits à la location (G en 2025, F en 2028, E en 2034)
  const ban: Record<string, string> = { G: '2025-01-01', F: '2028-01-01', E: '2034-01-01' };
  if (p.dpe && ban[p.dpe]) push(ban[p.dpe]!, 'dpe', `DPE ${p.dpe} : logement qualifié d’indécent pour une nouvelle location ou un renouvellement`, 'Chiffrer les travaux de rénovation énergétique');

  // relevés : mois écoulés non encore versés
  // à partir de l'entrée du premier locataire (avant : rien à reverser)
  const paid = new Set(statements.filter((s) => s.status === 'verse').map((s) => s.month.slice(0, 7)));
  const firstLease = leases.filter((x) => x.property_id === m.property_id).map((x) => x.start_date).sort()[0];
  for (const month of mandateMonths(m, today, 6)) {
    if (month >= today.slice(0, 7) || paid.has(month) || !firstLease || month < firstLease.slice(0, 7)) continue;
    push(payoutDeadline(month, m.payout_days), 'versement', `Versement au propriétaire du relevé de ${monthName(month)}`, 'Arrêter le relevé et faire le virement');
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// ------------------------------------------------------------------ candidatures

export interface ApplicationScore {
  /** Taux d'effort : loyer charges comprises / revenus mensuels du foyer. */
  effort: number | null;
  level: 'solide' | 'correct' | 'fragile';
  /** Critères appliqués, lisibles par le propriétaire. */
  reasons: string[];
  /** Éligible à la prévalidation (dossier complet et solvable). */
  eligible: boolean;
}

/** Grille de sélection affichée au propriétaire : revenus ≥ 3 fois le loyer, ou garantie solide. */
export function scoreApplication(a: Pick<MandateApplication, 'monthly_income' | 'guarantee' | 'guarantor_income' | 'documents_complete'>, rentCc: number): ApplicationScore {
  const reasons: string[] = [];
  const effort = a.monthly_income > 0 && rentCc > 0 ? round4(rentCc / a.monthly_income) : null;
  const incomeOk = effort !== null && effort <= 1 / 3;
  if (effort === null) reasons.push('Revenus non renseignés');
  else reasons.push(`Taux d’effort ${pctLabel(effort)} (${incomeOk ? '≤' : '>'} 33 %)`);
  const guarantorOk = a.guarantee === 'garant' && a.guarantor_income >= rentCc * 3;
  const strongGuarantee = a.guarantee === 'visale' || a.guarantee === 'gli' || guarantorOk;
  if (a.guarantee === 'garant') reasons.push(guarantorOk ? 'Garant aux revenus ≥ 3 fois le loyer' : 'Garant aux revenus insuffisants');
  else if (a.guarantee !== 'aucune') reasons.push(`Garantie : ${GUARANTEE_LABELS[a.guarantee]}`);
  else reasons.push('Sans garantie');
  if (!a.documents_complete) reasons.push('Justificatifs incomplets');
  const level: ApplicationScore['level'] = incomeOk && strongGuarantee ? 'solide' : incomeOk || strongGuarantee ? 'correct' : 'fragile';
  return { effort, level, reasons, eligible: a.documents_complete && level !== 'fragile' };
}

export interface Funnel { views: number | null; received: number; incomplete: number; refused: number; prevalidated: number; retained: number }
export function listingFunnel(m: Pick<Mandate, 'listing_views'>, apps: Pick<MandateApplication, 'status'>[]): Funnel {
  const n = (s: ApplicationStatus) => apps.filter((a) => a.status === s).length;
  return { views: m.listing_views, received: apps.length, incomplete: n('incomplete'), refused: n('refusee'), prevalidated: n('prevalidee'), retained: n('retenue') };
}

// ------------------------------------------------------------------ demandes et devis

/** Devis retenu : celui coché, sinon le moins cher. */
export function chosenQuote(quotes: Quote[]): Quote | null {
  const valid = quotes.filter((q) => q.amount >= 0 && q.supplier.trim());
  return valid.find((q) => q.chosen) ?? [...valid].sort((a, b) => a.amount - b.amount)[0] ?? null;
}

/** Circuit de validation : sous le seuil du mandat, commande automatique ; au-dessus, accord du propriétaire. */
export function requestApproval(r: Pick<ManagementRequest, 'quotes' | 'urgency' | 'charged_to'>, m: Pick<Mandate, 'works_auto_threshold'>): { amount: number | null; route: 'auto' | 'proprietaire' | 'locataire' | 'sans_devis'; note: string } {
  if (r.charged_to === 'locataire') return { amount: chosenQuote(r.quotes)?.amount ?? null, route: 'locataire', note: 'Réparation locative (décret du 26 août 1987) : à la charge du locataire.' };
  const q = chosenQuote(r.quotes);
  if (!q) return { amount: null, route: 'sans_devis', note: r.urgency === 'urgente' ? 'Urgence : intervention possible avant devis, propriétaire informé sans délai.' : 'Demander un ou plusieurs devis.' };
  if (q.amount <= m.works_auto_threshold) return { amount: q.amount, route: 'auto', note: `Devis de ${q.amount.toFixed(2).replace('.', ',')} € ≤ seuil du mandat (${m.works_auto_threshold.toFixed(0)} €) : commande sans attendre l’accord.` };
  return { amount: q.amount, route: 'proprietaire', note: `Devis de ${q.amount.toFixed(2).replace('.', ',')} € > seuil du mandat (${m.works_auto_threshold.toFixed(0)} €) : accord écrit du propriétaire requis.` };
}
