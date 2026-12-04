import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Lease } from '../src/data/types.ts';
import {
  applyTier, chosenQuote, deadlines, defaultMandate, gestionFee, investorKpis, listingFunnel, mandateErrors, mandateMonths, mandateReference,
  mandateTerm, payoutDeadline, requestApproval, scoreApplication, statementFor, statementSeries, vacancyDays, type Mandate,
} from '../src/domain/management.ts';

const mandate = (o: Partial<Mandate> = {}): Mandate => ({
  ...defaultMandate('P1', '2026-07-29'), id: 'M1', user_id: 'u', number: 1, registered_on: '2026-07-29', mandant_name: 'Jean Dupont',
  status: 'actif', version: 1, created_at: '', updated_at: '', mission_gli: true, ...o,
});
const lease = (o: Partial<Lease> = {}): Lease => ({
  user_id: 'u', version: 1, created_at: '', updated_at: '', id: 'L1', property_id: 'P1', label: null, furnished: true, start_date: '2026-09-16', end_date: null,
  rent_hc: 1000, charges_amount: 50, charges_mode: 'provision', deposit_amount: 2000, payment_day: 1, landlord_name: null, landlord_address: null,
  owner_confirmation_email: false, receipt_auto_send: false, reminder_enabled: false, reminder_delay_days: 10, notes: null, ...o,
});

test('honoraires de gestion : 4,9 % de l’encaissé, minimum 29,90 € par mois, rien sans encaissement', () => {
  const m = mandate();
  assert.equal(gestionFee(m, 1050), 51.45);
  assert.equal(gestionFee(m, 400), 29.9, 'minimum mensuel');
  assert.equal(gestionFee(m, 0), 0);
  assert.equal(gestionFee(m, 20), 20, 'jamais plus que l’encaissé');
  assert.equal(gestionFee(mandate({ mission_gestion: false }), 1050), 0);
});

test('relevé du mois : reproduit le versement observé chez Manda (1 050 € → 972,30 €)', () => {
  const m = mandate();
  const s = statementFor(m, '2026-10', {
    leases: [lease()],
    charges: [{ lease_id: 'L1', kind: 'loyer', period_start: '2026-10-01', due_date: '2026-10-01', rent_amount: 1000, charges_amount: 50, cancelled_at: null }],
    payments: [{ lease_id: 'L1', amount: 1050, paid_on: '2026-10-02' }],
    requests: [],
  });
  assert.equal(s.called, 1050);
  assert.equal(s.collected, 1050);
  assert.equal(s.fees, 77.7, 'gestion 51,45 + GLI 26,25');
  assert.equal(s.payout, 972.3);
});

test('relevé : honoraires de mise en location le mois d’entrée, travaux terminés à la charge du propriétaire', () => {
  const m = mandate();
  const s = statementFor(m, '2026-09', {
    leases: [lease()],
    charges: [],
    payments: [{ lease_id: 'L1', amount: 525, paid_on: '2026-09-16' }],
    requests: [
      { mandate_id: 'M1', status: 'terminee', final_cost: 120, closed_at: '2026-09-20T10:00:00Z', charged_to: 'proprietaire', title: 'Détecteur de fumée' },
      { mandate_id: 'M1', status: 'terminee', final_cost: 80, closed_at: '2026-09-21T10:00:00Z', charged_to: 'locataire', title: 'Joint' },
      { mandate_id: 'M1', status: 'en_cours', final_cost: 300, closed_at: null, charged_to: 'proprietaire', title: 'Peinture' },
    ],
  });
  assert.equal(s.lines.find((l) => l.kind === 'honoraires_location')?.amount, -840, '80 % de 1 050 €');
  assert.equal(s.works, 120);
  assert.equal(s.fees, round(29.9 + 13.13 + 840));
  assert.equal(s.payout, 0, 'rien à verser : honoraires de location supérieurs à l’encaissé');
  assert.equal(s.carryOut, round(29.9 + 13.13 + 840 + 120 - 525), 'solde débiteur reporté sur le mois suivant');
});

test('relevés successifs : le solde débiteur du mois d’entrée est repris sur le mois suivant', () => {
  const m = mandate();
  const input = { leases: [lease()], charges: [], requests: [], payments: [{ lease_id: 'L1', amount: 525, paid_on: '2026-09-16' }, { lease_id: 'L1', amount: 1050, paid_on: '2026-10-02' }, { lease_id: 'L1', amount: 1050, paid_on: '2026-11-03' }] };
  const [nov, oct, sep] = statementSeries(m, ['2026-09', '2026-10', '2026-11'], input);
  assert.equal(sep!.payout, 0);
  assert.equal(sep!.carryOut, round(29.9 + 13.13 + 840 - 525));
  assert.equal(oct!.lines.find((l) => l.kind === 'report')?.amount, -sep!.carryOut!);
  assert.equal(oct!.payout, round(972.3 - sep!.carryOut!));
  assert.equal(nov!.payout, 972.3, 'report soldé');
  assert.deepEqual(mandateMonths({ start_date: '2026-07-29', terminated_on: null }, '2026-11-10', 24, '2026-09-16'), ['2026-11', '2026-10', '2026-09'], 'à partir de l’entrée du premier locataire');
});
const round = (x: number) => Math.round(x * 100) / 100;

test('registre : référence, durée, reconduction limitée et date limite de dénonciation', () => {
  assert.equal(mandateReference({ number: 7, registered_on: '2026-07-29' }), 'M2026-0007');
  const m = mandate({ start_date: '2026-07-29', duration_months: 12, notice_months: 3, max_renewals: 2 });
  const t = mandateTerm(m, '2026-12-05');
  assert.deepEqual([t.periodEnd, t.renewals, t.noticeDeadline, t.lastPeriod], ['2027-07-28', 0, '2027-04-28', false]);
  const t3 = mandateTerm(m, '2029-01-10');
  assert.deepEqual([t3.periodEnd, t3.renewals, t3.lastPeriod, t3.expired], ['2029-07-28', 2, true, false]);
  assert.equal(mandateTerm(m, '2029-08-01').expired, true, 'au-delà des reconductions prévues');
  assert.equal(mandateTerm({ ...m, tacit_renewal: false }, '2027-08-01').expired, true);
});

test('saisie du mandat : contrôles et grille premium', () => {
  const base = defaultMandate('P1', '2026-12-05');
  assert.ok(mandateErrors(base).mandant_name);
  assert.ok(mandateErrors({ ...base, mandant_name: 'X', mandant_company_id: '123' }).mandant_company_id);
  assert.ok(mandateErrors({ ...base, mandant_name: 'X', status: 'resilie' }).terminated_on);
  assert.deepEqual(mandateErrors({ ...base, mandant_name: 'X' }), {});
  const p = applyTier(base, 'premium');
  assert.deepEqual([p.fee_gestion_pct, p.fee_gestion_min, p.fee_location_pct], [0.069, 34.9, 1]);
});

test('mois du mandat, date de versement en jours ouvrés', () => {
  assert.deepEqual(mandateMonths({ start_date: '2026-09-16', terminated_on: null }, '2026-12-05'), ['2026-12', '2026-11', '2026-10', '2026-09']);
  assert.equal(payoutDeadline('2026-10', 5), '2026-11-06', '31/10 samedi → 5 jours ouvrés : 2, 3, 4, 5, 6 novembre');
});

test('vacance locative et indicateurs d’investisseur', () => {
  assert.equal(vacancyDays([lease()], '2026-09-01', '2026-09-30'), 15);
  const k = investorKpis({ acquisition_cost: 300000, property_tax_annual: 900, copro_charges_annual: 1200, pno_annual: 150, other_charges_annual: 0, loan_monthly_payment: 900, loan_insurance_monthly: 30 },
    mandate({ start_date: '2026-07-29' }), [lease()], '2026-12-05');
  assert.equal(k.rentCc, 1050);
  assert.equal(k.grossYield, 0.04);
  assert.equal(k.annualFees, round(77.7 * 12));
  assert.equal(k.monthlyCashflow, round(1050 - 77.7 - 2250 / 12 - 930));
  assert.equal(k.vacancyDays, 49, 'du 29/07 au 15/09');
});

test('échéances : mandat, révision IRL, assurance, congé du bail meublé, DPE, versements en retard', () => {
  const m = mandate({ start_date: '2026-07-29', listing_published_on: '2026-08-27' });
  const list = deadlines(m, { dpe: 'F' }, [lease({ irl_enabled: true, contract: { kind: 'meuble' } })], [{ month: '2026-10-01', status: 'verse' }], '2026-12-05');
  const kinds = new Set(list.map((d) => d.kind));
  assert.ok(kinds.has('mandat') && kinds.has('assurance') && kinds.has('bail') && kinds.has('charges') && kinds.has('versement'));
  assert.ok(!kinds.has('irl'), 'pas de révision pour un DPE F (gel des loyers)');
  assert.ok(!kinds.has('dpe'), 'interdiction du DPE F en 2028 : au-delà de l’horizon d’un an');
  assert.equal(list.find((d) => d.kind === 'bail')?.date, '2027-06-15', 'meublé : échéance au 15/09/2027, congé 3 mois avant');
  const versements = list.filter((d) => d.kind === 'versement').map((d) => d.label);
  assert.equal(versements.length, 2, 'septembre et novembre à verser (octobre déjà versé, rien avant l’entrée du locataire)');
  assert.ok(list.every((a, i) => i === 0 || list[i - 1]!.date <= a.date), 'triées par date');
  const g = deadlines(m, { dpe: 'G' }, [], [], '2026-12-05');
  assert.ok(g.some((d) => d.kind === 'dpe' && d.overdue), 'DPE G : interdit depuis le 01/01/2025');
});

test('candidatures : grille transparente et entonnoir', () => {
  const s = scoreApplication({ monthly_income: 4500, guarantee: 'aucune', guarantor_income: 0, documents_complete: true }, 1050);
  assert.equal(s.level, 'correct');
  assert.equal(s.eligible, true);
  assert.ok(s.reasons[0]!.startsWith('Taux d’effort 23,33 %'));
  assert.equal(scoreApplication({ monthly_income: 2000, guarantee: 'visale', guarantor_income: 0, documents_complete: true }, 1050).level, 'correct');
  assert.equal(scoreApplication({ monthly_income: 4000, guarantee: 'garant', guarantor_income: 3500, documents_complete: true }, 1050).level, 'solide');
  assert.equal(scoreApplication({ monthly_income: 2000, guarantee: 'aucune', guarantor_income: 0, documents_complete: true }, 1050).eligible, false);
  assert.equal(scoreApplication({ monthly_income: 9000, guarantee: 'gli', guarantor_income: 0, documents_complete: false }, 1050).eligible, false, 'dossier incomplet');
  assert.deepEqual(listingFunnel({ listing_views: 2232 }, [{ status: 'refusee' }, { status: 'refusee' }, { status: 'prevalidee' }, { status: 'retenue' }]),
    { views: 2232, received: 4, incomplete: 0, refused: 2, prevalidated: 1, retained: 1 });
});

test('demandes : devis retenu et circuit de validation selon le seuil du mandat', () => {
  assert.equal(chosenQuote([{ supplier: 'A', amount: 300 }, { supplier: 'B', amount: 180 }])?.supplier, 'B', 'le moins cher par défaut');
  assert.equal(chosenQuote([{ supplier: 'A', amount: 300, chosen: true }, { supplier: 'B', amount: 180 }])?.supplier, 'A', 'devis coché');
  const m = mandate();
  assert.equal(requestApproval({ quotes: [{ supplier: 'A', amount: 250 }], urgency: 'normale', charged_to: 'proprietaire' }, m).route, 'auto');
  assert.equal(requestApproval({ quotes: [{ supplier: 'A', amount: 900 }], urgency: 'normale', charged_to: 'proprietaire' }, m).route, 'proprietaire');
  assert.equal(requestApproval({ quotes: [], urgency: 'urgente', charged_to: 'proprietaire' }, m).route, 'sans_devis');
  assert.equal(requestApproval({ quotes: [], urgency: 'normale', charged_to: 'locataire' }, m).route, 'locataire');
});

test('documents : mandat sans champ à compléter et relevé de gestion, rendus en PDF', async () => {
  const pdfLib = await import('pdf-lib');
  const { buildDocPdf } = await import('../src/domain/docPdf.ts');
  const { AGENCY_PENDING, mandateDoc, statementDoc } = await import('../src/domain/managementDoc.ts');
  const m = mandate({ max_renewals: 2 });
  const p = { title: 'T2 Boucry', address: '17 rue Boucry', zip: '75018', city: 'Paris', surface: 30, rooms: 2, property_type: 'appartement' as const, furnished: true, estimated_rent: 1050 };
  const doc = mandateDoc(m, p, AGENCY_PENDING, '2026-12-05');
  const text = JSON.stringify(doc);
  assert.ok(!/\[préciser|\[mois\]|\.\.\./i.test(text), 'aucun champ laissé à compléter');
  assert.ok(text.includes('2 fois au plus') && text.includes('M2026-0001') && text.includes('60 jours'));
  assert.ok(text.includes('réutilisées gratuitement par le mandant'), 'photos réutilisables par le propriétaire');
  const bytes = await buildDocPdf(pdfLib as never, doc);
  assert.ok(bytes.length > 2000);
  const s = statementFor(m, '2026-10', { leases: [lease()], charges: [], payments: [{ lease_id: 'L1', amount: 1050, paid_on: '2026-10-02' }], requests: [] });
  const rel = await buildDocPdf(pdfLib as never, statementDoc(m, p, s, AGENCY_PENDING));
  assert.ok(rel.length > 1500);
});
