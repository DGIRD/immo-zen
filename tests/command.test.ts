import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADD_ACTIONS, commandGroups, looksLikeRequest, matchAdd, type Hit } from '../src/domain/command.ts';

const index: Hit[] = [
  { kind: 'Locataire', label: 'Léa Exemple', detail: 'T2 des Lilas', to: '/baux/l1' },
  { kind: 'Bien', label: 'T2 des Lilas', detail: '12 rue de Paris, Orléans', to: '/bien/b1' },
  { kind: 'Dépense', label: 'Plombier', detail: '85 €', to: '/depenses?bien=b1' },
  { kind: 'Page', label: 'Paramètres', to: '/parametres' },
];
const first = (q: string) => { const i = commandGroups(q, index, [])[0]!.items[0]!; return i.type === 'demande' ? `demande:${i.question}` : i.to; };

test('barre unique : sans saisie, tout ce qui s’ajoute puis les demandes proposées', () => {
  const [add, ask] = commandGroups('  ', index, ['Où en sont mes loyers ?']);
  assert.equal(add!.items.length, ADD_ACTIONS.length);
  assert.deepEqual(ask!.items, [{ type: 'demande', label: 'Où en sont mes loyers ?', question: 'Où en sont mes loyers ?' }]);
});

test('barre unique : une chose à ajouter, avec ou sans verbe', () => {
  for (const q of ['dépense', 'Ajouter une dépense', 'nouvelle depense']) assert.equal(first(q), '/depenses?ajout=depense', q);
  assert.equal(first('scanner une facture'), '/depenses?ajout=justificatif');
  assert.equal(first('relevé'), '/depenses?ajout=releve');
  assert.equal(first('nouveau bail'), '/baux/nouveau');
  assert.equal(first('annonce'), '/bien/nouveau');
  assert.equal(matchAdd('ajouter').length, ADD_ACTIONS.length);
  assert.deepEqual(matchAdd('Léa'), []);
});

test('barre unique : un nom, une adresse ou un écran s’ouvre directement', () => {
  assert.equal(first('lea'), '/baux/l1');
  assert.equal(first('12 rue de Paris'), '/bien/b1');
  assert.equal(first('paramètres'), '/parametres');
  // la demande reste proposée en dernier
  assert.equal(commandGroups('lea', index, []).at(-1)!.items[0]!.type, 'demande');
});

test('barre unique : une phrase ou des mots introuvables vont à l’assistant, sans perdre les fiches trouvées', () => {
  for (const q of ['J’ai reçu 726 € de Léa', 'Quel bien me rapporte le moins ?', 'ajoute une dépense de 85 € de plombier', 'prépare une relance', 'zzz'])
    assert.equal(first(q), `demande:${q}`, q);
  assert.ok(looksLikeRequest('Où en sont mes loyers'));
  assert.ok(!looksLikeRequest('Léa Exemple'));
  assert.ok(!looksLikeRequest('Joue-lès-Tours'));
});
