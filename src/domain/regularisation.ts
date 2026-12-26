/**
 * Dépenses oubliées d'une année déjà déclarée.
 *
 * Une charge omise ne se déduit pas l'année suivante tant que le délai de réclamation court : l'erreur se corrige par une
 * déclaration rectificative ou une réclamation pour l'année concernée (BOI-BIC-BASE-40-10, § 100 ; délai : 31 décembre de
 * la 2e année suivant la mise en recouvrement, art. R*196-1 du LPF). La dépense marquée « oubliée » reste donc hors des
 * calculs jusqu'au dépôt de la rectification ; elle entre alors dans son année et le stock d'amortissements suit.
 */
import type { Expense, LateExpense, Property, TaxInputs, TaxPropertyInputs } from '../data/types.ts';
import { fiscalSummary, type FiscalData, type FiscalSummary } from './fiscal.ts';
import { round2 } from './simulator.ts';

const PARAMS = 'params', FOYER = 'foyer';
const FILED_KEYS = ['filed_receipts', 'filed_charges', 'filed_interest', 'filed_depreciation', 'filed_result', 'filed_deferred_end'] as const;

type Dated = Pick<Expense, 'expense_date' | 'paid_on' | 'payment_status'>;
/** Année fiscale d'une dépense : celle du paiement (principe de caisse). Null tant qu'elle n'est pas payée. */
export const expenseYear = (e: Dated): number | null => (e.payment_status === 'paye' ? Number((e.paid_on ?? e.expense_date).slice(0, 4)) : null);

export const lateExpenses = (t: TaxInputs | undefined): Record<string, LateExpense> => t?.[PARAMS]?.[FOYER]?.late_expenses ?? {};

/** Année déclarée : liasse reprise, montants déposés saisis, ou campagne de déclaration terminée (15 juin de l'année suivante). */
export function isDeclaredYear(year: number, t: TaxInputs | undefined, today: string): boolean {
  const filed = t?.[String(year)]?.[FOYER];
  return FILED_KEYS.some((k) => filed?.[k] != null) || t?.[String(year + 1)]?.[FOYER]?.liasse_imported_from === year || today > `${year + 1}-06-15`;
}

/** Année déclarée à préciser pour cette dépense (« oubliée » ou « déjà déclarée »), ou null si la question ne se pose pas. */
export function lateQuestion(e: Dated & Pick<Expense, 'category'>, p: Pick<Property, 'tax_regime'> | undefined, t: TaxInputs | undefined, today: string): number | null {
  // au micro, l'abattement remplace les charges ; à l'IS, la comptabilité est celle de la société
  if (p?.tax_regime !== 'reel_bic' && p?.tax_regime !== 'reel_foncier') return null;
  if (e.category === 'credit' || e.category === 'loyer') return null;
  const y = expenseYear(e);
  return y && isDeclaredYear(y, t, today) ? y : null;
}

export type LateStatus = 'a_regulariser' | 'deposee';
export function lateStatus(e: Dated & Pick<Expense, 'id'>, t: TaxInputs | undefined): LateStatus | null {
  const l = lateExpenses(t)[e.id];
  // date de paiement déplacée sur une autre année : le marquage ne s'applique plus
  if (!l || l.year !== expenseYear(e)) return null;
  return l.filed_on ? 'deposee' : 'a_regulariser';
}

/** Dépenses à prendre dans les calculs fiscaux : toutes, sauf celles oubliées dont la rectification n'est pas déposée. */
export const declaredExpenses = (list: Expense[], t: TaxInputs | undefined): Expense[] => list.filter((e) => lateStatus(e, t) !== 'a_regulariser');

function withLate(t: TaxInputs, change: (l: Record<string, LateExpense>) => void): TaxInputs {
  const out = structuredClone(t);
  const late = { ...lateExpenses(out) };
  change(late);
  out[PARAMS] = { ...(out[PARAMS] ?? {}), [FOYER]: { ...(out[PARAMS]?.[FOYER] ?? {}), late_expenses: late } };
  return out;
}
/** Marque des dépenses comme oubliées de la déclaration de leur année. */
export const markLate = (t: TaxInputs, items: { id: string; year: number }[], today: string): TaxInputs =>
  withLate(t, (l) => { for (const i of items) l[i.id] = { year: i.year, added: today }; });
/** Retire le marquage : la dépense figurait déjà dans la déclaration. */
export const unmarkLate = (t: TaxInputs, ids: string[]): TaxInputs => withLate(t, (l) => { for (const id of ids) delete l[id]; });

const getter = (t: TaxInputs) => (pid: string, y: number): TaxPropertyInputs => ({ ...(t[PARAMS]?.[pid] ?? {}), ...(t[String(y)]?.[pid] ?? {}) });
const summary = (year: number, d: FiscalData, t: TaxInputs) => fiscalSummary(year, { ...d, expenses: declaredExpenses(d.expenses, t) }, getter(t));

const sum = (xs: number[]) => round2(xs.reduce((a, b) => a + b, 0));
/** Totaux de la liasse LMNP, dans les mêmes postes que les montants déposés (filed_*). */
function lmnpTotals(f: FiscalSummary) {
  const l = f.reelBic?.perProperty ?? [];
  const charges = sum(l.map((r) => r.chargesTotal)), interest = sum(l.map((r) => r.interest)), depreciation = sum(l.map((r) => r.depreciationYear));
  return { charges, interest, depreciation, result: round2(sum(l.map((r) => r.resultBeforeDepreciation)) - depreciation),
    deferredEnd: sum(l.map((r) => r.deferredAfter)), deficit: f.reelBic?.box5NY ?? 0 };
}

/**
 * Enregistre le dépôt de la rectification de `year` (`filedOn`), ou l'annule (null). Les montants déposés de l'année et les
 * stocks d'ouverture repris d'une liasse, figés, sont corrigés du seul écart dû à ces dépenses, année après année.
 */
export function setRectified(t: TaxInputs, d: FiscalData, year: number, ids: string[], filedOn: string | null, lastYear: number): TaxInputs {
  const out = withLate(t, (l) => { for (const id of ids) if (l[id]?.year === year) l[id] = { ...l[id]!, filed_on: filedOn }; });
  const filed = out[String(year)]?.[FOYER];
  if (filed && FILED_KEYS.some((k) => filed[k] != null)) {
    const a = lmnpTotals(summary(year, d, t)), b = lmnpTotals(summary(year, d, out));
    const move = (k: 'filed_charges' | 'filed_interest' | 'filed_depreciation' | 'filed_result' | 'filed_deferred_end' | 'filed_deficit_end', delta: number) => {
      if (filed[k] != null) filed[k] = round2(filed[k]! + delta);
    };
    move('filed_charges', b.charges - a.charges);
    move('filed_interest', b.interest - a.interest);
    move('filed_depreciation', b.depreciation - a.depreciation);
    move('filed_result', b.result - a.result);
    move('filed_deferred_end', b.deferredEnd - a.deferredEnd);
    move('filed_deficit_end', b.deficit - a.deficit);
  }
  for (let y = year + 1; y <= lastYear; y++) {
    const scope = out[String(y)];
    const fixed = Object.keys(scope ?? {}).filter((pid) => scope![pid]!.deferred_opening != null);
    if (!fixed.length) continue;
    const end = (s: FiscalSummary, pid: string) => s.reelBic?.perProperty.find((r) => r.propertyId === pid)?.deferredAfter ?? 0;
    const a = summary(y - 1, d, t), b = summary(y - 1, d, out);
    for (const pid of fixed) scope![pid]!.deferred_opening = Math.max(0, round2(scope![pid]!.deferred_opening! + end(b, pid) - end(a, pid)));
  }
  return out;
}

export interface EffectLine { label: string; before: number; after: number }
export interface LateYear {
  year: number;
  pending: Expense[];
  filed: Expense[];
  /** Date de dépôt la plus récente. */
  filedOn: string | null;
  /** Dernier jour pour réclamer (impôt mis en recouvrement l'année suivant les revenus). */
  deadline: string;
  expired: boolean;
  lines: EffectLine[];
  /** Conséquence fiscale de l'oubli. */
  outcome: 'impot' | 'deficit' | 'stock' | 'aucun';
  /** Dépenses amortissables : rattrapage encadré, à faire valider. */
  depreciable: boolean;
  /** Déclaration recalculée avec les dépenses oubliées de l'année. */
  corrected: FiscalSummary;
}

export const claimDeadline = (year: number) => `${year + 3}-12-31`;

/** Années à régulariser (ou régularisées), de la plus ancienne à la plus récente, avec l'effet des dépenses oubliées. */
export function lateYears(t: TaxInputs, d: FiscalData, today: string, isDepreciable: (e: Expense) => boolean): LateYear[] {
  const byYear = new Map<number, { pending: Expense[]; filed: Expense[] }>();
  for (const e of d.expenses) {
    const s = lateStatus(e, t);
    if (!s) continue;
    const y = expenseYear(e)!;
    const g = byYear.get(y) ?? { pending: [], filed: [] };
    g[s === 'deposee' ? 'filed' : 'pending'].push(e);
    byYear.set(y, g);
  }
  const late = lateExpenses(t);
  return [...byYear.entries()].sort(([a], [b]) => a - b).map(([year, g]) => {
    const before = summary(year, d, t);
    const corrected = g.pending.length ? summary(year, d, unmarkLate(t, g.pending.map((e) => e.id))) : before;
    const { lines, outcome } = effect(before, corrected);
    const deadline = claimDeadline(year);
    return { year, ...g, filedOn: g.filed.map((e) => late[e.id]!.filed_on!).sort().at(-1) ?? null, deadline, expired: today > deadline,
      lines, outcome, depreciable: g.pending.some(isDepreciable), corrected };
  });
}

function effect(a: FiscalSummary, b: FiscalSummary): { lines: EffectLine[]; outcome: LateYear['outcome'] } {
  const lines: EffectLine[] = [];
  let tax = 0, deficit = 0, stock = 0;
  if (a.reelBic || b.reelBic) {
    const x = lmnpTotals(a), y = lmnpTotals(b);
    const fa = (a.reelBic?.box5NA ?? 0) - (a.reelBic?.box5NY ?? 0), fb = (b.reelBic?.box5NA ?? 0) - (b.reelBic?.box5NY ?? 0);
    lines.push(
      { label: 'LMNP : charges et intérêts', before: round2(x.charges + x.interest), after: round2(y.charges + y.interest) },
      { label: 'LMNP : amortissements de l’année', before: x.depreciation, after: y.depreciation },
      { label: 'LMNP : résultat fiscal (5NA, ou 5NY si négatif)', before: fa, after: fb },
      { label: 'LMNP : stock d’amortissements reportables au 31/12', before: x.deferredEnd, after: y.deferredEnd },
    );
    tax += Math.max(0, fa) - Math.max(0, fb); deficit += y.deficit - x.deficit; stock += y.deferredEnd - x.deferredEnd;
  }
  if (a.reelFoncier || b.reelFoncier) {
    const x = a.reelFoncier?.boxes, y = b.reelFoncier?.boxes;
    const line = (label: string, k: 'box4BA' | 'box4BB' | 'box4BC') => lines.push({ label, before: x?.[k] ?? 0, after: y?.[k] ?? 0 });
    line('Location nue : revenu foncier imposable (4BA)', 'box4BA');
    line('Location nue : déficit sur revenus fonciers (4BB)', 'box4BB');
    line('Location nue : déficit sur revenu global (4BC)', 'box4BC');
    // le déficit imputable sur le revenu global réduit l'impôt de l'année
    tax += (x?.box4BA ?? 0) - (y?.box4BA ?? 0) + (y?.box4BC ?? 0) - (x?.box4BC ?? 0); deficit += (y?.box4BB ?? 0) - (x?.box4BB ?? 0);
  }
  for (const s of b.sciIr) {
    const old = a.sciIr.find((x) => x.entity.id === s.entity.id)?.r263 ?? 0;
    lines.push({ label: `${s.entity.name} : résultat foncier (2072)`, before: old, after: s.r263 });
    tax += old - s.r263;
  }
  const outcome = tax > 0.5 ? 'impot' : deficit > 0.5 ? 'deficit' : stock > 0.5 ? 'stock' : 'aucun';
  return { lines: lines.filter((l) => l.before || l.after), outcome };
}
