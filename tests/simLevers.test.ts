import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLevers, leverGrid, leverRange, maxPriceFor, minRentFor, readLevers, tryLevers } from '../src/domain/simLevers.ts';
import { normalizeInputs, simulate } from '../src/domain/simulator.ts';

const base = normalizeInputs({
  priceMode: 'honoraires_inclus', askingPrice: 239000, price: 200000, agencyFees: 0, rentMode: 'manuel', monthlyRent: 2250,
  propertyTaxAnnual: 1200, coproChargesAnnual: 5400, coproRecoverableAnnual: 4320,
});
const market = { low: 1275, mid: 1747, high: 2365 };
const cf = (price: number, rent: number, i = base) => tryLevers(i, { price, rent })!.cashflowMonthlyYear1;

test('leviers : lecture et application, prix frais d’agence inclus', () => {
  assert.deepEqual(readLevers(base), { price: 200000, rent: 2250, down: 0 });
  const hors = { ...base, priceMode: 'hors_honoraires' as const, price: 190000, agencyFees: 10000 };
  assert.equal(readLevers(hors).price, 200000);
  const next = applyLevers(hors, { price: 180000, down: 5000 });
  assert.equal(next.price, 170000);
  assert.equal(next.downPayment, 5000);
  assert.equal(next.monthlyRent, 2250);
});

test('leviers : un loyer choisi remplace le loyer au m²', () => {
  const m2 = { ...base, surface: 50, rentMode: 'bas' as const, rentM2Low: 20 };
  assert.equal(readLevers(m2).rent, 1000);
  const next = applyLevers(m2, { rent: 1100 });
  assert.equal(next.rentMode, 'manuel');
  assert.equal(readLevers(next).rent, 1100);
});

test('prix maximum : objectif tenu, et plus tenu au millier suivant', () => {
  const cases = [base, { ...base, downPayment: 30000, works: 12000 }, { ...base, priceMode: 'hors_honoraires' as const, agencyFees: 10000 },
    { ...base, deferralType: 'partiel' as const, deferralMonths: 12 }];
  for (const i of cases) for (const rent of [1275, 2250]) for (const goal of [0, 200]) {
    const p = maxPriceFor(i, rent, goal)!;
    assert.ok(cf(p, rent, i) >= goal, `${p} tient ${goal}`);
    assert.ok(cf(p + 1000, rent, i) < goal, `${p + 1000} ne tient plus ${goal}`);
  }
  assert.equal(maxPriceFor(base, 1747, 0), 238000);
  assert.equal(maxPriceFor(base, 100, 0), null, 'charges supérieures au loyer');
  assert.equal(maxPriceFor({ ...base, useLoan: false }, 2250, 0), null, 'sans crédit, le prix ne joue pas sur le cash-flow');
});

test('loyer minimum : objectif tenu, et plus tenu dix euros plus bas', () => {
  for (const goal of [0, 300]) {
    const r = minRentFor(base, 239000, goal)!;
    assert.ok(cf(239000, r) >= goal && cf(239000, r - 10) < goal);
  }
});

test('tableau : valeurs actuelles présentes et cases égales à la simulation', () => {
  const g = leverGrid(base, market)!;
  assert.ok(g.prices.includes(200000) && g.prices.includes(239000) && g.rents.includes(2250));
  const o = simulate(base);
  assert.ok(o.ok);
  assert.equal(g.cells[g.rents.indexOf(2250)]![g.prices.indexOf(200000)], o.result.cashflowMonthlyYear1);
  assert.equal(leverGrid({ ...base, monthlyRent: 0 }, market), null);
  assert.ok(leverGrid(base, null)!.rents.length >= 4, 'sans fourchette de marché : autour du loyer actuel');
});

test('bornes des curseurs : stables, élargies à une valeur saisie au-delà', () => {
  assert.deepEqual(leverRange('price', 239000, 200000, null), { min: 143000, max: 251000 });
  assert.equal(leverRange('price', 239000, 300000, null).max, 300000);
  assert.deepEqual(leverRange('rent', 239000, 2250, market), { min: 1000, max: 2850 });
  assert.equal(leverRange('down', 239000, 0, null).max, 120000);
});
