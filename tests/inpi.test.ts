import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addressFromBan, birthFromCommunes, foreignBirthPlace, holdings, inpiAttachments, inpiCheck, inpiFormality, nationalityCode, nationalPhone,
  placesOf, publicationFromEvents, resolvePlaces, splitStreet, type InpiPlaces,
} from '../src/domain/inpi.ts';
import { requiredPieces, type SciDossier } from '../src/domain/sciDossier.ts';
import { emptyPartner, STATUTES_DEFAULTS } from '../src/domain/sciStatutes.ts';
import type { SciPiece } from '../src/data/sciDossiers.ts';

const SEAT = '12 bis rue des Lilas, 94120 Fontenay-sous-Bois';
const dossier = (over: Partial<SciDossier> = {}): SciDossier => ({
  ...STATUTES_DEFAULTS, mode: 'modele', name: 'SCI Les Tilleuls', seat: SEAT, seatType: 'domicile', startDate: '2027-02-01', email: 'jean@exemple.fr', phone: '06 12 34 56 78',
  signPlace: 'Fontenay-sous-Bois', signDate: '2027-01-15', managers: ['M. Jean DUPONT'],
  partners: [
    { ...emptyPartner(), firstName: 'Jean Marie', lastName: 'Dupont', birthDate: '1980-05-01', birthPlace: 'Vincennes (94)', address: SEAT, nationality: 'française', cash: 950 },
    { ...emptyPartner(), civility: 'Mme', firstName: 'Anne', lastName: 'Dupont', birthName: 'Silva', birthDate: '1982-03-02', birthPlace: 'Porto (Portugal)', address: SEAT, nationality: 'Portugaise', cash: 50 },
  ],
  ...over,
});
const d0 = dossier({ managers: ['M. Jean Marie DUPONT'] });
const ban = (p: Record<string, unknown>) => ({ features: [{ properties: { score: 0.95, type: 'housenumber', housenumber: '12bis', street: 'Rue des Lilas', postcode: '94120', city: 'Fontenay-sous-Bois', citycode: '94033', ...p } }] });
const vincennes = [{ nom: 'Vincennes', code: '94080', codeDepartement: '94', codesPostaux: ['94300'] }];
const get = async (url: string) => (url.includes('geocodage') ? ban({}) : vincennes);
const pieces = (d: SciDossier, ext = 'pdf'): Record<string, SciPiece> => Object.fromEntries([...requiredPieces(d).filter((x) => !x.optional).map((x) => x.key), 'annonce'].map((k) => [k, { doc: k, path: `u/${k}.${ext}`, title: k }]));

test('nationalité, téléphone et voie aux formats de l’INPI', () => {
  assert.equal(nationalityCode('française'), 'FRA');
  assert.equal(nationalityCode('Français'), 'FRA');
  assert.equal(nationalityCode('italien'), 'ITA');
  assert.equal(nationalityCode('martienne'), null);
  assert.equal(nationalityCode(''), null);
  assert.equal(nationalPhone('+33 6 12 34 56 78'), '0612345678');
  assert.equal(nationalPhone('06.12.34.56.78'), '0612345678');
  assert.equal(nationalPhone('12345'), null);
  assert.deepEqual(splitStreet('Avenue de la République'), { typeVoie: 'AV', voie: 'de la République' });
  assert.deepEqual(splitStreet('Le Bourg'), { voie: 'Le Bourg' });
});

test('adresse : découpée, et refusée si elle ne correspond pas à la saisie', () => {
  assert.deepEqual(addressFromBan(SEAT, ban({})), { codePays: 'FRA', codePostal: '94120', commune: 'Fontenay-sous-Bois', codeInseeCommune: '94033', numVoie: '12', indiceRepetition: 'B', typeVoie: 'RUE', voie: 'des Lilas' });
  assert.equal(addressFromBan(SEAT, ban({ postcode: '75001' })), null, 'autre code postal');
  assert.equal(addressFromBan(SEAT, ban({ housenumber: '14' })), null, 'autre numéro');
  assert.equal(addressFromBan(SEAT, ban({ score: 0.3 })), null, 'score faible');
  assert.equal(addressFromBan('94120 Fontenay-sous-Bois', ban({ type: 'municipality' })), null, 'ville seule');
  assert.equal(addressFromBan(SEAT, { features: [] }), null);
});

test('lieu de naissance : commune, pays étranger, homonymes', () => {
  assert.deepEqual(birthFromCommunes('Vincennes (94)', vincennes), { codeInseeGeographique: '94080', lieuDeNaissance: 'Vincennes', paysNaissance: 'FRANCE', codePostalNaissance: '94300' });
  const two = [{ nom: 'Saint-Denis', code: '93066', codeDepartement: '93' }, { nom: 'Saint-Denis', code: '97411', codeDepartement: '974' }];
  assert.equal(birthFromCommunes('Saint-Denis', two), null, 'ambigu sans département');
  assert.equal(birthFromCommunes('Saint-Denis (974)', two)?.codeInseeGeographique, '97411');
  assert.deepEqual(foreignBirthPlace('Porto (Portugal)'), { codeInseeGeographique: '99139', lieuDeNaissance: 'Porto', paysNaissance: 'PORTUGAL' });
  assert.equal(foreignBirthPlace('Vincennes (94)'), null);
});

test('formalité de création : forme, rôles, régime fiscal, clôture', async () => {
  const places = await resolvePlaces(d0, get);
  assert.deepEqual(placesOf(d0), { addresses: [SEAT], births: ['Vincennes (94)', 'Porto (Portugal)'] });
  const f = inpiFormality(d0, places, { reference: 'ref-1', publication: { journal: 'Le Parisien', date: '2027-01-20' } });
  assert.equal(f.typeFormalite, 'C');
  assert.equal(f.typePersonne, 'M');
  assert.equal(f.content.natureCreation.formeJuridique, '6540');
  const pm = f.content.personneMorale;
  assert.equal(pm.identite.description.dateClotureExerciceSocial, '3112');
  assert.equal(pm.identite.description.montantCapital, 1000);
  assert.equal(pm.identite.contactCorrespondance.telephone, '0612345678');
  assert.deepEqual(pm.composition.pouvoirs.map((p) => p.roleEntreprise), ['29', '75']);
  const anne = (pm.composition.pouvoirs[1]!.individu as { descriptionPersonne: Record<string, unknown> }).descriptionPersonne;
  assert.equal(anne.nom, 'Silva');
  assert.equal(anne.nomUsage, 'Dupont');
  assert.equal(anne.codeNationalite, 'PRT');
  assert.equal(pm.optionsFiscales.regimeImpositionBenefices, '120');
  assert.equal(pm.optionsFiscales.optionParticuliereRegimeBenefice, undefined);
  const is = inpiFormality({ ...d0, taxRegime: 'is' }, places, { reference: 'r' }).content.personneMorale;
  assert.equal(is.optionsFiscales.optionParticuliereRegimeBenefice, '211');
  assert.equal(is.identite.publicationLegale, undefined);
});

test('bénéficiaires effectifs : direct, démembré, par une société, représentant légal', () => {
  assert.deepEqual(holdings(d0).map((h) => [h.name, h.capital.total, h.vote.total]), [['M. Jean Marie DUPONT', 95, 95]]);
  const lots = holdings({ ...d0, partners: d0.partners.map((p) => ({ ...p, cash: 0 })), lots: [{ usufructuaries: [0], bareOwner: 1, cash: 1000 }], dismemberVote: 'usufruitier' });
  const usu = lots.find((h) => h.name.includes('Jean'))!, bare = lots.find((h) => h.name.includes('Anne'))!;
  assert.equal(usu.capital.total, 0);
  assert.equal(usu.vote.usufruct, 100);
  assert.equal(bare.capital.bare, 100);
  assert.equal(bare.vote.bare, 100);
  const co = { ...emptyPartner(), kind: 'societe' as const, cash: 800, company: { name: 'DG HOLDING', form: 'SASU', capital: 500, seat: SEAT, rcsCity: 'Créteil', siren: '123 456 789', representative: 'X', representativeRole: 'président' }, controllers: [{ name: 'Paul Martin', birthDate: '1970-01-01', birthPlace: 'Vincennes (94)', nationality: 'française', address: SEAT, pct: 50 }] };
  const viaCo = holdings({ ...d0, partners: [co, { ...d0.partners[0]!, cash: 200 }] });
  assert.deepEqual(viaCo.map((h) => [h.name, h.capital.full, h.capital.indirectFull, h.vote.indirect]), [['Paul Martin', 0, 40, 40]]);
  const many = holdings({ ...d0, partners: ['A', 'B', 'C', 'D'].map((x) => ({ ...d0.partners[0]!, lastName: x, cash: 250 })), managers: ['M. Jean Marie A'] });
  assert.deepEqual(many.map((h) => [h.name, h.legalRepresentative]), [['M. Jean Marie A', true]]);
});

test('pièces : codes, statuts masqués, mention de conformité du gérant', () => {
  const list = inpiAttachments(d0, pieces(d0));
  const code = (k: string) => { const a = list.find((x) => x.key === k)!; return `${a.type} ${a.subType ?? ''}`.trim(); };
  assert.equal(code('statuts'), 'PJ_01 PJPM0001');
  assert.equal(code('siege'), 'PJ_26 PJPM0021');
  assert.equal(code('id-M. Jean Marie DUPONT'), 'PJ_11 PJPM0016');
  assert.equal(code('id-Mme Anne DUPONT'), 'PJ_11 PJPM0014');
  assert.equal(code('dnc-M. Jean Marie DUPONT'), 'PJ_63 PJPM0055');
  assert.equal(code('pouvoir'), 'PJ_51 PJPM0034');
  assert.equal(code('annonce'), 'PJ_08 PJPM0012');
  const hidden = { ...d0, partners: d0.partners.map((p) => ({ ...p, hideAddress: true })) };
  assert.deepEqual(inpiAttachments(hidden, pieces(hidden)).filter((x) => x.type === 'PJ_01').map((x) => [x.key, x.confidential, x.source]), [['statuts', true, 'depose'], ['statuts-publics', false, 'genere']]);
  const detail = (k: string) => requiredPieces(d0).find((x) => x.key === k)!.detail!;
  assert.match(detail('id-M. Jean Marie DUPONT'), /conforme à l’original/);
  assert.doesNotMatch(detail('id-Mme Anne DUPONT'), /conforme à l’original/);
  // gérant pas encore choisi : la mention est annoncée à chaque associé, qui dépose sa pièce à cette étape
  assert.match(requiredPieces(dossier({ managers: [] })).find((x) => x.key === 'id-Mme Anne DUPONT')!.detail!, /Si cette personne sera gérante.*conforme à l’original/);
});

test('contrôle avant dépôt', async () => {
  const places = await resolvePlaces(d0, get);
  const pub = { journal: 'Le Parisien', date: '2027-01-20' };
  assert.deepEqual(inpiCheck(d0, places, inpiAttachments(d0, pieces(d0)), pub, '2027-01-21').blocking, []);
  assert.match(inpiCheck(d0, places, inpiAttachments(d0, pieces(d0)), pub, '2027-01-19').blocking.join(), /attendez la parution/);
  assert.match(inpiCheck(d0, places, inpiAttachments(d0, pieces(d0, 'jpg')), pub, '2027-01-21').blocking.join(), /convertir en PDF/);
  const none: InpiPlaces = { addresses: {}, births: {} };
  const bad = inpiCheck({ ...d0, phone: '' }, none, inpiAttachments(d0, {}), null, '2027-01-21');
  for (const re of [/Adresse du siège non reconnue/, /lieu de naissance non reconnu/, /Journal et date de parution/, /Pièce manquante : Attestation de parution/]) assert.match(bad.blocking.join('\n'), re);
  assert.match(bad.review.join('\n'), /Téléphone du client absent/);
});

test('journal et date repris de l’historique', () => {
  const note = 'Annonce commandée dans Le Parisien, parution prévue le 20/01/2027. L’attestation de parution est dans vos documents.';
  assert.deepEqual(publicationFromEvents([{ status: 'annonce', note }]), { journal: 'Le Parisien', date: '2027-01-20' });
  assert.deepEqual(publicationFromEvents([{ status: 'envoye', note: null }]), {});
});
