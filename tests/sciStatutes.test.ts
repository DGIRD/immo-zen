import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStatutes, capitalOf, checkStatutes, emptyPartner, formalitySteps, STATUTES_DEFAULTS, type SciStatutesInput } from '../src/domain/sciStatutes.ts';

const input = (over: Partial<SciStatutesInput> = {}): SciStatutesInput => ({
  ...STATUTES_DEFAULTS, name: 'SCI Les Tilleuls', seat: '12 rue des Lilas, 94120 Fontenay-sous-Bois', signPlace: 'Fontenay-sous-Bois', signDate: '2027-01-15',
  managers: ['M. Jean DUPONT'],
  partners: [
    { ...emptyPartner(), firstName: 'Jean', lastName: 'Dupont', birthDate: '1980-05-01', birthPlace: 'Paris', address: '1 rue A, Paris', cash: 950 },
    { ...emptyPartner(), civility: 'Mme', firstName: 'Anne', lastName: 'Dupont', birthDate: '1982-03-02', birthPlace: 'Lyon', address: '1 rue A, Paris', cash: 50 },
  ],
  ...over,
});

test('statuts complets : capital, parts numérotées, clauses selon les options', () => {
  const i = input();
  assert.deepEqual(checkStatutes(i).errors, []);
  assert.equal(capitalOf(i), 1000);
  const doc = buildStatutes(i);
  const text = JSON.stringify(doc.sections);
  assert.match(text, /100 parts sociales de 10 euros/);
  assert.match(text, /numérotées de 1 à 95/);
  assert.match(text, /numérotées de 96 à 100/);
  assert.match(text, /location nue/);
  assert.match(text, /article 8 du Code général des impôts/);
  assert.match(text, /librement cessibles entre associés/);
  assert.equal(doc.fileName, 'statuts-sci-les-tilleuls.pdf');
  const is = JSON.stringify(buildStatutes(input({ taxRegime: 'is', approval: 'tous', majority: 'unanimite', borrowLimit: 50_000 })).sections);
  assert.match(is, /206-3/);
  assert.doesNotMatch(is, /location nue/);
  assert.match(is, /y compris entre associés/);
  assert.match(is, /unanimité/);
  assert.match(is, /50 000 euros/);
});

test('contrôles : deux associés, apports multiples du nominal, conjoint commun en biens', () => {
  assert.ok(checkStatutes(input({ partners: [input().partners[0]!] })).errors.some((e) => /deux associés/.test(e)));
  assert.ok(checkStatutes(input({ nominal: 100 })).errors.some((e) => /multiple/.test(e)));
  const married = input({ partners: [{ ...input().partners[0]!, marital: 'marie_communaute' }, input().partners[1]!] });
  assert.ok(checkStatutes(married).errors.some((e) => /nom du conjoint/.test(e)));
  married.partners[0]!.spouseName = 'Anne Dupont';
  assert.ok(checkStatutes(married).warnings.some((w) => /1832-2/.test(w)));
  assert.match(JSON.stringify(buildStatutes(married).sections), /renonce à revendiquer/);
});

test('formalités : option IS et apport en nature ajoutent leurs étapes', () => {
  assert.equal(formalitySteps(input()).length, 5);
  const steps = formalitySteps(input({ taxRegime: 'is', partners: [{ ...input().partners[0]!, inKind: { description: 'T2', value: 100_000 } }, input().partners[1]!] }));
  assert.ok(steps.some((s) => /IS/.test(s.label)));
  assert.ok(steps.some((s) => /notaire/.test(s.label)));
});
