import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { bankDossierDoc } from '../src/domain/bankDossier.ts';
import { buildBankDossierPdf } from '../src/domain/bankDossierPdf.ts';
import { breakEvenOccupancy, corporateTax, debtServiceCoverage, sciIsProjection } from '../src/domain/sciIs.ts';
import { companyFromProfile } from '../src/domain/personalInfo.ts';
import { DEFAULT_INPUTS, simulate } from '../src/domain/simulator.ts';

const inputs = { ...DEFAULT_INPUTS, askingPrice: 200000, price: 200000, surface: 50, works: 20000, monthlyRent: 1300, rentMode: 'manuel' as const, downPayment: 20000, interestRate: 3.5, loanYears: 20 };

test('impôt sur les sociétés : 15 % puis 25 %', () => {
  assert.equal(corporateTax(-5000), 0);
  assert.equal(corporateTax(10000), 1500);
  assert.equal(corporateTax(52500), 42500 * 0.15 + 10000 * 0.25);
});

test('projection SCI à l’IS : déficit de la 1re année (frais), amortissements, cash-flow après IS', () => {
  const out = simulate(inputs); assert.ok(out.ok); const r = out.result;
  const p = sciIsProjection(inputs, r);
  assert.equal(p.length, 10);
  const y1 = p[0]!;
  assert.ok(y1.fees > 0 && y1.fees === Math.round((r.notaryFees + r.agencyFees + r.financingFees) * 100) / 100);
  const building = r.netPrice * 0.85 / 30, works = 20000 / 10;
  assert.ok(Math.abs(y1.depreciation - (building + works)) < 0.02);
  assert.ok(y1.result < 0 && y1.tax === 0 && y1.carryForward > 0, 'frais d’acquisition : déficit reporté');
  assert.equal(y1.cashflowBeforeTax, Math.round((y1.rent - y1.charges - y1.interest - y1.insurance - y1.principal) * 100) / 100);
  // le déficit reporté est imputé avant tout impôt
  const firstTax = p.findIndex((y) => y.tax > 0);
  if (firstTax > 0) assert.equal(p[firstTax - 1]!.carryForward >= 0, true);
  for (const y of p) assert.equal(y.cashflowAfterTax, Math.round((y.cashflowBeforeTax - y.tax) * 100) / 100);
  const dscr = debtServiceCoverage(r)!;
  assert.equal(dscr, Math.round((r.annualNetOperatingIncome / (r.monthlyPaymentWithInsurance * 12)) * 100) / 100);
  assert.ok(breakEvenOccupancy(r)! > 0);
});

test('dossier banque en mode société : cash-flow en tête, caution, pas de taux d’endettement', async () => {
  const out = simulate(inputs); assert.ok(out.ok);
  const company = companyFromProfile({ company: { name: 'Exemple Invest', capital: 1000, partners: 'Holding Exemple 99 %, Alex Exemple 1 %', partners_detail: 'Holding : 40 000 € de trésorerie', blocked_account: true, guarantees: ['ppd'] } })!;
  assert.equal(company.blockedAccount, true); assert.deepEqual(company.guarantees, ['ppd']);
  assert.equal(company.form, 'SCI');
  assert.equal(companyFromProfile({ company: { name: ' ' } }), null);
  const borrower = { names: 'Alex Exemple', income: 5000, currentLoans: 2500, currentRents: 1000 };
  const doc = bankDossierDoc({ property: { title: 'T2 Lille' }, inputs, result: out.result, borrower, editedOn: '2026-11-29', company });
  const titles = doc.sections.map((s) => s.title);
  assert.equal(titles[0], 'Points forts du dossier');
  assert.equal(titles[1], 'Cash-flow prévisionnel de la société');
  assert.equal(titles[2], 'Société emprunteuse et associés');
  assert.ok(titles.indexOf('Garanties proposées') < titles.indexOf('Caution personnelle'));
  assert.ok(titles.includes('Pièces justificatives'));
  assert.match(all0(doc), /Privilège de prêteur de deniers/);
  assert.match(all0(doc), /compte courant d’associé, bloqué|Blocage des comptes courants/);
  assert.match(all0(doc), /40 000 € de trésorerie/);
  const all = JSON.stringify(doc);
  assert.doesNotMatch(all, /Taux d’endettement|Endettement après projet/);
  assert.match(all, /caution personnelle et solidaire/);
  assert.equal(doc.cover.debt, null);
  assert.ok(doc.cover.kpis.some((k) => k.label === 'Cash-flow après IS'));
  assert.ok(doc.cover.kpis.some((k) => k.label === 'Couverture de la dette'));
  assert.match(doc.cover.label, /SCI à l’IS/);
  const bytes = await buildBankDossierPdf({ PDFDocument, StandardFonts, rgb } as never, doc);
  assert.ok((await PDFDocument.load(bytes)).getPageCount() >= 2);
  if (process.env.DOSSIER_OUT) writeFileSync(process.env.DOSSIER_OUT, bytes);
  // dossier particulier : taux d'endettement (loyers pondérés par défaut dans le moteur)
  const perso = bankDossierDoc({ property: { title: 'T2 Lille' }, inputs, result: out.result, borrower, editedOn: '2026-11-29' });
  assert.match(JSON.stringify(perso), /Taux d’endettement/);
  // caution : situation actuelle seulement, si une méthode est choisie
  const caution = bankDossierDoc({ property: { title: 'T2 Lille' }, inputs, result: out.result, borrower: { ...borrower, rentMode: 'ponderation' }, editedOn: '2026-11-29', company });
  const t = caution.sections.find((x) => x.title === 'Caution personnelle')!.blocks.find((x) => x.t === 'table' && x.head[0]!.startsWith('Endettement')) as { head: string[] };
  assert.deepEqual(t.head, ['Endettement de la caution', 'Aujourd’hui']);
});

function all0(d: unknown) { return JSON.stringify(d); }
