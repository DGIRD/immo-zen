/**
 * Scénarios d'offre d'un bien en prospection (4 au plus).
 * La simulation du bien reste unique et complète : un scénario n'en change que quatre leviers
 * (prix proposé FAI, travaux, apport, durée du crédit, avec le taux de cette durée). Loyer, charges et frais
 * viennent toujours de la simulation. Fonctions pures, testées dans tests/offerScenarios.test.ts.
 */
import { offerFai, round2, simulate, type SimulationInputs, type SimulationResult } from './simulator.ts';

export const MAX_OFFER_SCENARIOS = 4;
/** Écart proposé entre un nouveau scénario et le précédent. */
export const NEXT_SCENARIO_STEP = 0.05;

export interface OfferScenario {
  id: string;
  name: string;
  /** Prix proposé, frais d'agence inclus (comparable au prix affiché). */
  price: number;
  works: number;
  downPayment: number;
  loanYears: number;
  /** Taux nominal annuel (%) retenu pour cette durée. */
  interestRate: number;
}

const num = (x: unknown, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

/** Relit la colonne enregistrée (tolère une valeur absente ou mal formée). */
export function readOfferScenarios(raw: unknown): OfferScenario[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')
    .slice(0, MAX_OFFER_SCENARIOS)
    .map((x) => ({
      id: x.id as string,
      name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 60) : 'Scénario',
      price: num(x.price), works: num(x.works), downPayment: num(x.downPayment),
      loanYears: num(x.loanYears, 20), interestRate: num(x.interestRate),
    }));
}

/** Entrées de la simulation avec les leviers du scénario. Les frais d'agence restent ceux de la simulation. */
export function applyOfferScenario(base: SimulationInputs, s: Pick<OfferScenario, 'price' | 'works' | 'downPayment' | 'loanYears' | 'interestRate'>): SimulationInputs {
  const price = base.priceMode === 'honoraires_inclus' ? s.price : Math.max(0, s.price - base.agencyFees);
  return { ...base, price: round2(price), works: s.works, downPayment: s.downPayment, loanYears: s.loanYears, interestRate: s.interestRate };
}

export function offerScenarioResult(base: SimulationInputs, s: OfferScenario): SimulationResult | null {
  const out = simulate(applyOfferScenario(base, s));
  return out.ok ? out.result : null;
}

/** Négociation par rapport au prix affiché FAI (négatif = sous le prix affiché). */
export function negotiationPct(askingFai: number, price: number): number | null {
  return askingFai > 0 ? round2(((price - askingFai) / askingFai) * 100) : null;
}

/**
 * Valeurs d'un nouveau scénario : la simulation pour le premier, puis 5 % moins cher que le dernier
 * (arrondi au millier inférieur), mêmes travaux, apport et durée.
 */
export function nextOfferScenario(base: SimulationInputs, list: OfferScenario[], id: string): OfferScenario {
  const last = list[list.length - 1];
  const n = list.length + 1;
  if (!last) {
    return { id, name: `Offre ${n}`, price: Math.round(offerFai(base)), works: base.works, downPayment: base.downPayment, loanYears: base.loanYears, interestRate: base.interestRate };
  }
  const price = Math.max(0, Math.floor((last.price * (1 - NEXT_SCENARIO_STEP)) / 1000) * 1000);
  return { id, name: `Offre ${n}`, price, works: last.works, downPayment: last.downPayment, loanYears: last.loanYears, interestRate: last.interestRate };
}

/** Index du scénario au meilleur cash-flow (signalé seulement s'il y en a au moins deux à comparer). */
export function bestCashflowIndex(results: (SimulationResult | null)[]): number | null {
  let best: number | null = null;
  results.forEach((r, i) => {
    if (!r || r.monthlyRent <= 0) return;
    if (best === null || r.cashflowMonthlyYear1 > results[best]!.cashflowMonthlyYear1) best = i;
  });
  return best !== null && results.filter((r) => r && r.monthlyRent > 0).length > 1 ? best : null;
}

/** Le scénario est celui de la simulation du bien (« retenu ») : mêmes valeurs pour les quatre leviers. */
export function isRetained(base: SimulationInputs, s: OfferScenario): boolean {
  const a = applyOfferScenario(base, s);
  const same = (x: number, y: number) => Math.abs(x - y) < 0.005;
  return same(a.price, base.price) && same(a.works, base.works) && same(a.interestRate, base.interestRate)
    && (!base.useLoan || (same(a.downPayment, base.downPayment) && same(a.loanYears, base.loanYears)));
}

/** Résumé pour la liste Prospection : « 3 scénarios, 225 000 à 250 000 € ». */
export function offerScenariosSummary(list: OfferScenario[], money: (n: number) => string): string {
  if (!list.length) return '';
  const prices = list.map((s) => s.price);
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const count = list.length === 1 ? '1 scénario' : `${list.length} scénarios`;
  if (lo === hi) return `${count}, ${money(lo)}`;
  return `${count}, ${money(lo).replace(/\s*€$/, '')} à ${money(hi)}`;
}
