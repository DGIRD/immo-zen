import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, simulate, type SimulationInputs } from '../src/domain/simulator.ts';
import {
  applyOfferScenario, bestCashflowIndex, isRetained, MAX_OFFER_SCENARIOS, negotiationPct, nextOfferScenario, offerScenarioResult,
  offerScenariosSummary, readOfferScenarios, type OfferScenario,
} from '../src/domain/offerScenarios.ts';
import { money } from '../src/domain/format.ts';

const base: SimulationInputs = {
  ...DEFAULT_INPUTS, priceMode: 'hors_honoraires', askingPrice: 250000, surface: 62, price: 240000, agencyFees: 10000,
  works: 15000, downPayment: 25000, useLoan: true, interestRate: 3.4, loanYears: 25, rentMode: 'manuel', monthlyRent: 1150,
};

test('scénarios d’offre : le prix FAI devient le prix hors honoraires de la simulation', () => {
  const s: OfferScenario = { id: 'a', name: 'Cible', price: 235000, works: 10000, downPayment: 40000, loanYears: 20, interestRate: 3.2 };
  const i = applyOfferScenario(base, s);
  assert.equal(i.price, 225000);
  assert.equal(i.agencyFees, 10000);
  assert.deepEqual([i.works, i.downPayment, i.loanYears, i.interestRate], [10000, 40000, 20, 3.2]);
  assert.equal(i.monthlyRent, 1150, 'le loyer vient de la simulation');
  const inclus = applyOfferScenario({ ...base, priceMode: 'honoraires_inclus', price: 250000 }, s);
  assert.equal(inclus.price, 235000);
});

test('scénarios d’offre : un prix plus bas améliore le cash-flow', () => {
  const mk = (id: string, price: number): OfferScenario => ({ id, name: id, price, works: 15000, downPayment: 25000, loanYears: 25, interestRate: 3.4 });
  const list = [mk('a', 250000), mk('b', 235000), mk('c', 225000)];
  const results = list.map((s) => offerScenarioResult(base, s));
  assert.ok(results.every(Boolean));
  assert.ok(results[2]!.cashflowMonthlyYear1 > results[0]!.cashflowMonthlyYear1);
  assert.equal(bestCashflowIndex(results), 2);
  assert.equal(bestCashflowIndex([results[0]!]), null, 'rien à signaler avec un seul scénario');
});

test('scénarios d’offre : préremplissage du suivant', () => {
  const first = nextOfferScenario(base, [], 'x');
  assert.equal(first.price, 250000, 'le premier reprend la simulation (FAI)');
  assert.equal(first.name, 'Offre 1');
  const second = nextOfferScenario(base, [first], 'y');
  assert.equal(second.price, 237000, '5 % de moins, au millier inférieur');
  assert.equal(second.name, 'Offre 2');
  assert.equal(second.loanYears, 25);
});

test('scénarios d’offre : scénario retenu = mêmes leviers que la simulation', () => {
  const s = nextOfferScenario(base, [], 'x');
  assert.ok(isRetained(base, s));
  assert.ok(!isRetained(base, { ...s, price: 240000 }));
  const applied = applyOfferScenario(base, { ...s, price: 240000 });
  assert.ok(isRetained(applied, { ...s, price: 240000 }));
  assert.ok(simulate(applied).ok);
});

test('scénarios d’offre : lecture tolérante et limite de 4', () => {
  assert.deepEqual(readOfferScenarios(null), []);
  assert.deepEqual(readOfferScenarios({}), []);
  const raw = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: '', price: '12' }));
  const list = readOfferScenarios([null, ...raw]);
  assert.equal(list.length, MAX_OFFER_SCENARIOS);
  assert.equal(list[0]!.name, 'Scénario');
  assert.equal(list[0]!.price, 0);
});

test('scénarios d’offre : négociation et résumé de la liste', () => {
  assert.equal(negotiationPct(250000, 225000), -10);
  assert.equal(negotiationPct(0, 225000), null);
  const mk = (price: number): OfferScenario => ({ id: String(price), name: 'x', price, works: 0, downPayment: 0, loanYears: 20, interestRate: 3 });
  assert.equal(offerScenariosSummary([], money), '');
  assert.match(offerScenariosSummary([mk(225000), mk(250000), mk(235000)], money), /^3 scénarios, 225\s000 à 250\s000\s€$/);
  assert.match(offerScenariosSummary([mk(225000)], money), /^1 scénario, 225\s000\s€$/);
});
