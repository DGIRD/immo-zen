import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRANSFER_DEFAULTS, transferCost } from '../src/domain/transfer.ts';

test('coût du transfert : droits, frais d’acte, plus-value avec amortissements LMNP, indemnités', () => {
  const r = transferCost(TRANSFER_DEFAULTS);
  assert.equal(r.duties, 16_432);
  assert.equal(r.deedFees, 3_120);
  // 260 000 − 200 000 − 15 000 − 30 000 (forfait travaux après 5 ans) + 30 000 d'amortissements réintégrés
  assert.equal(r.capitalGain, 45_000);
  assert.ok(r.capitalGainTax > 0);
  // 6 mois d'intérêts à 2,2 % (1 650 €) < 3 % du capital (4 500 €)
  assert.equal(r.prepayment, 1_650);
  assert.equal(r.cost, Math.round((r.duties + r.deedFees + r.capitalGainTax + r.prepayment) * 100) / 100);
});

test('un seul bien en LMNP : le transfert ne se rentabilise pas', () => {
  const r = transferCost(TRANSFER_DEFAULTS);
  assert.ok(r.paybackYears === null || r.paybackYears > 15);
  assert.match(r.verdict, /garder ce bien en nom propre/);
});

test('location nue fortement imposée, sans plus-value : le gain annuel devient positif', () => {
  const r = transferCost({ ...TRANSFER_DEFAULTS, regime: 'nu', value: 200_000, yearsHeld: 2, depreciationDeducted: 0, annualResult: 20_000, tmi: 41, remainingLoan: 0, companyLoanRate: 0 });
  assert.ok(r.annualGain > 0);
  assert.ok(r.paybackYears !== null);
  assert.equal(r.capitalGainTax, 0);
});

test('sans indemnités prévues au contrat', () => {
  assert.equal(transferCost({ ...TRANSFER_DEFAULTS, prepaymentPenalty: false }).prepayment, 0);
});
