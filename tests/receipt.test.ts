import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessReceiptCategory, matchProperty, mergeReceipt, parseReceiptText, receiptAmount, receiptDates, receiptScore, RECEIPT_AI_SCHEMA, sanitizeReceipt } from '../supabase/functions/_shared/receipt.ts';
import { batchDuplicates, rowProblem } from '../src/pages/rental/ReceiptImport.tsx';

test('montants des justificatifs', () => {
  assert.equal(receiptAmount('1 234,56 €'), 1234.56);
  assert.equal(receiptAmount('1.234,56'), 1234.56);
  assert.equal(receiptAmount('1,234.56'), 1234.56);
  assert.equal(receiptAmount('45.9'), 45.9);
  assert.equal(receiptAmount('n/a'), null);
});

test('dates : formats numériques et en toutes lettres, dates impossibles écartées', () => {
  assert.deepEqual(receiptDates('le 03/12/2026 puis 2026-12-15 et 1er janvier 2027').map((d) => d.date), ['2026-12-03', '2026-12-15', '2027-01-01']);
  assert.deepEqual(receiptDates('31/02/2026 12.11.26').map((d) => d.date), ['2026-11-12']);
});

test('ticket de caisse de bricolage : total TTC, date, enseigne, catégorie, payé', () => {
  const text = `LEROY MERLIN
Ivry-sur-Seine 94200
Ticket 0042 Caisse 12
Date : 14/12/2026 10:32
SILICONE BLANC 2 x 8,90 17,80
JOINT ROBINET 3,45
TOTAL TTC 21,25 €
dont TVA 20% 3,54
CB 21,25
Merci de votre visite`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 21.25);
  assert.equal(r.vat, 3.54);
  assert.equal(r.date, '2026-12-14');
  assert.equal(r.supplier, 'LEROY MERLIN');
  assert.equal(r.category, 'entretien');
  assert.equal(r.paid, true);
  assert.ok(receiptScore(r) >= 5);
});

test('facture : le net à payer prime sur le total HT, échéance → à payer', () => {
  const text = `Plomberie Martin SARL
12 rue des Lilas 94120 Fontenay-sous-Bois
FACTURE N° 2026-118
Date de la facture : 05/12/2026
Intervention : 98 rue Pasteur, 94120 Fontenay-sous-Bois
Total HT 250,00
TVA 10 % 25,00
Total TTC 275,00
Net à payer 275,00 €
À régler avant le 05/01/2027`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 275);
  assert.equal(r.date, '2026-12-05');
  assert.equal(r.due_date, '2027-01-05');
  assert.equal(r.paid, false);
  assert.equal(r.supplier, 'Plomberie Martin SARL');
  assert.equal(r.category, 'entretien');
});

test('catégories reconnues par mots-clés', () => {
  assert.equal(guessReceiptCategory('Avis de taxe foncière 2026'), 'taxe_fonciere');
  assert.equal(guessReceiptCategory('Appel de fonds – Syndic Casteele'), 'copropriete');
  assert.equal(guessReceiptCategory('IKEA Thiais – canapé'), 'mobilier');
  assert.equal(guessReceiptCategory('MAIF – assurance propriétaire non occupant'), 'assurance');
  assert.equal(guessReceiptCategory('Boulangerie'), null);
});

test('lecture assistée : valeurs vérifiées une à une', () => {
  const r = sanitizeReceipt({ date: '2026-12-31', amount: '89,90', vat: 200, supplier: '  Darty  ', label: 'Lave-linge', category: 'mobilier', address: null, paid: true, due_date: '2026-02-30' });
  assert.equal(r.date, '2026-12-31');
  assert.equal(r.amount, 89.9);
  assert.equal(r.vat, null); // TVA supérieure au total : écartée
  assert.equal(r.supplier, 'Darty');
  assert.equal(r.category, 'mobilier');
  assert.equal(r.due_date, null);
  assert.equal(sanitizeReceipt({ category: 'loyer', amount: -5 }).category, null);
  assert.equal(sanitizeReceipt('texte').amount, null);
  // le schéma imposé couvre toutes les clés lues
  assert.deepEqual([...RECEIPT_AI_SCHEMA.required].sort(), Object.keys(sanitizeReceipt({})).sort());
});

test('fusion : la première lecture garde ses valeurs', () => {
  const a = { ...sanitizeReceipt({ amount: 10 }), supplier: 'A' };
  const b = sanitizeReceipt({ amount: 20, supplier: 'B', date: '2026-01-02' });
  const m = mergeReceipt(a, b);
  assert.equal(m.amount, 10);
  assert.equal(m.supplier, 'A');
  assert.equal(m.date, '2026-01-02');
});

test('bien reconnu par l’adresse du justificatif', () => {
  const props = [
    { id: 'p1', address: '98 rue Pasteur', city: 'Fontenay-sous-Bois', zip: '94120' },
    { id: 'p2', address: '12 avenue de la République', city: 'Vincennes', zip: '94300' },
    { id: 'p3', address: '3 rue Pasteur', city: 'Montreuil', zip: '93100' },
  ];
  assert.equal(matchProperty('Intervention : 98 rue Pasteur, 94120 Fontenay-sous-Bois', props), 'p1');
  assert.equal(matchProperty('12 av. de la République Vincennes', props), 'p2');
  assert.equal(matchProperty('Livraison à Vincennes', props), 'p2');
  assert.equal(matchProperty('rue Pasteur', props), null); // ambigu
  assert.equal(matchProperty(null, props), null);
});

test('ligne prête : bien, date et montant obligatoires', () => {
  assert.equal(rowProblem({ property_id: '', expense_date: '2026-12-01', amount: '10' }), 'Choisissez le bien');
  assert.equal(rowProblem({ property_id: 'p', expense_date: '', amount: '10' }), 'Indiquez la date');
  assert.equal(rowProblem({ property_id: 'p', expense_date: '2026-12-01', amount: '0' }), 'Indiquez le montant');
  assert.equal(rowProblem({ property_id: 'p', expense_date: '2026-12-01', amount: '12,50' }), null);
});

test('doublons dans un même lot : même fichier, ou même dépense qu’une ligne plus haut', () => {
  const f = (name: string, size = 100) => ({ name, size, lastModified: 1 });
  const row = (key: string, original: ReturnType<typeof f>, amount: string, extra: Partial<{ state: 'lecture' | 'pret' | 'erreur' | 'cree'; expense_date: string; property_id: string }> = {}) =>
    ({ key, original, state: 'pret' as const, property_id: 'p1', expense_date: '2026-12-05', amount, category: 'entretien' as const, label: '', supplier: 'Plomberie Martin', ...extra });
  const d = batchDuplicates([
    row('a', f('facture.pdf'), '275'),
    row('b', f('facture.pdf'), '', { state: 'lecture' }), // même fichier, encore en lecture
    row('c', f('photo.jpg', 900), '275,00'), // même dépense lue sur une photo
    row('d', f('ticket.jpg', 50), '12,40'),
    row('e', f('autre.pdf'), '275', { property_id: 'p2' }), // autre bien
    row('f', f('vieux.pdf'), '275', { state: 'cree' }),
  ]);
  assert.deepEqual([...d.entries()].sort(), [['b', 'facture.pdf'], ['c', 'facture.pdf']]);
});
