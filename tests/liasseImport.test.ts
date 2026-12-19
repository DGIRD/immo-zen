import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Property } from '../src/data/types.ts';
import { applyLiasse, breakdownFromAssets, matchScore, parseAmount, parseLiasse, suggestMapping } from '../src/domain/liasseImport.ts';
import { lmnpCapEffect } from '../src/domain/lmnpCap.ts';
import { acquisitionComponents, depreciationItems, reelBicActivity, type FiscalData, type ReelBic } from '../src/domain/fiscal.ts';
import { DECLA_2025, FORMS_2025 } from './fixtures/liasseDecla.ts';

const prop = (o: Partial<Property>) => ({ status: 'acquis', usage: 'locatif', tax_regime: 'reel_bic', vigilance: [], acquisition_snapshot: null, ...o } as unknown as Property);
const P18 = prop({ id: 'p18', title: 'F3 Paris 18', address: '12 passage des Lilas', zip: '75018', city: 'Paris' });
const VIN = prop({ id: 'vin', title: 'F3 Vincennes', address: '4 avenue du Bois', zip: '94300', city: 'Vincennes' });
const P19 = prop({ id: 'p19', title: 'F3 Paris 19', address: '7 rue de la Paix', zip: '75019', city: 'Paris' });
const FONT = prop({ id: 'font', title: 'F3 Fontenay', address: '98 rue Pasteur', zip: '94120', city: 'Fontenay-sous-Bois' });

test('montants des liasses : espaces, euros, décimales, signes', () => {
  assert.equal(parseAmount('11 968 €'), 11968);
  assert.equal(parseAmount('-3 089 €'), -3089);
  assert.equal(parseAmount('1 664.12 €'), 1664.12);
  assert.equal(parseAmount('1 234,56'), 1234.56);
  assert.equal(parseAmount('0€'), 0);
  assert.equal(parseAmount('Terrain'), null);
  assert.equal(parseAmount('-'), null);
});

test('liasse decla.fr 2025 : totaux, stock reportable de 28 939 € et détail par bien', () => {
  const l = parseLiasse(DECLA_2025);
  assert.equal(l.year, 2025);
  assert.equal(l.source, 'decla.fr');
  assert.deepEqual(l.totals, { receipts: 35003, charges: 11102, interest: 18545, depreciation: 20522, result: -15166, fiscalResult: 0, deferredEnd: 28939, deficitEnd: 0 });
  assert.deepEqual(l.properties.map((p) => p.label), ['12 pas des Lilas 75018 Paris 18', '4 AVENUE DU BOIS 94300 VINCENNES', '7 Rue de la Paix 75019 Paris']);
  assert.deepEqual(l.properties.map((p) => [p.receipts, p.charges, p.interest, p.depreciation, p.result]),
    [[11968, 3089, 4612, 7508, -3241], [19200, 5764, 8616, 9853, -5033], [3835, 2249, 5317, 3161, -6892]]);
  assert.deepEqual(l.properties.map((p) => [p.deferredStart, p.deferredUsed, p.deferredAdded, p.deferredEnd]),
    [[10459, 0, 5548, 16007], [3314, 0, 7282, 10596], [0, 0, 2336, 2336]]);
  assert.deepEqual(l.warnings, []);
});

test('liasse decla.fr : immobilisations bien par bien, libellés sur plusieurs lignes', () => {
  const [p18, vin, p19] = parseLiasse(DECLA_2025).properties;
  assert.deepEqual(p18!.assets.map((a) => [a.kind, a.start, a.gross, a.dotation, a.cumulated]), [
    ['terrain', '2023-03-31', 38000, null, null], ['bati', '2023-03-31', 152000, 6080, 16757], ['frais', '2023-03-31', 16025, 641, 1767], ['frais', '2023-03-31', 10000, 400, 1102],
    ['travaux', '2023-05-10', 1666, 166.6, 440.6], ['meuble', '2023-05-10', 1226, 122.6, 324.6], ['meuble', '2024-11-12', 976.3, 97.63, 110.63],
  ]);
  assert.equal(p18!.assets[4]!.label, 'Travaux salle de bains (10/05/23)');
  assert.equal(p18!.assets[6]!.label, 'Meubles table basse + Casserole (12/11/24)');
  assert.equal(vin!.assets.length, 6);
  assert.equal(p19!.assets.find((a) => a.kind === 'bati')!.annual, 7619, 'amortissement annuel en année pleine (acquis en août)');
});

test('décomposition du coût d’acquisition déduite de la liasse = celle qui reproduit la liasse dans Immo-Zen', () => {
  const [p18, , p19] = parseLiasse(DECLA_2025).properties;
  const b = breakdownFromAssets(p18!.assets)!;
  assert.deepEqual(b, { price: 190000, land_pct: 20, notary: 16025, agency: 10000, building_years: 25, start: '2023-03-31' });
  // le calcul d'Immo-Zen avec cette décomposition retrouve les dotations et cumuls de la liasse
  const p = prop({ ...P18, acquired_at: '2023-03-31', acquisition_breakdown: b });
  const d: FiscalData = { properties: [p], leases: [], charges: [], payments: [], allocations: [], expenses: [] };
  const { items } = depreciationItems(p, 2025, d, {});
  assert.deepEqual(items.map((i) => i.amount), [6080, 641, 400]);
  assert.ok(Math.abs(items[0]!.cumulated - 16757) <= 1);
  const b19 = breakdownFromAssets(p19!.assets)!;
  assert.equal(b19.price, 238095);
  assert.equal(b19.start, '2025-08-27');
  assert.deepEqual(acquisitionComponents({ acquisition_breakdown: b19 })!.map((c) => c.base), [47619, 190476, 24710, 11905]);
});

test('imprimés officiels seuls (autre service, expert-comptable) : totaux du 2033-B et stock de l’annexe', () => {
  const l = parseLiasse(FORMS_2025);
  assert.equal(l.source, 'liasse');
  assert.equal(l.year, 2025);
  assert.deepEqual(l.properties, []);
  assert.equal(l.totals.receipts, 35003);
  assert.equal(l.totals.depreciation, 20522);
  assert.equal(l.totals.charges, 11102, 'ligne 264 moins les dotations');
  assert.equal(l.totals.interest, 18545);
  assert.equal(l.totals.result, -15166);
  assert.equal(l.totals.fiscalResult, 0);
  assert.equal(l.totals.deferredEnd, 28939);
  assert.match(l.warnings.join(' '), /sans détail par bien/);
});

test('rapprochement des biens par l’adresse (abréviations, code postal)', () => {
  const l = parseLiasse(DECLA_2025);
  assert.deepEqual(suggestMapping(l.properties, [FONT, P19, VIN, P18]), ['p18', 'vin', 'p19']);
  assert.ok(matchScore('12 pas des Lilas 75018 Paris 18', P18) > matchScore('12 pas des Lilas 75018 Paris 18', P19));
  assert.ok(matchScore('7 Rue de la Paix 75019 Paris', FONT) < 2, 'seul « rue » en commun : pas de rapprochement');
});

test('reprise : stock de fin 2025 = stock d’ouverture 2026, montants déclarés 2025 pour comparaison', () => {
  const l = parseLiasse(DECLA_2025);
  const current = { params: { p18: { furniture_years: 10 } }, '2026': { vin: { loan_interest: 8000 } } };
  const out = applyLiasse(current, l, { year: 2025, mapping: ['p18', 'vin', null], stockEnd: [16007, 10596, 2336], openingN: true, filed: true, totals: l.totals });
  assert.equal(out['2026']!.p18!.deferred_opening, 16007);
  assert.deepEqual(out['2026']!.vin, { loan_interest: 8000, deferred_opening: 10596 }, 'autres saisies conservées');
  assert.equal(out['2026']!.p19, undefined, 'bien non repris');
  assert.equal(out['2025']!.p18!.deferred_opening, 10459);
  assert.equal(out['2025']!.foyer!.filed_deferred_end, 28939);
  assert.equal(out['2025']!.foyer!.filed_result, -15166);
  assert.equal(out['2026']!.foyer!.liasse_imported_from, 2025);
  assert.equal(out.params!.p18!.furniture_years, 10);
  assert.equal((current as Record<string, unknown>)['2025'], undefined, 'saisies d’origine non modifiées');
  // stock saisi à la main (liasse sans détail par bien)
  const m = applyLiasse({}, parseLiasse(FORMS_2025), { year: 2025, mapping: [], stockEnd: [], manualStock: { p18: 20000, vin: 8939 }, openingN: false, filed: false, totals: l.totals });
  assert.equal(m['2026']!.vin!.deferred_opening, 8939);
  assert.equal(m['2025'], undefined);
});

test('la déclaration 2026 repart des stocks repris (28 939 € au 1er janvier)', () => {
  const l = parseLiasse(DECLA_2025);
  const inputs = applyLiasse({}, l, { year: 2025, mapping: ['p18', 'vin', 'p19'], stockEnd: [16007, 10596, 2336], openingN: false, filed: false, totals: l.totals });
  const props = [P18, VIN, P19].map((p) => ({ ...p, acquired_at: '2024-01-01' }));
  const d: FiscalData = { properties: props, leases: [], charges: [], payments: [], allocations: [], expenses: [] };
  const rs = reelBicActivity(props, 2026, d, (pid, y) => inputs[String(y)]?.[pid] ?? {});
  assert.deepEqual(rs.map((r) => r.deferredBefore), [16007, 10596, 2336]);
  assert.equal(rs.reduce((s, r) => s + r.deferredBefore, 0), 28939);
});

test('plafond LMNP 2027 : 2,5 % de la valeur puis 10 000 € par foyer, mobilier et travaux hors plafond', () => {
  const item = (kind: 'bati' | 'frais' | 'meuble', base: number, amount: number) => ({ label: kind, kind, base, years: 25, start: '2024-01-01', amount, cumulated: 0, remaining: 0 });
  const r = (id: string, r0: number, items: ReturnType<typeof item>[], after: number) => ({
    propertyId: id, resultBeforeDepreciation: r0, depreciation: items, depreciationYear: items.reduce((s, i) => s + i.amount, 0), deferredBefore: 0, deferredAfter: after,
  } as unknown as ReelBic);
  // Paris 18 : 178 025 € amortis 7 121 €/an (2,5 % = 4 451 €) ; Vincennes : 214 400 € → 8 576 €/an (2,5 % = 5 360 €)
  const list = [r('p18', 9000, [item('bati', 152000, 6080), item('frais', 26025, 1041), item('meuble', 1226, 123)], 16007),
    r('vin', 11000, [item('bati', 182400, 7296), item('frais', 32000, 1280), item('meuble', 3991, 266)], 10596)];
  const e = lmnpCapEffect(list, 2026)!;
  assert.equal(e.year, 2027, 'projection sur 2027 depuis la déclaration 2026');
  assert.deepEqual(e.rows.map((x) => x.rateCapped), [4450.63, 5360]);
  assert.equal(e.building, 15697);
  assert.equal(e.buildingCapped, 9810.63, 'sous les 10 000 € du foyer');
  assert.equal(e.lost, 5886.37);
  assert.equal(e.other, 389);
  assert.equal(e.stock, 26603, 'stock de fin 2026 disponible en 2027');
  assert.equal(e.taxableWithout, 0);
  assert.equal(e.taxableWith, 0, 'le stock couvre l’écart');
  assert.ok(e.concerned);
  // sans stock, le plafond crée du résultat imposable
  const noStock = lmnpCapEffect(list.map((x) => ({ ...x, deferredAfter: 0 })), 2026)!;
  assert.equal(noStock.taxableWithout, 3914);
  assert.equal(noStock.taxableWith, 9800.37);
  // plafond du foyer : 10 000 € au plus
  const big = lmnpCapEffect([r('a', 50000, [item('bati', 500000, 20000)], 0)], 2027)!;
  assert.equal(big.buildingCapped, 10000);
  assert.equal(big.stock, 0, 'année 2027 : stock du 1er janvier');
});

test('rapprochement : même numéro mais autre voie (« 12 rue de Paris » à Montreuil) écarté', () => {
  const parking = prop({ id: 'pk', title: 'Parking détenu', address: '12 Rue de Paris', zip: '93100', city: 'Montreuil' });
  assert.equal(matchScore('12 pas des Lilas 75018 Paris 18', parking), 0);
  assert.deepEqual(suggestMapping(parseLiasse(DECLA_2025).properties, [parking]), [null, null, null]);
});
