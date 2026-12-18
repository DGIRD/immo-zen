import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capitalGainsSurtax, compareStructure, compareStructures, corporateTaxAmount, holdingAllowances, loanYears,
  privateCapitalGainsTax, STRUCTURE_DEFAULTS, STRUCTURE_KEYS, structureVerdict,
} from '../src/domain/structures.ts';

const base = { ...STRUCTURE_DEFAULTS };

test('échéancier : le capital remboursé égale le montant emprunté', () => {
  const s = loanYears(100_000, 3.6, 20, 0.3, 20);
  assert.equal(s.length, 20);
  assert.ok(Math.abs(s.reduce((a, y) => a + y.principal, 0) - 100_000) < 1);
  assert.ok(s[19]!.remaining < 1);
  assert.equal(s[0]!.insurance, 300);
});

test('abattements pour durée de détention : exonération d’impôt à 22 ans, de prélèvements sociaux à 30 ans', () => {
  assert.deepEqual(holdingAllowances(5), { ir: 0, ps: 0 });
  assert.equal(holdingAllowances(22).ir, 100);
  assert.ok(Math.abs(holdingAllowances(22).ps - 28) < 1e-9);
  assert.equal(holdingAllowances(30).ps, 100);
  assert.equal(capitalGainsSurtax(50_000), 0);
  assert.equal(capitalGainsSurtax(80_000), 1_600);
});

test('plus-value privée : forfaits de 7,5 % et 15 %, amortissements réintégrés', () => {
  const a = privateCapitalGainsTax(250_000, 150_000, 0, 15);
  assert.equal(a.gain, 66_250);
  const b = privateCapitalGainsTax(250_000, 150_000, 0, 15, 20_000);
  assert.equal(b.gain, 86_250);
  assert.ok(b.tax > a.tax);
});

test('IS : 15 % jusqu’à 42 500 €, 25 % au-delà', () => {
  assert.equal(corporateTaxAmount(-1), 0);
  assert.equal(corporateTaxAmount(10_000), 1_500);
  assert.equal(corporateTaxAmount(52_500), 6_375 + 2_500);
});

test('LMNP au réel : le plafond du foyer déjà consommé supprime l’amortissement du bâti', () => {
  const free = compareStructure('lmnp_reel', base);
  const capped = compareStructure('lmnp_reel', { ...base, otherLmnpDepreciation: 10_000 });
  assert.ok(capped.taxDuring > free.taxDuring);
  assert.ok(capped.warnings.some((w) => w.includes('plafond 2027')));
  // 2,5 % de 160 000 € = 4 000 €, moins que 160 000 / 30 : le taux de 2,5 % limite déjà l'amortissement
  assert.ok(free.warnings[0]!.includes('4'));
});

test('micro-BIC : inaccessible au-delà de 77 700 € de loyers', () => {
  assert.equal(compareStructure('micro_bic', { ...base, furnishedRent: 90_000 }).eligible, false);
  const rs = compareStructures({ ...base, furnishedRent: 90_000 });
  assert.equal(rs[rs.length - 1]!.key, 'micro_bic');
});

test('SCI à l’IS : pas d’impôt pendant les premières années, impôt concentré à la sortie', () => {
  const r = compareStructure('sci_is', base);
  assert.equal(r.years[0]!.tax, 0);
  assert.ok(r.taxAtExit > compareStructure('lmnp_reel', base).taxAtExit);
  const h = compareStructure('sci_is_holding', base);
  assert.ok(h.netAtExit > r.netAtExit, 'la holding évite le PFU');
});

test('conservation : aucun impôt de sortie, patrimoine = valeur − crédit restant', () => {
  const keep = { ...base, exit: 'conservation' as const, horizon: 10 };
  for (const k of STRUCTURE_KEYS) {
    const r = compareStructure(k, keep);
    assert.equal(r.taxAtExit, 0, k);
  }
  const nu = compareStructure('nu_reel', keep);
  assert.ok(Math.abs(nu.netAtExit - (nu.salePrice - loanYears(nu.loan, base.rate, base.loanYears, base.insuranceRate, 10)[9]!.remaining)) < 1);
});

test('Jeanbrun : avertissement si revente avant 9 ans', () => {
  assert.ok(compareStructure('jeanbrun', { ...base, horizon: 8 }).warnings.some((w) => w.includes('9 ans')));
});

test('classement et verdict', () => {
  const rs = compareStructures(base);
  assert.equal(rs.length, STRUCTURE_KEYS.length);
  for (let k = 1; k < rs.length; k++) if (rs[k]!.eligible && rs[k - 1]!.eligible) assert.ok(rs[k - 1]!.wealth >= rs[k]!.wealth);
  assert.ok(structureVerdict(rs).length > 10);
});

test('comparatif du site repris dans l’application', async () => {
  const { structureInputsFromSiteParams, STRUCTURE_DEFAULTS } = await import('../src/domain/structures.ts');
  const q = new URLSearchParams('prix=250000&taux=3%2C2&tmi=41&sortie=conservation&loyer_meuble=');
  const i = structureInputsFromSiteParams(q)!;
  assert.equal(i.price, 250_000);
  assert.equal(i.rate, 3.2);
  assert.equal(i.tmi, 41);
  assert.equal(i.exit, 'conservation');
  assert.equal(i.furnishedRent, STRUCTURE_DEFAULTS.furnishedRent);
  assert.equal(structureInputsFromSiteParams(new URLSearchParams('bien=x')), null);
});
