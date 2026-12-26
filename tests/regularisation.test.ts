import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Expense, Property, TaxInputs, TaxPropertyInputs } from '../src/data/types.ts';
import { fiscalSummary, isDepreciable, type FiscalData } from '../src/domain/fiscal.ts';
import { declaredExpenses, isDeclaredYear, lateQuestion, lateStatus, lateYears, markLate, setRectified, unmarkLate } from '../src/domain/regularisation.ts';
import { claimLetter, regularisationDoc } from '../src/domain/regularisationPdf.ts';

const TODAY = '2026-12-26';
const prop = (o: Partial<Property> = {}) => ({ id: 'p1', title: 'T2', status: 'acquis', usage: 'locatif', tax_regime: 'reel_bic', acquired_at: '2024-01-01', acquisition_cost: 200000,
  acquisition_snapshot: null, vigilance: [], ...o } as unknown as Property);
const exp = (id: string, amount: number, paid: string, o: Partial<Expense> = {}) => ({ id, property_id: 'p1', expense_date: paid, paid_on: paid, payment_status: 'paye', amount, category: 'entretien',
  nature: 'charge', recoverable_amount: 0, supplier: null, label: null, document_id: null, notes: null, ...o } as Expense);
const data = (expenses: Expense[], p = prop()): FiscalData => ({ properties: [p], charges: [], allocations: [], expenses,
  leases: [{ id: 'l', property_id: p.id, rent_hc: 400, charges_amount: 0 }] as FiscalData['leases'],
  payments: [2024, 2025, 2026].map((y) => ({ id: `pay${y}`, lease_id: 'l', amount: 5000, paid_on: `${y}-06-01` })) as FiscalData['payments'] });
const get = (t: TaxInputs) => (pid: string, y: number): TaxPropertyInputs => ({ ...(t.params?.[pid] ?? {}), ...(t[String(y)]?.[pid] ?? {}) });
const stock = (d: FiscalData, t: TaxInputs, year: number) => fiscalSummary(year, { ...d, expenses: declaredExpenses(d.expenses, t) }, get(t)).reelBic!.perProperty[0]!;

test('année déclarée : campagne terminée, liasse reprise ou montants déposés', () => {
  assert.equal(isDeclaredYear(2025, {}, TODAY), true);
  assert.equal(isDeclaredYear(2025, {}, '2026-04-01'), false);
  assert.equal(isDeclaredYear(2025, { 2026: { foyer: { liasse_imported_from: 2025 } } }, '2026-04-01'), true);
  assert.equal(isDeclaredYear(2025, { 2025: { foyer: { filed_result: 0 } } }, '2026-04-01'), true);
  assert.equal(isDeclaredYear(2026, {}, TODAY), false);
});

test('question posée seulement au réel, selon la date de paiement', () => {
  const e = exp('a', 100, '2025-05-01');
  assert.equal(lateQuestion(e, prop(), {}, TODAY), 2025);
  assert.equal(lateQuestion({ ...e, paid_on: '2026-01-05' }, prop(), {}, TODAY), null, 'facture de 2025 payée en 2026');
  assert.equal(lateQuestion({ ...e, payment_status: 'a_payer', paid_on: null }, prop(), {}, TODAY), null);
  assert.equal(lateQuestion(e, prop({ tax_regime: 'micro_bic' }), {}, TODAY), null);
  assert.equal(lateQuestion({ ...e, category: 'credit' }, prop(), {}, TODAY), null);
});

test('dépense oubliée : hors des calculs, puis comptée au dépôt ; date déplacée : marquage sans effet', () => {
  const e = exp('a', 500, '2025-05-01'), d = data([e]);
  const base = stock(data([]), {}, 2026);
  const t = markLate({}, [{ id: 'a', year: 2025 }], TODAY);
  assert.equal(stock(d, t, 2025).chargesTotal, 0);
  assert.equal(stock(d, t, 2026).deferredAfter, base.deferredAfter);
  const done = setRectified(t, d, 2025, ['a'], TODAY, 2027);
  assert.equal(lateStatus(e, done), 'deposee');
  assert.equal(stock(d, done, 2025).chargesTotal, 500);
  assert.equal(stock(d, done, 2026).deferredBefore, base.deferredBefore + 500);
  assert.equal(lateStatus({ ...e, paid_on: '2026-02-01' }, t), null);
  assert.equal(declaredExpenses([e], unmarkLate(t, ['a'])).length, 1);
});

test('stock repris d’une liasse et montants déposés : corrigés du seul écart, et rétablis si le dépôt est annulé', () => {
  const d = data([exp('a', 500, '2025-05-01')]);
  const start: TaxInputs = { 2025: { foyer: { filed_charges: 1200, filed_result: -1000, filed_deferred_end: 9000 } }, 2026: { p1: { deferred_opening: 9000 }, foyer: { liasse_imported_from: 2025 } } };
  const t = markLate(start, [{ id: 'a', year: 2025 }], TODAY);
  const done = setRectified(t, d, 2025, ['a'], TODAY, 2027);
  assert.equal(done['2026']!.p1!.deferred_opening, 9500);
  assert.deepEqual([done['2025']!.foyer!.filed_charges, done['2025']!.foyer!.filed_result, done['2025']!.foyer!.filed_deferred_end], [1700, -1500, 9500]);
  assert.equal(start['2026']!.p1!.deferred_opening, 9000, 'saisies d’origine intactes');
  const back = setRectified(done, d, 2025, ['a'], null, 2027);
  assert.equal(back['2026']!.p1!.deferred_opening, 9000);
  assert.equal(back['2025']!.foyer!.filed_charges, 1200);
});

test('oubli de 2024 : la correction traverse les stocks figés de 2025 et 2026', () => {
  const d = data([exp('a', 300, '2024-05-01')]);
  const t = markLate({ 2025: { p1: { deferred_opening: 1000 } }, 2026: { p1: { deferred_opening: 2400 } } }, [{ id: 'a', year: 2024 }], TODAY);
  const done = setRectified(t, d, 2024, ['a'], TODAY, 2027);
  assert.equal(done['2025']!.p1!.deferred_opening, 1300);
  assert.equal(done['2026']!.p1!.deferred_opening, 2700);
});

test('effet chiffré, délai et lettre', () => {
  const d = data([exp('a', 500, '2025-05-01', { supplier: 'Plombier' }), exp('b', 80, '2023-05-01'), exp('m', 1000, '2025-01-01', { category: 'mobilier' })]);
  const t = markLate({}, [{ id: 'a', year: 2025 }, { id: 'b', year: 2023 }, { id: 'm', year: 2025 }], TODAY);
  const [y23, y25] = lateYears(t, d, TODAY, isDepreciable);
  assert.deepEqual([y23!.deadline, y25!.deadline], ['2026-12-31', '2028-12-31']);
  assert.equal(y23!.expired, false);
  assert.equal(lateYears(t, d, '2027-01-01', isDepreciable)[0]!.expired, true);
  assert.equal(y25!.outcome, 'stock');
  assert.equal(y25!.depreciable, true);
  const l = y25!.lines.find((x) => x.label.includes('stock'))!;
  assert.equal(Math.round((l.after - l.before) * 100) / 100, 600, 'charge de 500 € et première annuité de 100 €');
  const input = { y: y25!, name: 'Marie Martin', today: TODAY, properties: d.properties };
  assert.match(claimLetter(input), /demande de rectification - revenus 2025/);
  assert.match(claimLetter(input), /Plombier/);
  assert.equal(regularisationDoc(input).sections.length, 4);
});

test('location nue : le revenu foncier baisse, la lettre devient une réclamation', () => {
  const d = data([exp('a', 500, '2025-05-01')], prop({ tax_regime: 'reel_foncier' }));
  const [y] = lateYears(markLate({}, [{ id: 'a', year: 2025 }], TODAY), d, TODAY, isDepreciable);
  assert.equal(y!.outcome, 'impot');
  const l = y!.lines.find((x) => x.label.includes('4BA'))!;
  assert.equal(l.before - l.after, 500);
  assert.match(claimLetter({ y: y!, name: '', today: TODAY, properties: d.properties }), /réclamation.*dégrèvement/s);
});
