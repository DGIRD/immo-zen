import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestCashOut, cashOutWays, CASH_OUT_DEFAULTS } from '../src/domain/cashOut.ts';

test('sortie de trésorerie : compte courant sans impôt, dividendes au PFU, rémunération', () => {
  const w = cashOutWays(CASH_OUT_DEFAULTS);
  const by = Object.fromEntries(w.map((x) => [x.key, x]));
  assert.equal(by.compte_courant!.possible, false);
  // 10 000 € de dividendes : 31,4 % de PFU, bénéfice avant IS nécessaire 10 000 / 0,85
  assert.equal(by.dividendes_pfu!.net, 6860);
  assert.equal(by.dividendes_pfu!.per100, Math.round((6860 / (10000 / 0.85)) * 10000) / 100);
  // rémunération : 10 000 € versés, 4 500 € de cotisations, IR 30 % sur 9 000 €
  assert.equal(by.remuneration!.net, 7300);
  assert.equal(by.remuneration!.taxes, 4500 + 2700);
  assert.equal(bestCashOut(w)?.key, 'dividendes_pfu');
  // TMI à 0 % : le barème bat le PFU
  assert.equal(bestCashOut(cashOutWays({ ...CASH_OUT_DEFAULTS, tmi: 0 }))?.key, 'dividendes_bareme');
  // compte courant suffisant : rien de plus avantageux
  assert.equal(bestCashOut(cashOutWays({ ...CASH_OUT_DEFAULTS, currentAccount: 50_000 }))?.key, 'compte_courant');
  // bénéfice insuffisant pour verser des dividendes
  assert.equal(cashOutWays({ ...CASH_OUT_DEFAULTS, profit: 5000 }).find((x) => x.key === 'dividendes_pfu')!.possible, false);
});
