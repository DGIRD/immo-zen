import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { bankDossierDoc, debtRatio, dossierStrengths, requiredDocuments } from '../src/domain/bankDossier.ts';
import { buildBankDossierPdf } from '../src/domain/bankDossierPdf.ts';
import { DEFAULT_INPUTS, simulate } from '../src/domain/simulator.ts';

const inputs = { ...DEFAULT_INPUTS, askingPrice: 250000, price: 240000, surface: 60, monthlyRent: 1200, rentMode: 'manuel' as const, downPayment: 30000, interestRate: 3.5, loanYears: 20, insuranceRate: 0.3 };

test('taux d’endettement : loyers retenus à 70 %, mensualités assurance comprise', () => {
  const d = debtRatio({ income: 5000, currentLoans: 900, currentRents: 1000 }, 1300, 1200)!;
  assert.equal(d.incomeRetained, 5000 + 0.7 * 2200);
  assert.equal(d.debt, 2200);
  assert.equal(d.after, Math.round((2200 / 6540) * 10000) / 100);
  assert.equal(d.before, Math.round((900 / 5700) * 10000) / 100);
  assert.equal(debtRatio({}, 1300, 1200), null, 'sans revenus, pas de calcul');
});

test('dossier de financement : sections, plan de financement équilibré, PDF généré', async () => {
  const out = simulate(inputs);
  assert.ok(out.ok);
  const r = out.result;
  const doc = bankDossierDoc({ property: { title: 'T3 Vincennes', city: 'Vincennes', zip: '94300', property_type: 'appartement', rooms: 3, dpe: 'C', furnished: true },
    inputs, result: r, borrower: { names: 'David Girardeau', income: 5000, currentLoans: 900 }, editedOn: '2026-11-13' });
  const titles = doc.sections.map((s) => s.title);
  assert.deepEqual(titles, ['Points forts du dossier', 'Emprunteur', 'Le bien', 'Plan de financement', 'Prêt demandé', 'Rentabilité locative (année pleine, avant impôt)', 'Pièces justificatives', 'Tableau d’amortissement annuel', 'Avertissement']);
  assert.match(doc.cover.label, /particulier/);
  const plan = doc.sections.find((s) => s.title === 'Plan de financement')!;
  const tables = plan.blocks.filter((b) => b.t === 'table') as { rows: string[][] }[];
  assert.equal(tables[0]!.rows.at(-1)![1], tables[1]!.rows.at(-1)![1], 'emplois = ressources');
  const sans = bankDossierDoc({ property: { title: 'T3' }, inputs, result: r, editedOn: '2026-11-13', withSchedule: false, withDocuments: false });
  assert.ok(!sans.sections.some((s) => s.title === 'Emprunteur' || s.title.startsWith('Tableau') || s.title === 'Pièces justificatives'));
  // page de garde : chiffres clés et financement
  assert.equal(doc.cover.kpis.length, 9);
  assert.equal(doc.cover.kpis.find((k) => k.label === 'Endettement après projet')?.tone, doc.cover.debt!.after > 35 ? 'neg' : 'pos');
  assert.equal(doc.cover.financing.equity + doc.cover.financing.loan, r.equity + r.loanAmount);
  const bytes = await buildBankDossierPdf({ PDFDocument, StandardFonts, rgb } as never, doc);
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 2);
});

test('taux d’endettement : désactivable, méthode différentielle', () => {
  const base = { income: 4000, currentLoans: 1500, currentRents: 1200, rentalLoans: 1000 };
  assert.equal(debtRatio({ ...base, rentMode: 'aucun' }, 900, 1000), null, 'désactivé : aucun calcul');
  const d = debtRatio({ ...base, rentMode: 'differentiel' }, 900, 1000)!;
  // avant : différentiel 1200 − 1000 = +200 ; autres crédits 500
  assert.equal(d.diffBefore, 200); assert.equal(d.otherLoans, 500);
  assert.equal(d.incomeBefore, 4200); assert.equal(d.debtBefore, 500);
  // après : 2200 − 1900 = +300
  assert.equal(d.diffAfter, 300); assert.equal(d.incomeRetained, 4300); assert.equal(d.debt, 500);
  assert.equal(d.after, Math.round((500 / 4300) * 10000) / 100);
  // différentiel négatif : ajouté aux charges
  const n = debtRatio({ ...base, rentMode: 'differentiel' }, 1600, 900)!;
  assert.equal(n.diffAfter, -500); assert.equal(n.incomeRetained, 4000); assert.equal(n.debt, 1000);
});

test('dossier particulier sans taux d’endettement : ni ratio ni pondération dans le PDF', () => {
  const out = simulate(inputs); assert.ok(out.ok);
  const doc = bankDossierDoc({ property: { title: 'T3' }, inputs, result: out.result, borrower: { names: 'Alex Exemple', income: 5000, currentLoans: 900, currentRents: 800, rentMode: 'aucun' }, editedOn: '2026-11-30' });
  const all = JSON.stringify(doc);
  assert.doesNotMatch(all, /Taux d’endettement|Endettement après projet|loyers à 70|pondér/);
  assert.match(all, /Loyers déjà perçus/);
  assert.equal(doc.cover.debt, null);
  const diff = bankDossierDoc({ property: { title: 'T3' }, inputs, result: out.result, borrower: { names: 'Alex Exemple', income: 5000, currentLoans: 900, currentRents: 800, rentalLoans: 600, rentMode: 'differentiel' }, editedOn: '2026-11-30' });
  assert.match(JSON.stringify(diff), /méthode différentielle/);
  assert.doesNotMatch(JSON.stringify(diff), /loyers à 70/);
});

test('points forts et pièces justificatives selon le dossier', () => {
  const out = simulate(inputs); assert.ok(out.ok);
  const borrower = { names: 'Alex Exemple', income: 6000, savings: 80000, savingsAfter: 50000, rentMode: 'ponderation' as const,
    people: [{ name: 'Alex Exemple', age: 39, job: 'Ingénieur', contract: 'Fonctionnaire ou agent statutaire depuis 2012', income: 6000 }] };
  const st = dossierStrengths({ property: { title: 'T3', estimate_median: 300000 }, inputs, result: out.result, borrower });
  assert.ok(st.some((x) => x.startsWith('Revenus stables')));
  assert.ok(st.some((x) => x.startsWith('Achat sous le prix du marché')));
  assert.ok(st.some((x) => x.startsWith('Épargne de précaution')));
  const perso = requiredDocuments('particulier', { works: true });
  assert.deepEqual(perso.map((g) => g.title), ['Emprunteur', 'Projet']);
  assert.ok(perso[1]!.items.some((x) => /travaux/.test(x)));
  const sci = requiredDocuments('societe');
  assert.deepEqual(sci.map((g) => g.title), ['Société emprunteuse', 'Caution personnelle', 'Projet']);
  assert.ok(sci[0]!.items.some((x) => /Kbis/.test(x)));
});

test('page de garde : accord au féminin pour une maison, sigle du contrat conservé', () => {
  const out = simulate(inputs);
  assert.ok(out.ok);
  const maison = bankDossierDoc({ property: { title: 'Maison', city: 'Antony', property_type: 'maison', rooms: 5, furnished: true }, inputs, result: out.result, editedOn: '2026-12-16' });
  assert.match(maison.cover.pitch[0]!, /^Acquisition d’une maison de 5 pièces .*, destinée à la location meublée\.$/);
  const appart = bankDossierDoc({ property: { title: 'T3', property_type: 'appartement', furnished: false }, inputs, result: out.result, editedOn: '2026-12-16' });
  assert.match(appart.cover.pitch[0]!, /^Acquisition d’un appartement .*, destiné à la location nue\.$/);
  const borrower = { names: 'A et B', people: [
    { name: 'A', age: 40, job: 'Ingénieur', contract: 'CDI, 12 ans d’ancienneté', income: 4000 },
    { name: 'B', age: 38, job: 'Infirmière', contract: 'Fonctionnaire titulaire', income: 2800 },
  ] };
  const st = dossierStrengths({ property: { title: 'T3' }, inputs, result: out.result, borrower });
  assert.ok(st.some((s) => s.includes('CDI, 12 ans d’ancienneté (A) ; fonctionnaire titulaire (B)')), st.join('\n'));
});
