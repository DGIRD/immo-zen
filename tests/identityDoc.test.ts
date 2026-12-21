import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyPatch, identityPatch, nationalityOf, PIECE_AI_SCHEMA, pieceFound, sanitizePiece, titleCase } from '../supabase/functions/_shared/identityDoc.ts';

test('pièce d’identité : valeurs remises en forme', () => {
  const p = sanitizePiece({
    type: 'carte_identite', sex: 'M', first_names: 'JEAN-PIERRE, MARIE', last_name: 'DUPONT', birth_name: 'DUPONT', birth_date: '1981-02-29',
    birth_place: 'PARIS 12E (75)', nationality: 'FRA', address: null, company: { name: 'X', form: '', capital: '', seat: '', rcs_city: '', siren: '', representative: '', representative_role: '' },
  });
  assert.equal(p.civility, 'M.');
  assert.equal(p.firstName, 'Jean-Pierre Marie');
  assert.equal(p.lastName, 'Dupont');
  assert.equal(p.birthName, null, 'nom de naissance identique : ignoré');
  assert.equal(p.birthDate, null, '29 février d’une année non bissextile : refusé');
  assert.equal(p.birthPlace, 'Paris 12e (75)');
  assert.equal(p.nationality, 'française');
  assert.equal(p.company, null, 'pas de société hors Kbis');
  assert.deepEqual(identityPatch(p), { civility: 'M.', firstName: 'Jean-Pierre Marie', lastName: 'Dupont', birthPlace: 'Paris 12e (75)', nationality: 'française' });
});

test('justificatif de domicile : seule l’adresse est gardée', () => {
  const p = sanitizePiece({ type: 'justificatif_domicile', sex: 'F', first_names: 'ANNE', last_name: 'MARTIN', birth_name: null, birth_date: '1990-01-01', birth_place: null, nationality: null, address: ' 12  rue de la Paix 75002 Paris ', company: null });
  assert.equal(p.address, '12 rue de la Paix 75002 Paris');
  assert.equal(p.birthDate, null);
  assert.equal(p.civility, null);
  assert.deepEqual(pieceFound(p), ['nom', 'adresse']);
});

test('Kbis : société remplie, identité ignorée', () => {
  const p = sanitizePiece({
    type: 'kbis', sex: 'M', first_names: 'JEAN', last_name: 'MARTIN', birth_name: null, birth_date: '1970-05-04', birth_place: null, nationality: 'FRA', address: null,
    company: { name: 'DG HOLDING', form: 'SARL', capital: '1 000,00 €', seat: '1 rue A 94300 Vincennes', rcs_city: 'RCS CRÉTEIL', siren: '901 234 567', representative: 'M. David GIRARD', representative_role: 'Gérant' },
  });
  assert.equal(p.lastName, null);
  assert.deepEqual(companyPatch(p), { name: 'DG HOLDING', form: 'SARL', capital: 1000, seat: '1 rue A 94300 Vincennes', rcsCity: 'Créteil', siren: '901234567', representative: 'M. David GIRARD', representativeRole: 'gérant' });
  assert.equal(sanitizePiece({ type: 'kbis', company: { siren: '12', capital: 'beaucoup' } }).company?.siren, null);
  assert.equal(sanitizePiece({ type: 'kbis', company: { capital: '1.500.000' } }).company?.capital, 1500000);
});

test('valeurs inattendues : rien n’est repris tel quel', () => {
  const p = sanitizePiece({ type: 'facture', sex: 'X', birth_date: '04/05/1970', nationality: 'BEL' });
  assert.equal(p.type, 'autre');
  assert.equal(p.civility, null);
  assert.equal(p.birthDate, null);
  assert.equal(p.nationality, 'belge');
  assert.equal(nationalityOf('Française'), 'française');
  assert.equal(titleCase('DE LA FONTAINE'), 'De La Fontaine');
  assert.equal(titleCase('SAINT-MAUR-DES-FOSSÉS'), 'Saint-Maur-des-Fossés');
  assert.equal(titleCase('NOGENT SUR MARNE'), 'Nogent sur Marne');
  assert.deepEqual(pieceFound(sanitizePiece(null)), []);
});

test('format imposé : au plus 16 champs « ou null » (limite de l’API)', () => {
  const unions = JSON.stringify(PIECE_AI_SCHEMA).match(/"anyOf"/g)?.length ?? 0;
  assert.ok(unions <= 16, `${unions} champs à union`);
});
