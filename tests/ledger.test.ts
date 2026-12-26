/**
 * Loyers et paiements, tableau unique : règles de l'expression de besoin du 29/10/2026.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Allocation, Lease, Payment, Receipt, RentCharge } from '../src/data/types.ts';
import { addMonths, emptyPlan, ledgerPlan, ledgerRows, ledgerSettings, ledgerTodo, monthQuittance, paymentMonth, reportLabel, type LedgerPlan, type LedgerSettings } from '../src/domain/ledger.ts';
import { chargeViews, periodFix, planCharges } from '../src/domain/rental.ts';

const T = '2026-01-01T00:00:00Z';
let seq = 0;
const id = (p: string) => `${p}${++seq}`;

interface Db { leases: Lease[]; charges: RentCharge[]; payments: Payment[]; allocations: Allocation[]; receipts: Receipt[] }

function lease(p: Partial<Lease> = {}): Lease {
  return {
    id: 'L1', user_id: 'u', version: 1, created_at: T, updated_at: T, property_id: 'P1', label: null, furnished: false,
    start_date: '2026-07-01', end_date: null, rent_hc: 900, charges_amount: 100, charges_mode: 'provision', deposit_amount: 900, payment_day: 5,
    landlord_name: null, landlord_address: null, owner_confirmation_email: false, receipt_auto_send: false, reminder_enabled: false, reminder_delay_days: 10, notes: null, ...p,
  } as Lease;
}
function db(l: Lease, today: string): Db {
  const charges = planCharges(l, today).map((c) => ({ id: id('c'), user_id: 'u', version: 1, created_at: T, updated_at: T, lease_id: l.id, kind: 'loyer', label: null, cancelled_at: null, ...c }) as RentCharge);
  return { leases: [l], charges, payments: [], allocations: [], receipts: [] };
}
function pay(d: Db, amount: number, paid_on: string, extra: Partial<Payment> = {}): Payment {
  const p = { id: id('p'), user_id: 'u', version: 1, created_at: `${paid_on}T10:00:00Z`, updated_at: T, lease_id: 'L1', amount, paid_on, date_defaulted: false, method: 'virement', reference: null, comment: null, source: 'import', ...extra } as Payment;
  d.payments.push(p);
  return p;
}
const loyerOf = (d: Db, month: string) => d.charges.find((c) => c.kind === 'loyer' && c.period_start.startsWith(month))!;

/** Applique un plan comme le ferait le dépôt (ordre : affectations retirées, sommes supprimées, créées, modifiées, affectations créées). */
function apply(d: Db, plan: LedgerPlan) {
  const del = new Set(plan.deleteAllocations.map((a) => a.id));
  d.allocations = d.allocations.filter((a) => !del.has(a.id));
  const delC = new Set(plan.deleteCharges.map((c) => c.id));
  d.charges = d.charges.filter((c) => !delC.has(c.id));
  for (const c of d.charges) if (c.carried_to && delC.has(c.carried_to)) c.carried_to = null;
  const map = new Map<string, string>();
  for (const pc of plan.createCharges) {
    const cid = id('r');
    map.set(pc.key, cid);
    d.charges.push({ id: cid, user_id: 'u', version: 1, created_at: T, updated_at: T, label: null, cancelled_at: null, ...pc.row, carried_to: null } as RentCharge);
  }
  const ref = (r: string | null | undefined) => (r && r.startsWith('new:') ? map.get(r)! : r ?? null);
  for (const pc of plan.createCharges) if (pc.row.carried_to) d.charges.find((c) => c.id === map.get(pc.key))!.carried_to = ref(pc.row.carried_to);
  for (const u of plan.updateCharges) {
    const c = d.charges.find((x) => x.id === u.charge.id)!;
    Object.assign(c, u.patch);
    if ('carried_to' in u.patch) c.carried_to = ref(u.patch.carried_to);
  }
  for (const a of plan.createAllocations) {
    const charge = ref(a.charge)!;
    const c = d.charges.find((x) => x.id === charge)!;
    const s = d.allocations.filter((x) => x.charge_id === charge).reduce((t, x) => t + x.amount, 0) + a.amount;
    assert.ok(s <= c.rent_amount + c.charges_amount + 0.001, 'affectation au-delà du montant dû');
    d.allocations.push({ id: id('a'), user_id: 'u', payment_id: a.payment_id, charge_id: charge, amount: a.amount, created_at: T });
  }
}
const S: LedgerSettings = ledgerSettings({});
function sync(d: Db, today: string, s: LedgerSettings = S, restoreCancelled = false) {
  const input = () => ({ lease: d.leases[0]!, charges: d.charges, payments: d.payments, allocations: d.allocations, receipts: d.receipts, settings: s, today, restoreCancelled });
  apply(d, ledgerPlan(input()));
  // idempotent : une seconde passe n'écrit rien
  const again = ledgerPlan(input());
  assert.ok(emptyPlan(again), `seconde passe non vide : ${JSON.stringify(again)}`);
}
const rows = (d: Db, today: string, s: LedgerSettings = S) => ledgerRows(d, s, today);
const row = (d: Db, today: string, month: string, s: LedgerSettings = S) => rows(d, today, s).find((r) => r.month === month)!;

test('mois et libellés', () => {
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(reportLabel('2026-08', '2026-08'), 'Reste dû 08/2026');
  assert.equal(reportLabel('2026-08', '2026-09'), 'Reste dû 08/2026 à 09/2026');
  assert.equal(paymentMonth({ paid_on: '2026-11-03', period_month: '2026-10-01' }), '2026-10');
});

test('une ligne par mois : chaque paiement règle le mois de sa date', () => {
  const today = '2026-10-15';
  const d = db(lease(), today);
  for (const m of ['07', '08', '09', '10']) pay(d, 1000, `2026-${m}-04`);
  sync(d, today);
  const rs = rows(d, today);
  assert.equal(rs.length, 4);
  assert.ok(rs.every((r) => r.status === 'reglee' && r.paid === 1000 && r.due === 1000 && r.gap === 0 && r.received === 'oui'));
  assert.ok(!d.charges.some((c) => c.kind === 'report'));
});

test('plusieurs paiements du même mois additionnés (colocation, loyer en deux fois)', () => {
  const today = '2026-07-20';
  const d = db(lease(), today);
  pay(d, 400, '2026-07-02'); pay(d, 600, '2026-07-09');
  sync(d, today);
  const r = row(d, today, '2026-07');
  assert.equal(r.paid, 1000);
  assert.equal(r.status, 'reglee');
  assert.equal(r.payments.length, 2);
});

test('reste dû reporté dans « Autre somme due » du mois suivant, compté une seule fois', () => {
  const today = '2026-09-10';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 600, '2026-08-04');
  sync(d, today);
  const aug = row(d, today, '2026-08');
  const sep = row(d, today, '2026-09');
  assert.equal(aug.status, 'reportee');
  assert.equal(aug.carriedOut, 400);
  assert.equal(sep.carryIn, 400);
  assert.equal(sep.report!.label, 'Reste dû 08/2026');
  assert.equal(sep.due, 1400);
  // la dette n'apparaît qu'une fois : la somme d'origine ne compte plus
  const debt = chargeViews(d.charges, d.allocations, today).reduce((s, v) => s + v.remaining, 0);
  assert.equal(debt, 1400);
});

test('le paiement du mois suivant règle d’abord le reste dû reporté', () => {
  const today = '2026-10-10';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 600, '2026-08-04'); pay(d, 1400, '2026-09-04'); pay(d, 1000, '2026-10-04');
  sync(d, today);
  assert.equal(row(d, today, '2026-09').status, 'reglee');
  assert.equal(row(d, today, '2026-10').carryIn, 0);
  const q = monthQuittance(row(d, today, '2026-09'), d.allocations, d.receipts);
  assert.ok(q, 'quittance de septembre possible');
  assert.equal(q!.extras.length, 1, 'le reste dû d’août figure en ligne distincte');
});

test('report en cascade : le cumul passe au mois suivant', () => {
  const today = '2026-10-10';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 600, '2026-08-04');
  sync(d, today);
  const oct = row(d, today, '2026-10');
  assert.equal(oct.carryIn, 1400);
  assert.equal(oct.report!.label, 'Reste dû 08/2026 à 09/2026');
  assert.equal(row(d, today, '2026-09').status, 'reportee');
  assert.equal(chargeViews(d.charges, d.allocations, today).reduce((s, v) => s + v.remaining, 0), 2400);
});

test('dernier mois du bail : le reste dû reste sur sa ligne', () => {
  const today = '2026-10-10';
  const d = db(lease({ end_date: '2026-09-30' }), today);
  pay(d, 1000, '2026-07-04'); pay(d, 1000, '2026-08-04'); pay(d, 700, '2026-09-04');
  sync(d, today);
  const sep = row(d, today, '2026-09');
  assert.equal(sep.status, 'partielle');
  assert.equal(sep.gap, -300);
  assert.ok(!d.charges.some((c) => c.kind === 'report'));
});

test('mois en cours partiel : pas encore reporté', () => {
  const today = '2026-08-20';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 500, '2026-08-04');
  sync(d, today);
  assert.equal(row(d, today, '2026-08').status, 'partielle');
  assert.ok(!d.charges.some((c) => c.kind === 'report'));
});

test('trop-perçu : reste sur sa ligne, à qualifier ; avance déduite du mois suivant si choisie', () => {
  const today = '2026-08-20';
  const d = db(lease(), today);
  pay(d, 1200, '2026-07-04');
  sync(d, today);
  let jul = row(d, today, '2026-07');
  assert.equal(jul.gap, 200);
  assert.ok(jul.excessToQualify);
  assert.equal(row(d, today, '2026-08').allocated, 0);
  loyerOf(d, '2026-07').excess_mode = 'avance';
  sync(d, today);
  jul = row(d, today, '2026-07');
  assert.equal(jul.advanceOut, 200);
  assert.equal(jul.gap, 0);
  assert.ok(!jul.excessToQualify);
  const aug = row(d, today, '2026-08');
  assert.equal(aug.advanceIn, 200);
  assert.equal(aug.allocated, 200);
});

test('paiement déplacé vers un autre mois dans l’aperçu (virement du 3 novembre pour octobre)', () => {
  const today = '2026-11-10';
  const d = db(lease({ start_date: '2026-10-01' }), today);
  pay(d, 1000, '2026-11-03', { period_month: '2026-10-01' });
  sync(d, today);
  assert.equal(row(d, today, '2026-10').status, 'reglee');
  assert.equal(row(d, today, '2026-11').paid, 0);
});

test('paiement reçu plus tard pour un mois reporté : le report disparaît', () => {
  const today = '2026-09-10';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 600, '2026-08-04');
  sync(d, today);
  assert.equal(row(d, today, '2026-09').carryIn, 400);
  pay(d, 400, '2026-09-02', { period_month: '2026-08-01' });
  sync(d, today);
  assert.equal(row(d, today, '2026-08').status, 'reglee');
  assert.equal(row(d, today, '2026-09').carryIn, 0);
  assert.ok(!d.charges.some((c) => c.kind === 'report'));
  assert.ok(!d.charges.some((c) => c.carried_to));
});

test('une somme quittancée n’est jamais modifiée', () => {
  const today = '2026-08-20';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04');
  sync(d, today);
  const jul = loyerOf(d, '2026-07');
  d.receipts.push({ id: 'q1', charge_id: jul.id, kind: 'quittance', cancelled_at: null, extra_lines: [] } as unknown as Receipt);
  // le paiement est déplacé : la quittance fige sa répartition
  d.payments[0]!.period_month = '2026-08-01';
  const plan = ledgerPlan({ lease: d.leases[0]!, charges: d.charges, payments: d.payments, allocations: d.allocations, receipts: d.receipts, settings: S, today });
  assert.ok(emptyPlan(plan));
});

test('point de départ choisi : lignes antérieures supprimées, paiements hors période signalés', () => {
  const today = '2026-10-10';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04'); pay(d, 1000, '2026-09-04');
  sync(d, today);
  const s = ledgerSettings({ ledger_start_mode: 'date', ledger_start_date: '2026-09-01' });
  sync(d, today, s);
  assert.deepEqual(d.charges.filter((c) => c.kind === 'loyer').map((c) => c.period_start.slice(0, 7)), ['2026-09', '2026-10']);
  assert.equal(rows(d, today, s).find((r) => r.month === '2026-07')!.status, 'hors_periode');
  // pas de report vers une ligne inexistante
  assert.equal(row(d, today, '2026-10', s).carryIn, 0);
});

test('reprise : loyers annulés sans motif rétablis', () => {
  const today = '2026-09-10';
  const d = db(lease(), today);
  loyerOf(d, '2026-08').cancelled_at = T;
  pay(d, 1000, '2026-07-04'); pay(d, 1000, '2026-08-04');
  sync(d, today, S, true);
  assert.equal(loyerOf(d, '2026-08').cancelled_at, null);
  assert.equal(row(d, today, '2026-08').status, 'reglee');
});

test('colonne « Reçu » en mode confirmation', () => {
  const today = '2026-07-20';
  const d = db(lease(), today);
  pay(d, 1000, '2026-07-04');
  sync(d, today);
  const s = ledgerSettings({ received_mode: 'confirmation' });
  let r = row(d, today, '2026-07', s);
  assert.equal(r.received, 'non');
  assert.ok(r.toConfirm);
  loyerOf(d, '2026-07').received_at = T;
  r = row(d, today, '2026-07', s);
  assert.equal(r.received, 'oui');
  assert.ok(!r.toConfirm);
});

test('cas réel : bail 09/2024, paiements importés à partir de 09/2025', () => {
  const today = '2026-10-27';
  const d = db(lease({ start_date: '2024-09-01', rent_hc: 865.18, charges_amount: 100 }), today);
  for (let m = '2025-09'; m <= '2026-10'; m = addMonths(m, 1)) pay(d, 958.81, `${m}-05`);
  sync(d, today, S, true);
  const rs = rows(d, today);
  // les mois sans paiement (09/2024 à 08/2025) se cumulent jusqu'au premier mois payé, puis le reste dû suit chaque mois
  const oct = rs.find((r) => r.month === '2026-10')!;
  assert.ok(oct.carryIn > 0);
  const total = rs.reduce((s, r) => s + (r.loyer ? r.rent + r.charges : 0), 0);
  const paid = rs.reduce((s, r) => s + r.paid, 0);
  const debt = chargeViews(d.charges, d.allocations, today).reduce((s, v) => s + v.remaining, 0);
  assert.equal(Math.round(debt * 100), Math.round((total - paid) * 100), 'dette = dû − payé, comptée une fois');
  assert.equal(d.charges.filter((c) => c.kind === 'report').length, rs.filter((r) => r.month > '2024-09').length);
});

test('quittance : « Reste dû MM/AAAA réglé » sur une ligne distincte, sans le qualifier de rappel de charges', async () => {
  const { receiptLines } = await import('../supabase/functions/_shared/receiptPdf.ts');
  const l = receiptLines({ kind: 'quittance', number: 'Q-2026-0002', issued_on: '2026-09-06', period_start: '2026-09-01', period_end: '2026-09-30',
    rent_amount: 900, charges_amount: 100, paid_amount: 1400, payments: [], tenant_names: 'Léa Martin', landlord_name: 'D. G.', landlord_address: null,
    property_address: null, extra_lines: [{ label: 'Reste dû 08/2026 réglé', amount: 400 }] });
  assert.deepEqual(l.detail.map(([k]) => k), ['Loyer hors charges', 'Provision pour charges', 'Reste dû 08/2026 réglé', 'Total réglé']);
  assert.match(l.statement, /reste dû des mois précédents \(Reste dû 08\/2026 réglé\)/);
  assert.doesNotMatch(l.statement, /rappel de charges/);
});

// ---------- bail prolongé : le dernier mois coupé retrouve le mois entier (signalé le 09/11/2026) ----------
test('bail prolongé : période, échéance et prorata du mois coupé remis en conformité', () => {
  const l = lease({ start_date: '2025-09-01', end_date: '2027-04-01', rent_hc: 815.18, charges_amount: 150 });
  const cut = { kind: 'loyer' as const, period_start: '2026-04-01', period_end: '2026-04-01', due_date: '2026-04-01' };
  // montants au prorata d'un jour : recalculés pour le mois entier
  assert.deepEqual(periodFix(l, { ...cut, rent_amount: 27.17, charges_amount: 5 }), { period_end: '2026-04-30', due_date: '2026-04-05', rent_amount: 815.18, charges_amount: 150 });
  // montants saisis à la main : conservés
  assert.deepEqual(periodFix(l, { ...cut, rent_amount: 815.18, charges_amount: 150 }), { period_end: '2026-04-30', due_date: '2026-04-05' });
  // échéance changée à la main : conservée
  assert.deepEqual(periodFix(l, { ...cut, due_date: '2026-03-28', rent_amount: 815.18, charges_amount: 150 }), { period_end: '2026-04-30' });
  assert.equal(periodFix(l, { kind: 'loyer', period_start: '2026-05-01', period_end: '2026-05-31', due_date: '2026-05-05', rent_amount: 815.18, charges_amount: 150 }), null, 'mois conforme');
  assert.equal(periodFix(l, { kind: 'report', period_start: '2026-04-01', period_end: '2026-04-01', due_date: '2026-04-01', rent_amount: 6.37, charges_amount: 0 }), null, 'report : jamais touché');
  // bail écourté au 15/04 : mois entier coupé, prorata recalculé
  const short = lease({ start_date: '2025-09-01', end_date: '2026-04-15', rent_hc: 900, charges_amount: 100 });
  assert.deepEqual(periodFix(short, { kind: 'loyer', period_start: '2026-04-01', period_end: '2026-04-30', due_date: '2026-04-05', rent_amount: 900, charges_amount: 100 }), { period_end: '2026-04-15', rent_amount: 450, charges_amount: 50 });
});

test('bail prolongé : le cas du F3 Paris 19 (loyer révisé en avril, régularisé en mai) se solde à zéro', () => {
  const ended = lease({ start_date: '2025-09-01', end_date: '2026-04-01', rent_hc: 815.18, charges_amount: 150 });
  const d = db(ended, '2026-11-09');
  // loyer avant révision ; bail ensuite prolongé d'un an (lignes de mai à novembre créées par le générateur)
  for (const c of d.charges) if (c.period_start < '2026-04-01') c.rent_amount = 808.81;
  const l = { ...ended, end_date: '2027-04-01' };
  d.leases = [l];
  for (const c of planCharges(l, '2026-11-09').filter((x) => x.period_start >= '2026-05-01')) d.charges.push({ id: id('c'), user_id: 'u', version: 1, created_at: T, updated_at: T, lease_id: 'L1', kind: 'loyer', label: null, cancelled_at: null, ...c } as RentCharge);
  assert.equal(loyerOf(d, '2026-04').rent_amount, 27.17, 'avant correction : avril coupé au 01/04');
  for (const m of ['09', '10', '11', '12']) pay(d, 958.81, `2025-${m}-06`);
  for (const m of ['01', '02', '03', '04', '05']) pay(d, 958.81, `2026-${m}-06`);
  pay(d, 12.74, '2026-05-21');
  for (const m of ['06', '07', '08', '09', '10']) pay(d, 965.18, `2026-${m}-06`);
  sync(d, '2026-11-09');
  const apr = loyerOf(d, '2026-04');
  assert.deepEqual([apr.period_end, apr.due_date, apr.rent_amount, apr.charges_amount], ['2026-04-30', '2026-04-05', 815.18, 150]);
  assert.equal(row(d, '2026-11-09', '2026-04').status, 'reportee', 'avril : 6,37 € de révision non payés, reportés');
  assert.equal(row(d, '2026-11-09', '2026-05').status, 'reglee', 'mai : régularisation de 12,74 € (avril + mai)');
  for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) {
    const r = row(d, '2026-11-09', m);
    assert.equal(r.carryIn, 0, `${m} : aucune dette reportée`);
    assert.equal(r.status, 'reglee', m);
  }
});

test('bail prolongé : un mois coupé déjà quittancé reste figé', () => {
  const ended = lease({ start_date: '2025-09-01', end_date: '2026-04-01', rent_hc: 815.18, charges_amount: 150 });
  const d = db(ended, '2026-04-30');
  d.leases = [{ ...ended, end_date: '2027-04-01' }];
  const apr = loyerOf(d, '2026-04');
  d.receipts.push({ id: 'q1', charge_id: apr.id, kind: 'quittance', cancelled_at: null } as Receipt);
  const plan = ledgerPlan({ lease: d.leases[0]!, charges: d.charges, payments: d.payments, allocations: d.allocations, receipts: d.receipts, settings: S, today: '2026-04-30' });
  assert.ok(!plan.updateCharges.some((u) => u.charge.id === apr.id && 'period_end' in u.patch));
});

test('compteurs : Loyers et tableau de bord comptent pareil (échéance du jour, report, autre somme due)', () => {
  const c = (id: string, month: string, amount: number, o: object = {}) => ({ id, lease_id: 'L', kind: 'loyer', period_start: `${month}-01`, due_date: `${month}-05`, rent_amount: amount, charges_amount: 0, cancelled_at: null, carried_to: null, ...o }) as unknown as Db['charges'][number];
  const d = {
    leases: [{ id: 'L', start_date: '2026-09-01', end_date: null }], payments: [], receipts: [],
    charges: [c('s', '2026-09', 900), c('o', '2026-10', 900, { carried_to: 'r' }), c('r', '2026-11', 50, { kind: 'report' }), c('n', '2026-11', 900), c('d', '2026-12', 900)],
    allocations: [{ charge_id: 's', payment_id: 'x', amount: 900 }, { charge_id: 'o', payment_id: 'x', amount: 850 }],
  } as unknown as Db;
  const todo = (today: string) => ledgerTodo(rows(d, today), d.allocations, d.receipts, S);
  const dash = (today: string) => chargeViews(d.charges, d.allocations, today).filter((v) => v.overdue).reduce((s, v) => s + v.remaining, 0);
  assert.deepEqual(todo('2026-12-05').unpaid.map((r) => r.month), ['2026-11'], 'échéance du jour pas encore en retard, mois reporté non compté');
  assert.equal(todo('2026-12-05').unpaidSum, 950);
  assert.equal(row(d, '2026-12-05', '2026-12').status, 'a_venir');
  assert.equal(row(d, '2026-12-06', '2026-12').status, 'impayee');
  for (const day of ['2026-11-05', '2026-11-06', '2026-12-05', '2026-12-06', '2027-02-01']) assert.equal(todo(day).unpaidSum, dash(day), day);
  assert.deepEqual(todo('2026-12-06').toReceipt.map((r) => r.month), ['2026-09'], 'seul le mois intégralement réglé');
  assert.equal(ledgerTodo(rows(d, '2026-12-06'), d.allocations, d.receipts, { ...S, receiptsFrom: '2026-10' }).toReceipt.length, 0, 'mois écartés dans les réglages');
});

test('logement acheté occupé : lignes antérieures à l’achat retirées, sauf mois payés ou quittancés', () => {
  const today = '2026-10-10';
  const d = db(lease(), today); // bail depuis le 01/07, achat le 12/09 : premier mois plein en octobre
  pay(d, 600, '2026-07-04');
  sync(d, today);
  const input = (acquiredAt: string | null) => ({ lease: d.leases[0]!, charges: d.charges, payments: d.payments, allocations: d.allocations, receipts: d.receipts, settings: S, today, acquiredAt });
  for (let i = 0; i < 2; i++) apply(d, ledgerPlan(input('2026-09-12')));
  assert.ok(emptyPlan(ledgerPlan(input('2026-09-12'))), 'plan stable');
  assert.deepEqual(d.charges.filter((c) => c.kind === 'loyer').map((c) => c.period_start.slice(0, 7)).sort(), ['2026-07', '2026-10'], 'juillet payé en partie : conservé');
  assert.ok(!d.charges.some((c) => c.kind === 'report'), 'aucune dette d’avant l’achat reportée');
  assert.equal(row(d, today, '2026-10').due, 1000);
  assert.equal(d.payments.length, 1, 'paiement conservé');
});

test('mois de l’achat au prorata : ni report, ni impayé, ni quittance ; paiement enregistrable', () => {
  const today = '2026-11-10';
  const d = db(lease({ start_date: '2026-10-01' }), today);
  const l = lease({ start_date: '2020-01-01' });
  d.leases = [l];
  d.charges.unshift({ ...d.charges[0]!, id: 'pro', period_start: '2026-09-12', period_end: '2026-09-30', due_date: '2026-09-12', rent_amount: 570, charges_amount: 63.33, purchase_prorata: true });
  const run = () => { for (let i = 0; i < 2; i++) apply(d, ledgerPlan({ lease: l, charges: d.charges, payments: d.payments, allocations: d.allocations, receipts: d.receipts, settings: S, today, acquiredAt: '2026-09-12' })); };
  run();
  const sept = () => row(d, today, '2026-09');
  assert.ok(d.charges.some((c) => c.id === 'pro'), 'ligne conservée');
  assert.deepEqual([sept().status, sept().overdueRest, sept().carriedOut], ['a_venir', 0, 0]);
  assert.equal(row(d, today, '2026-10').carryIn, 0, 'rien n’est reporté sur le premier mois plein');
  assert.ok(!ledgerTodo(rows(d, today), d.allocations, d.receipts, S).unpaid.some((r) => r.month === '2026-09'));
  pay(d, 633.33, '2026-09-12');
  run();
  assert.equal(sept().status, 'reglee');
  assert.equal(monthQuittance(sept(), d.allocations, d.receipts), null, 'pas de quittance');
});
