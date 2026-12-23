import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pdfLib from 'pdf-lib';
import { buildDocPdf, type PdfSection } from '../src/domain/docPdf.ts';
import { emptyPartner, buildStatutes, STATUTES_DEFAULTS, type SciStatutesInput } from '../src/domain/sciStatutes.ts';
import type { SignBox } from '../supabase/functions/_shared/esignPdf.ts';

/** Textes dessinés, regroupés par ligne (page, ordonnée). */
async function drawnLines(sections: PdfSection[], signBoxes: SignBox[] = []): Promise<string[]> {
  const proto = pdfLib.PDFPage.prototype;
  const original = proto.drawText;
  const lines = new Map<string, string[]>();
  const pages: unknown[] = [];
  proto.drawText = function (this: pdfLib.PDFPage, s: string, o?: pdfLib.PDFPageDrawTextOptions) {
    if (!pages.includes(this)) pages.push(this);
    const key = `${pages.indexOf(this)}:${o?.y}`;
    lines.set(key, [...(lines.get(key) ?? []), s]);
    return original.call(this, s, o);
  };
  try { await buildDocPdf(pdfLib as never, { title: 'Essai', sections, airy: true, signBoxes }); } finally { proto.drawText = original; }
  return [...lines.values()].map((w) => w.join(' '));
}

test('PDF : un montant n’est jamais coupé en fin de ligne', async () => {
  for (let k = 0; k < 40; k++) {
    const lines = await drawnLines([{ title: 'Apports', blocks: [{ t: 'p', text: `${'a '.repeat(30 + k)}au prix maximum de 1 230 000 euros et un taux de 3,7 % hors assurance (décret n° 78-704).` }] }]);
    assert.ok(lines.some((l) => l.includes('1 230 000 euros')), `montant coupé (${k})`);
    assert.ok(lines.some((l) => l.includes('3,7 %')), `taux coupé (${k})`);
    assert.ok(lines.some((l) => l.includes('n° 78-704')), `numéro coupé (${k})`);
  }
});

test('PDF : « Fait à …, le » et le titre restent avec les premiers cadres de signature', async () => {
  for (let k = 0; k < 60; k++) {
    const boxes: SignBox[] = [];
    await drawnLines([
      { title: 'Article 1', blocks: Array.from({ length: k }, () => ({ t: 'p' as const, text: 'Texte.' })) },
      { title: 'Signatures', blocks: [{ t: 'signdate', text: 'Fait à Vincennes, le' }, { t: 'sign', parties: ['M. Jean DUPONT', 'Mme Anne DUPONT'], mentions: ['Bon pour acceptation des présents statuts et des fonctions de gérant', 'Bon pour acceptation des présents statuts'] }] },
    ], boxes);
    assert.equal(boxes[0]!.date!.page, boxes[0]!.page, `date et cadres sur deux pages (${k} paragraphes)`);
  }
});

test('statuts : une société gérante est « frappée », au féminin', () => {
  const holding = { ...emptyPartner(), kind: 'societe' as const, cash: 900, company: { name: 'Holding Test', form: 'SAS', capital: 1000, seat: '1 rue A, Paris', rcsCity: 'Paris', siren: '901234567', representative: 'M. Jean DUPONT', representativeRole: 'président' } };
  const i: SciStatutesInput = { ...STATUTES_DEFAULTS, name: 'SCI Test', seat: '1 rue A, Paris', signPlace: 'Paris', signDate: '2027-01-15', managers: ['Holding Test'],
    partners: [holding, { ...emptyPartner(), firstName: 'Jean', lastName: 'Dupont', birthDate: '1980-05-01', birthPlace: 'Paris', address: '1 rue A, Paris', cash: 100 }] };
  assert.match(JSON.stringify(buildStatutes(i).sections), /Holding Test, par son représentant, déclare accepter les fonctions de gérant et n’être frappée d’aucune/);
});
