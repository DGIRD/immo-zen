import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formOf, parseCompanies, searchCompanies } from '../src/domain/companyLookup.ts';

test('société associée : recherche par nom ou SIREN, forme, siège et dirigeant repris', async () => {
  let url = '';
  const fake = (async (u: string) => { url = u; return new Response(JSON.stringify({ results: [
    { siren: '901234567', nom_raison_sociale: 'FICTIVE HOLDING', nature_juridique: '5710', etat_administratif: 'A',
      siege: { adresse: '21 BOULEVARD FICTIF 75012 PARIS' }, dirigeants: [{ type_dirigeant: 'personne physique', nom: 'Fictif', prenoms: 'ALAIN MARIE', qualite: 'Président de SAS' }] },
    { siren: '12', nom_complet: 'invalide' },
  ] }), { status: 200 }); }) as unknown as typeof fetch;
  const r = await searchCompanies('901 234 567 00012', undefined, fake);
  assert.match(url, /recherche-entreprises\.api\.gouv\.fr\/search\?q=901234567&/);
  assert.deepEqual(r, [{ name: 'FICTIVE HOLDING', siren: '901234567', form: 'SAS', seat: '21 BOULEVARD FICTIF 75012 PARIS', representative: 'Alain FICTIF', representativeRole: 'président', active: true }]);
  assert.equal(formOf('6540'), 'SCI');
  assert.equal(formOf('9999'), '');
  assert.deepEqual(parseCompanies(null), []);
  assert.deepEqual(await searchCompanies('ab', undefined, fake), []);
});
