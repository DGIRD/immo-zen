import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPiece, checkSummary, checkablePiece } from '../src/domain/pieceCheck.ts';
import { fingerprint } from '../src/domain/sciDossier.ts';
import { emptyPiece, type PieceData } from '../supabase/functions/_shared/identityDoc.ts';

const today = '2026-12-22';
const id = (x: Partial<PieceData>): PieceData => ({ ...emptyPiece(), type: 'carte_identite', firstName: 'Jean Paul', lastName: 'Martin', ...x });

test('pièces contrôlables', () => {
  assert.ok(checkablePiece('id-Jean MARTIN'));
  assert.ok(checkablePiece('kbis-DG HOLDING'));
  assert.ok(checkablePiece('siege'));
  assert.ok(!checkablePiece('pouvoir'));
});

test('pièce d’identité conforme, puis nom différent et expirée', () => {
  const ok = checkPiece('id-M. Jean MARTIN', id({ expiryDate: '2030-01-01' }), { today });
  assert.equal(ok.ok, true);
  assert.equal(checkSummary(ok), 'contrôle automatique : conforme');
  const bad = checkPiece('id-M. Jean MARTIN', id({ lastName: 'Durand', expiryDate: '2025-01-01' }), { today });
  assert.equal(bad.ok, false);
  assert.equal(bad.notes.length, 2);
  assert.match(checkSummary(bad), /expirée le 01\/01\/2025/);
  assert.equal(checkPiece('id-Jean MARTIN', id({ type: 'kbis' }), { today }).ok, false);
});

test('Kbis de plus de 3 mois ou d’une autre société', () => {
  const kbis = (x: Partial<PieceData>) => ({ ...emptyPiece(), type: 'kbis' as const, company: { name: 'DG HOLDING' } as PieceData['company'], ...x });
  assert.equal(checkPiece('kbis-DG HOLDING', kbis({ documentDate: '2026-11-30' }), { today }).ok, true);
  assert.match(checkPiece('kbis-DG HOLDING', kbis({ documentDate: '2026-08-01' }), { today }).notes[0]!, /plus de 3 mois/);
  assert.match(checkPiece('kbis-AUTRE SAS', kbis({ documentDate: '2026-11-30' }), { today }).notes[0]!, /Dénomination/);
});

test('siège : justificatif récent au nom d’un gérant ; domiciliation relue à la main', () => {
  const j = { ...emptyPiece(), type: 'justificatif_domicile' as const, firstName: 'Jean', lastName: 'Martin', documentDate: '2026-12-01' };
  assert.equal(checkPiece('siege', j, { today, seatType: 'domicile', managers: ['M. Jean MARTIN'] }).ok, true);
  assert.equal(checkPiece('siege', j, { today, seatType: 'domicile', managers: ['Mme Claire DUPONT'] }).ok, false);
  assert.equal(checkPiece('siege', j, { today, seatType: 'domiciliation' }).ok, null);
});

test('empreinte des documents : stable, et change avec le texte', () => {
  assert.equal(fingerprint('Statuts SCI COLI'), fingerprint('Statuts SCI COLI'));
  assert.notEqual(fingerprint('Statuts SCI COLI'), fingerprint('Statuts SCI COLl'));
  assert.match(fingerprint(''), /^[0-9a-f]{8}$/);
});

test('paraphe : initiales du signataire ou du représentant de la société', async () => {
  const { initialsOf } = await import('../src/domain/docPdf.ts');
  assert.equal(initialsOf('M. Jean MARTIN'), 'J.M.');
  assert.equal(initialsOf('DG HOLDING, représentée par M. David GIRARDEAU, président'), 'D.G.');
  assert.equal(initialsOf('Mme Anne-Sophie DE LA TOUR, conjoint intervenant'), 'A.T.');
});
