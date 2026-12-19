import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entity, Property } from '../src/data/types.ts';
import { allowedRegimes, entityDeclarations, householdLmnp, memberIssues, propertyEntityIssues, splitByShare } from '../src/domain/entities.ts';

const ent = (over: Partial<Entity>): Entity => ({
  id: 'e1', user_id: 'u', name: 'SCI Test', kind: 'sci_is', siren: null, fiscal_year_end: '12-31', created_on: null, members: [], notes: null,
  archived_at: null, version: 1, created_at: '', updated_at: '', ...over,
});
const prop = (over: Partial<Property>): Property => ({
  id: 'p', title: 'T2', status: 'acquis', usage: 'locatif', tax_regime: 'reel_bic', ownership_mode: null, entity_id: null, acquisition_cost: 200_000,
  ...over,
} as Property);

test('quotes-parts : total à 100 %, deux associés pour une SCI', () => {
  assert.deepEqual(memberIssues('sci_is', [{ name: 'A', share: 95 }, { name: 'B', share: 5 }]), []);
  assert.match(memberIssues('sci_is', [{ name: 'A', share: 90 }, { name: 'B', share: 5 }])[0] ?? "", /95 %/);
  assert.ok(memberIssues('sci_ir', [{ name: 'A', share: 100 }]).some((m) => /deux associés/.test(m)));
  assert.deepEqual(memberIssues('foyer', []), []);
});

test('répartition d’un résultat entre associés, au centime', () => {
  const r = splitByShare(1000, [{ name: 'A', share: 1 / 3 * 100 }, { name: 'B', share: 1 / 3 * 100 }, { name: 'C', share: 1 / 3 * 100 }]);
  assert.equal(r.reduce((s, x) => s + x.amount, 0), 1000);
  assert.deepEqual(r.map((x) => x.amount), [333.33, 333.33, 333.34]);
});

test('régimes et déclarations selon la structure', () => {
  assert.deepEqual(allowedRegimes('sci_is'), ['is']);
  assert.ok(!allowedRegimes('sci_ir').includes('reel_bic'));
  assert.ok(entityDeclarations('sci_ir').some((d) => d.form === '2072-S'));
  assert.ok(entityDeclarations('sci_is').some((d) => d.form.startsWith('2065')));
  assert.ok(entityDeclarations('foyer', ['reel_bic']).some((d) => d.teletransmission === 'disponible'));
});

test('cohérence bien / structure', () => {
  assert.deepEqual(propertyEntityIssues(prop({ tax_regime: 'is' }), ent({})), []);
  assert.match(propertyEntityIssues(prop({ tax_regime: 'reel_bic' }), ent({}))[0] ?? "", /incompatible/);
  assert.match(propertyEntityIssues(prop({ tax_regime: 'reel_bic' }), ent({ kind: 'sci_ir' }))[0] ?? "", /10 %/);
  assert.match(propertyEntityIssues(prop({ tax_regime: 'is' }), null)[0] ?? "", /nom propre/);
  assert.deepEqual(propertyEntityIssues(prop({ usage: 'residence_principale' } as Partial<Property>), ent({})), []);
});

test('plafond LMNP du foyer : les biens en société ne comptent pas', () => {
  const sci = ent({});
  const list = [prop({ id: '1' }), prop({ id: '2' }), prop({ id: '3', entity_id: 'e1', tax_regime: 'is' })];
  const h = householdLmnp(list, [sci]);
  assert.equal(h.count, 2);
  assert.equal(h.capBinding, false);
  assert.match(h.message ?? '', /se partage entre vos 2/);
  const big = householdLmnp([prop({ id: '1', acquisition_cost: 300_000 }), prop({ id: '2', acquisition_cost: 300_000 })], []);
  assert.equal(big.capBinding, true);
  assert.equal(householdLmnp([prop({})], []).message, null);
});
