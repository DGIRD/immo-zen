import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPLEMENT_BLOCKERS, complementIssues, rentWithComplement } from '../src/domain/rentComplement.ts';
import { rentPosition, type MarketRent } from '../src/domain/marketRent.ts';

test('complément de loyer : loyer de base au plafond, justification, DPE F ou G', () => {
  assert.equal(COMPLEMENT_BLOCKERS.length, 9);
  assert.deepEqual(complementIssues({ complement: null, reason: null, rentHc: 1200, capHc: 1000 }), { errors: [], warnings: [], base: 1200 });
  const ok = complementIssues({ complement: 150, reason: 'Terrasse de 40 m² avec vue sur la Seine', rentHc: 1150, capHc: 1000, dpe: 'C' });
  assert.deepEqual(ok, { errors: [], warnings: [], base: 1000 });
  const fg = complementIssues({ complement: 150, reason: 'Vue', rentHc: 1150, capHc: 1000, dpe: 'G' });
  assert.match(fg.errors[0]!, /interdit : logement classé F ou G/);
  assert.match(complementIssues({ complement: 150, reason: ' ', rentHc: 1150, capHc: 1000 }).errors[0]!, /caractéristiques qui justifient/);
  assert.match(complementIssues({ complement: 100, reason: 'Vue', rentHc: 1200, capHc: 1000 }).errors[0]!, /Loyer de base \(1.100 €\) au-dessus du plafond/);
  assert.match(complementIssues({ complement: 100, reason: 'Vue', rentHc: 1000, capHc: 1000 }).warnings[0]!, /loyer de base est fixé au plafond/);
  assert.match(complementIssues({ complement: 100, reason: 'Vue', rentHc: 1000, capHc: null }).warnings[0]!, /Plafond légal non déterminé/);
  assert.equal(rentWithComplement(1000, 150), 1150);
});

test('position du loyer : le plafond porte sur le loyer de base', () => {
  const mr = { capHc: 1000, hc: { low: 800, mid: 900, high: 1000 }, low: 850, high: 1050 } as MarketRent;
  assert.equal(rentPosition(1150, mr)?.position, 'plafond', 'sans complément : au-dessus du plafond');
  assert.equal(rentPosition(1150 - 150, mr)?.position, 'dans', 'loyer de base au plafond');
});
