/**
 * Leviers de la simulation : prix, loyer et apport que l'on fait varier d'un geste (curseurs, tableau prix × loyer, objectif).
 * Tout passe par simulate() : mêmes formules et mêmes arrondis que la simulation enregistrée.
 * Les prix sont toujours exprimés frais d'agence inclus. Fonctions pures, testées dans tests/simLevers.test.ts.
 */
import { effectiveRent, offerFai, round2, simulate, type SimulationInputs, type SimulationResult } from './simulator.ts';

export type LeverKey = 'price' | 'rent' | 'down';
export interface Levers { price: number; rent: number; down: number }
/** Fourchette de loyer de marché, hors charges. */
export interface MarketRange { low: number; mid: number; high: number }

export const PRICE_STEP = 1000;
export const RENT_STEP = 10;
export const LEVER_STEP: Record<LeverKey, number> = { price: PRICE_STEP, rent: RENT_STEP, down: 1000 };

const near = (x: number, step: number) => Math.round(x / step) * step;

export function readLevers(i: SimulationInputs): Levers {
  return { price: i.price > 0 ? offerFai(i) : 0, rent: effectiveRent(i), down: i.downPayment };
}

/** Applique un ou plusieurs leviers. Un loyer choisi remplace le loyer calculé au m². */
export function applyLevers(i: SimulationInputs, l: Partial<Levers>): SimulationInputs {
  const next = { ...i };
  if (l.price !== undefined) next.price = i.priceMode === 'honoraires_inclus' ? l.price : round2(Math.max(0, l.price - i.agencyFees));
  if (l.rent !== undefined) { next.rentMode = 'manuel'; next.monthlyRent = l.rent; }
  if (l.down !== undefined) next.downPayment = l.down;
  return next;
}

export function tryLevers(i: SimulationInputs, l: Partial<Levers>): SimulationResult | null {
  const o = simulate(applyLevers(i, l));
  return o.ok ? o.result : null;
}

/** Prix de référence : le prix demandé, sinon le prix proposé. */
export function referencePrice(i: SimulationInputs): number {
  return i.askingPrice > 0 ? i.askingPrice : readLevers(i).price;
}

/** Bornes du curseur. Elles ne dépendent pas de la valeur en cours de réglage, sauf si une valeur saisie en sort. */
export function leverRange(key: LeverKey, reference: number, value: number, market: MarketRange | null): { min: number; max: number } {
  let min = 0, max: number;
  if (key === 'price') { min = near(reference * 0.6, PRICE_STEP); max = Math.ceil((reference * 1.05) / PRICE_STEP) * PRICE_STEP; }
  else if (key === 'down') max = Math.max(10000, near(reference * 0.5, 1000));
  else if (market) { min = Math.floor((market.low * 0.8) / 50) * 50; max = Math.ceil((market.high * 1.2) / 50) * 50; }
  else max = Math.max(1500, near(reference * 0.012, 100));
  return { min: Math.min(min, value), max: Math.max(max, value) };
}

/** Prix maximum (millier inférieur) pour garder au moins `goal` euros par mois avec ce loyer ; null si aucun prix ne suffit. */
export function maxPriceFor(i: SimulationInputs, rent: number, goal: number): number | null {
  const ok = (price: number) => (tryLevers(i, { price, rent })?.cashflowMonthlyYear1 ?? -Infinity) >= goal;
  let lo = i.agencyFees;
  if (rent <= 0 || !ok(lo)) return null;
  let hi = Math.max(2 * PRICE_STEP, lo * 2, referencePrice(i));
  while (ok(hi)) { lo = hi; hi *= 2; if (hi > 5e7) return null; }
  while (hi - lo > 50) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
  // la recherche s'arrête à 50 € près : le millier atteint par excès est vérifié
  const up = Math.floor(hi / PRICE_STEP) * PRICE_STEP;
  const price = ok(up) ? up : Math.floor(lo / PRICE_STEP) * PRICE_STEP;
  return price > 0 ? price : null;
}

/** Loyer minimum (dizaine supérieure) pour garder au moins `goal` euros par mois à ce prix. */
export function minRentFor(i: SimulationInputs, price: number, goal: number): number | null {
  const r = tryLevers(i, { price, rent: 0 });
  return r ? Math.max(0, Math.ceil(round2(goal - r.cashflowMonthlyYear1) / RENT_STEP) * RENT_STEP) : null;
}

export interface LeverGrid { prices: number[]; rents: number[]; cells: (number | null)[][] }

/** Cash-flow mensuel par prix (colonnes, du plus cher au moins cher) et par loyer (lignes). Le prix et le loyer actuels y figurent toujours. */
export function leverGrid(i: SimulationInputs, market: MarketRange | null): LeverGrid | null {
  const { price, rent } = readLevers(i);
  const ref = referencePrice(i);
  if (!price || !rent || !ref) return null;
  const withCurrent = (list: number[], v: number) => {
    const k = list.reduce((best, x, n) => (Math.abs(x - v) < Math.abs(list[best]! - v) ? n : best), 0);
    return [...new Set(list.map((x, n) => (n === k ? v : x)))].sort((a, b) => b - a);
  };
  const prices = withCurrent([1, 0.95, 0.9, 0.85, 0.8].map((x) => (x === 1 ? ref : near(ref * x, PRICE_STEP))), price);
  const lo = market?.low ?? rent * 0.8, hi = market?.high ?? rent * 1.2;
  const rents = withCurrent([0, 1, 2, 3, 4].map((n) => near(lo + ((hi - lo) * n) / 4, RENT_STEP)), rent);
  return { prices, rents, cells: rents.map((y) => prices.map((x) => tryLevers(i, { price: x, rent: y })?.cashflowMonthlyYear1 ?? null)) };
}
