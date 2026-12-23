/** Accueil : choses à faire et action mise en avant ; saisie essentielle ; administration « À traiter ». */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Lease, Property, RentCharge } from '../src/data/types.ts';
import type { Incident, Lead, Purchase } from '../src/data/platform.ts';
import { unansweredBy, type SciDossierRow } from '../src/data/sciDossiers.ts';
import { homeActions, homeTitle, type HomeInput } from '../src/domain/home.ts';
import { adminTodos, isSpamLead, marketDue } from '../src/domain/adminInbox.ts';
import { USURY_2026_Q4 } from '../src/domain/loanRates.ts';
import { autoTitle } from '../src/domain/property.ts';
import { breakEvenPrice, DEFAULT_INPUTS, simulate } from '../src/domain/simulator.ts';

const T = '2026-01-01T00:00:00Z';
const base = { user_id: 'u', version: 1, created_at: T, updated_at: T };
const property = (p: Partial<Property>) => ({ ...base, id: 'P1', title: 'T2 des Lilas', status: 'acquis', property_type: 'appartement', vigilance: [], ...p }) as Property;
const lease = { ...base, id: 'L1', property_id: 'P1', start_date: '2026-01-01', end_date: null, rent_hc: 700, charges_amount: 26, payment_day: 5, irl_enabled: false } as unknown as Lease;
const charge = (month: string) => ({ ...base, id: `c${month}`, lease_id: 'L1', kind: 'loyer', period_start: `${month}-01`, period_end: `${month}-28`, due_date: `${month}-05`, rent_amount: 700, charges_amount: 26, label: null, cancelled_at: null }) as RentCharge;
const input = (p: Partial<HomeInput> = {}): HomeInput => ({
  properties: [property({})], leases: [lease], charges: [], payments: [], allocations: [], receipts: [], reminders: [], tasks: [], contacts: [],
  leaseTenants: [{ lease_id: 'L1', tenant_id: 'T1', user_id: 'u', left_on: null, created_at: T }], tenants: [{ ...base, id: 'T1', first_name: 'Léa', last_name: 'Martin', email: null, phone: null, notes: null, archived_at: null }], ...p,
} as unknown as HomeInput);

test('accueil : le loyer en retard passe devant, une ligne par bail', () => {
  const d = input({ charges: [charge('2026-11'), charge('2026-12')],
    properties: [property({}), property({ id: 'P2', title: 'T3 Tilleuls', status: 'visite_programmee', visit_at: '2026-12-24T13:00:00Z' })],
    contacts: [{ id: 'C1', name: 'Agence', archived_at: null, next_follow_up: '2026-12-01' }] });
  const a = homeActions(d, '2026-12-23');
  assert.deepEqual(a.map((x) => x.kind), ['loyer', 'visite', 'relance']);
  assert.equal(a[0]!.title, '2 loyers de Léa Martin sont en retard');
  assert.deepEqual(a[0]!.pay, { leaseId: 'L1', month: '2026-11' });
  assert.match(a[1]!.detail, /^Demain/);
  const one = homeActions(input({ charges: [charge('2026-12')] }), '2026-12-23')[0]!;
  assert.equal(one.title, 'Le loyer de Léa Martin est attendu depuis 18 jours');
  // un loyer dû aujourd'hui n'est pas encore en retard
  assert.equal(homeActions(input({ charges: [charge('2026-12')] }), '2026-12-05').length, 0);
});
test('accueil : visite lointaine après les relances, rien à faire', () => {
  const far = homeActions(input({ properties: [property({ id: 'P2', status: 'visite_programmee', visit_at: '2026-12-29T13:00:00Z' })], leases: [], contacts: [{ id: 'C1', name: 'Agence', archived_at: null, next_follow_up: '2026-12-01' }] }), '2026-12-23');
  assert.deepEqual(far.map((x) => x.kind), ['relance', 'visite']);
  assert.deepEqual(homeActions(input(), '2026-12-23'), []);
  assert.equal(homeTitle(0), 'Bonjour, rien d’urgent');
  assert.equal(homeTitle(1), 'Bonjour, une chose à faire');
  assert.equal(homeTitle(4), 'Bonjour, 4 choses à faire');
});

test('saisie essentielle : titre proposé et prix d’équilibre', () => {
  assert.equal(autoTitle({ property_type: 'maison', surface: 92.5, city: 'Tours' }), 'Maison 92,5 m², Tours');
  assert.equal(autoTitle({ surface: 40 }), null);
  const i = { ...DEFAULT_INPUTS, priceMode: 'honoraires_inclus' as const, agencyFees: 0, askingPrice: 168000, price: 168000, surface: 62, rentMode: 'manuel' as const, monthlyRent: 820 };
  const p = breakEvenPrice(i)!;
  assert.ok(p > 50000 && p < 168000, String(p));
  const at = simulate({ ...i, price: p }), above = simulate({ ...i, price: p + 2000 });
  assert.ok(at.ok && at.result.cashflowMonthlyYear1 >= 0);
  assert.ok(above.ok && above.result.cashflowMonthlyYear1 < 0);
  assert.equal(breakEvenPrice({ ...i, price: p }), null, 'déjà à l’équilibre');
  assert.equal(breakEvenPrice({ ...i, monthlyRent: 0 }), null, 'sans loyer');
});

test('administration : ce qui attend une action, le plus urgent d’abord', () => {
  const lead = (p: Partial<Lead>) => ({ id: 'l1', name: 'Jean', email: 'j@example.test', phone: null, source: 'Site', status: 'nouveau', notes: null, next_follow_up: null, version: 1, created_at: '2026-12-20T00:00:00Z', updated_at: T, ...p }) as Lead;
  const row = (p: Partial<SciDossierRow>) => ({ id: 'd1', user_id: 'u', name: 'SCI A', data: {}, pieces: {}, status: 'envoye', events: [], siren: null, submitted_at: '2026-12-21T00:00:00Z', updated_at: T, ...p }) as SciDossierRow;
  const inc = (p: Partial<Incident>) => ({ kind: 'email', at: '2026-12-22T00:00:00Z', status: 'echec', detail: 'x', user_id: null, ref: 'r1', handled_at: null, ...p }) as Incident;
  const bilan = { id: 'b1', user_id: 'u', kind: 'bilan_structuration', amount_cents: 29000, note: null, used_at: null, used_for: null, created_at: '2026-12-19T00:00:00Z' } as Purchase;
  const t = adminTodos({
    leads: [lead({}), lead({ id: 'l2', status: 'spam' }), lead({ id: 'l3', status: 'perdu', source: 'Site (indésirable) – Autre' }), lead({ id: 'l4', status: 'contacte', next_follow_up: '2026-12-22' })],
    dossiers: [row({}), row({ id: 'd2', status: 'depose' }), row({ id: 'd3', status: 'brouillon', unanswered: '2026-12-22T10:00:00Z' })],
    purchases: [bilan, { ...bilan, id: 'b2', used_at: T }, { ...bilan, id: 'b3', kind: 'creation_sci' }],
    incidents: [inc({}), inc({ ref: 'r2', handled_at: T }), inc({ ref: 'r3', status: 'a_envoyer' })],
    market: { usury: USURY_2026_Q4, benchmarks: [], caps: [] }, emailOf: () => 'client@example.test',
  }, '2026-12-23');
  assert.deepEqual(t.map((x) => x.key), ['bilan:b1', 'dossier:d1', 'message:d3', 'prospect:l1', 'prospect:l4', 'incident:email:r1', 'marche:Taux d’usure']);
  assert.ok(isSpamLead({ status: 'perdu', source: 'Site (indésirable)' }));
});
test('données de marché : à jour, bientôt, périmé', () => {
  const m = (today: string) => marketDue({ usury: USURY_2026_Q4, benchmarks: [], caps: [] }, today)[0]!;
  assert.deepEqual(m('2026-11-02'), { label: 'Taux d’usure', before: '2027-01-01', due: false, late: false });
  assert.deepEqual([m('2026-12-23').due, m('2026-12-23').late], [true, false]);
  assert.equal(m('2027-01-01').late, true);
});
test('dossier SCI : message du client sans réponse', () => {
  const m = (dossier_id: string, author: 'client' | 'immozen', created_at: string) => ({ dossier_id, author, created_at });
  assert.deepEqual([...unansweredBy([m('a', 'client', '3'), m('b', 'immozen', '2'), m('b', 'client', '1')])], [['a', '3']]);
});
