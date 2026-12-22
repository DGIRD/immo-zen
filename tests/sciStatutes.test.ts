import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStatutes, capitalOf, checkStatutes, emptyPartner, formalitySteps, pendingClauses, rightsOf, votingPower, STATUTES_DEFAULTS, type SciStatutesInput } from '../src/domain/sciStatutes.ts';
import { beneficialOwners, doneFromServer, migratePieceKeys, missingBeforeSigning, nonConvictionDeclaration, powerOfAttorney, dossierErrors, dossierProgress, dossierSheet, dossierSteps, legalNotice, requiredPieces, type SciDossier } from '../src/domain/sciDossier.ts';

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
  const e = JSON.stringify(buildStatutes(i, { electronic: true }).sections);
  // version électronique : « Fait à …, le » + date de la dernière signature, mentions imprimées sous les signatures
  assert.match(e, /"t":"signdate","text":"Fait à Fontenay-sous-Bois, le"/);
  assert.match(e, /Bon pour acceptation des présents statuts et des fonctions de gérant/);
  assert.match(e, /"Bon pour acceptation des présents statuts"/);
  assert.doesNotMatch(e, /mention manuscrite|originaux/);
  const others = (x: typeof doc) => JSON.stringify(x.sections.filter((t) => t.title !== 'Signatures'));
  assert.equal(others(buildStatutes(i, { electronic: true })), others(doc), 'seule la section « Signatures » change');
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
  const mtext = JSON.stringify(buildStatutes(married).sections);
  assert.match(mtext, /Intervention du conjoint/);
  assert.match(mtext, /renoncer expressément à revendiquer la qualité d’associé/);
  assert.match(mtext, /demeurent communes en valeur/);
  assert.match(mtext, /Anne Dupont, conjoint intervenant/);
  assert.match(mtext, /marié sous le régime/);
  assert.match(mtext, /Mme Anne DUPONT, née le/);
});

test('formalités : option IS et apport en nature ajoutent leurs étapes', () => {
  assert.equal(formalitySteps(input()).length, 5);
  const steps = formalitySteps(input({ taxRegime: 'is', partners: [{ ...input().partners[0]!, inKind: { description: 'T2', value: 100_000 } }, input().partners[1]!] }));
  assert.ok(steps.some((s) => /IS/.test(s.label)));
  assert.ok(steps.some((s) => /notaire/.test(s.label)));
});

test('associé personne morale : comparution, signature par le représentant, clause signalée à valider', () => {
  const base = input();
  const holding = { ...emptyPartner(), kind: 'societe' as const, cash: 50,
    company: { name: 'DG Holding', form: 'SARL', capital: 1000, seat: '5 rue B, 75011 Paris', rcsCity: 'Paris', siren: '123456789', representative: 'M. Jean DUPONT', representativeRole: 'gérant' } };
  const i = input({ partners: [base.partners[0]!, holding] });
  assert.deepEqual(checkStatutes(i).errors, []);
  const text = JSON.stringify(buildStatutes(i).sections);
  assert.match(text, /La société DG Holding, SARL au capital de 1 000 euros/);
  assert.match(text, /sous le numéro 123 456 789/);
  assert.match(text, /DG Holding, représentée par M. Jean DUPONT/);
  assert.deepEqual(pendingClauses(i), []); // clauses validées par l'avocat le 21/12/2026
  assert.ok(checkStatutes(input({ partners: [base.partners[0]!, { ...holding, company: { ...holding.company, siren: '12' } }] })).errors.some((e) => /SIREN/.test(e)));
});

test('parts démembrées : capital, numérotation, droit de vote au choix, droits de chacun', () => {
  const base = input();
  const child = { ...emptyPartner(), civility: 'Mme' as const, firstName: 'Léa', lastName: 'Dupont', birthDate: '2010-01-01', birthPlace: 'Paris', address: '1 rue A, Paris', cash: 0 };
  const lot = { usufructuaries: [0, 1], bareOwner: 2, cash: 500, usufructValue: 300, bareValue: 200, valuation: 'bareme' as const, bareFunds: 'donation' as const, mandatary: 0 };
  const i = input({ partners: [...base.partners, child], lots: [lot], dismemberVote: 'usufruitier' });
  assert.deepEqual(checkStatutes(i).errors, []);
  assert.equal(capitalOf(i), 1500);
  assert.deepEqual(rightsOf(i, 2), { full: 0, usufruct: 0, bare: 50 });
  assert.deepEqual(rightsOf(i, 0), { full: 95, usufruct: 25, bare: 0 });
  const text = JSON.stringify(buildStatutes(i).sections);
  assert.match(text, /150 parts sociales/);
  assert.match(text, /numérotées de 101 à 150, en usufruit à M. Jean DUPONT et Mme Anne DUPONT, indivisément et à parts égales entre eux, et en nue-propriété à Mme Léa DUPONT/);
  assert.match(text, /apportent ensemble, pour l’usufruit, la somme de 300 euros/);
  assert.match(text, /pour la nue-propriété, la somme de 200 euros/);
  assert.match(text, /proviennent d’une donation/);
  assert.match(text, /le mandataire commun est M. Jean DUPONT/);
  assert.match(text, /quasi-usufruit/);
  assert.match(text, /l’usufruitier pour les décisions collectives ordinaires/);
  // voix : le mandataire commun exerce les voix de l'usufruit indivis
  const v = votingPower(i);
  assert.deepEqual(v.map((x) => x.ordinary), [145, 5, 0]);
  assert.deepEqual(v.map((x) => x.extraordinary), [95, 5, 50]);
  assert.ok(checkStatutes(i).warnings.some((w) => /M. Jean DUPONT dispose seul\(e\) de la majorité des décisions ordinaires/.test(w)));
  // contrôles du démembrement
  const bad = (patch: object) => checkStatutes(input({ partners: [...base.partners, child], lots: [{ ...lot, ...patch }] })).errors;
  assert.ok(bad({ bareValue: 100 }).some((e) => /doit être égale à l’apport/.test(e)));
  assert.ok(bad({ mandatary: undefined }).some((e) => /mandataire commun/.test(e)));
  assert.ok(bad({ bareFunds: undefined }).some((e) => /origine des fonds/.test(e)));
  assert.deepEqual(pendingClauses(i), []);
  assert.ok(checkStatutes(input({ partners: [...base.partners, child], lots: [{ usufructuaries: [2], bareOwner: 2, cash: 20, usufructValue: 10, bareValue: 10, valuation: 'economique', bareFunds: 'propres' }] })).errors.some((e) => /personnes différentes/.test(e)));
});

test('dossier : étapes jusqu’au Kbis, informations du guichet unique, bénéficiaires effectifs, pièces, annonce', () => {
  const d: SciDossier = { ...input(), mode: 'modele' };
  const keys = dossierSteps(d).map((s) => s.key);
  assert.deepEqual(keys, ['depart', 'societe', 'siege', 'associes', 'gerance', 'regles', 'beneficiaires', 'statuts', 'apports', 'signature', 'envoi', 'annonce', 'guichet', 'kbis']);
  assert.ok(!dossierSteps({ ...d, mode: 'propres' }).some((s) => s.key === 'regles'));
  const errs = dossierErrors(d);
  assert.ok(errs.siege?.some((e) => /e-mail/.test(e)));
  assert.ok(errs.gerance?.some((e) => /père et de la mère/.test(e)));
  assert.ok(dossierErrors({ ...d, mode: 'propres' }).statuts?.some((e) => /Déposez vos statuts/.test(e)));
  const ok: SciDossier = { ...d, seatType: 'domicile', startDate: '2027-02-01', email: 'sci@exemple.fr', partners: [{ ...d.partners[0]!, fatherName: 'Paul Dupont', motherName: 'Marie Durand' }, d.partners[1]!] };
  // pièces obligatoires demandées à leur étape, avant les statuts
  const missingPieces = dossierErrors(ok);
  assert.ok(missingPieces.siege?.some((e) => /Pièce à déposer : Justificatif d’occupation du siège/.test(e)));
  assert.ok(missingPieces.associes?.some((e) => /Pièce à déposer : Pièce d’identité de Mme Anne DUPONT/.test(e)));
  assert.ok(missingPieces.gerance?.some((e) => /Pouvoir signé/.test(e)));
  assert.ok(!JSON.stringify(missingPieces).includes('Statuts paraphés'), 'statuts signés demandés seulement à l’envoi');
  assert.ok(!JSON.stringify(missingPieces).includes('dépôt des apports'), 'attestation facultative');
  const okDocs = Object.fromEntries(requiredPieces(ok).map((p) => [p.key, { doc: p.key, path: p.key, title: p.key }]));
  assert.deepEqual(dossierErrors({ ...ok, pieceDocs: okDocs }), {});
  assert.deepEqual(beneficialOwners(ok).map((b) => b.name), ['M. Jean DUPONT']);
  const pieces = requiredPieces(ok).map((p) => p.label);
  assert.ok(pieces.some((p) => /non-condamnation et de filiation de M. Jean DUPONT/.test(p)));
  assert.ok(pieces.some((p) => /Pièce d’identité de Mme Anne DUPONT \(associé\)/.test(p)));
  assert.match(legalNotice(ok), /Dénomination : SCI Les Tilleuls/);
  assert.match(legalNotice(ok), /Immatriculation au RCS de Fontenay-sous-Bois/);
  assert.equal(dossierProgress(ok).next?.key, 'siege');
  assert.equal(dossierProgress({ ...ok, pieceDocs: okDocs }).next?.key, 'statuts');
  assert.equal(dossierSheet(ok).fileName, 'dossier-immatriculation-sci-les-tilleuls.pdf');
  assert.ok(requiredPieces(ok).some((p) => p.key === 'pouvoir'));
  assert.ok(requiredPieces(ok).find((p) => p.key === 'fonds')?.optional);
  assert.match(JSON.stringify(powerOfAttorney(ok).sections), /Immo-Zen, SASU au capital de 500 euros/);
  assert.match(JSON.stringify(nonConvictionDeclaration(ok, 'M. Jean DUPONT').sections), /Paul Dupont/);
  // version pour la signature électronique : ni date ni mention manuscrite
  const ep = JSON.stringify(powerOfAttorney(ok, { electronic: true }).sections);
  assert.match(ep, /"t":"signdate","text":"Fait à Fontenay-sous-Bois, le"/);
  assert.match(ep, /"mentions":\["Bon pour pouvoir"\]/);
  assert.doesNotMatch(ep, /Mention manuscrite|\[date\]/);
  assert.doesNotMatch(JSON.stringify(nonConvictionDeclaration(ok, 'M. Jean DUPONT', { electronic: true }).sections), /le ………………/);
  // pièces demandées au fil des étapes : tout est réuni avant la signature, sauf les statuts signés
  const all = requiredPieces(ok);
  assert.equal(all.find((p) => p.key === 'siege')?.step, 'siege');
  assert.equal(all.find((p) => p.key === 'id-M. Jean DUPONT')?.step, 'associes', 'gérant associé : pièce demandée avec les associés');
  assert.match(all.find((p) => p.key === 'id-M. Jean DUPONT')!.label, /associé et gérant/);
  assert.equal(all.filter((p) => p.key.startsWith('id-')).length, 2, 'une pièce d’identité par personne');
  assert.equal(all.find((p) => p.key === 'statuts')?.step, 'envoi');
  const before = missingBeforeSigning(ok).map((p) => p.key);
  assert.ok(!before.includes('statuts') && !before.includes('fonds') && before.includes('pouvoir'));
  const docs = Object.fromEntries(all.map((p) => [p.key, { doc: p.key, path: p.key, title: p.key }]));
  assert.deepEqual(missingBeforeSigning({ ...ok, pieceDocs: docs }), []);
  // anciens dossiers : pièces d'identité déposées sous « id-g- » / « id-a- » reprises
  assert.deepEqual(Object.keys(migratePieceKeys({ 'id-g-M. A': { doc: '1', path: 'p', title: 't' }, 'id-a-Mme B': { doc: '2', path: 'p', title: 't' }, siege: { doc: '3', path: 'p', title: 't' } })!), ['id-M. A', 'id-Mme B', 'siege']);
});

test('dossier envoyé : étapes faites par Immo-Zen reprises du serveur', () => {
  const ev = (status: string, at: string) => ({ status: status as never, at, note: null });
  assert.deepEqual(doneFromServer({ status: 'brouillon', events: [], submitted_at: null }), {});
  assert.deepEqual(doneFromServer({ status: 'depose', submitted_at: '2027-01-02T10:00:00Z', events: [ev('envoye', '2027-01-02T10:00:00Z'), ev('annonce', '2027-01-03T10:00:00Z'), ev('depose', '2027-01-05T10:00:00Z')] }),
    { envoi: '2027-01-02', annonce: '2027-01-03', guichet: '2027-01-05' });
  assert.equal(doneFromServer({ status: 'immatricule', submitted_at: '2027-01-02', events: [ev('immatricule', '2027-01-20T10:00:00Z')] }).kbis, '2027-01-20');
});

test('bénéficiaires effectifs : indirects via une société associée, usufruitier et nu-propriétaire', () => {
  const base = input();
  const holding = { ...emptyPartner(), kind: 'societe' as const, cash: 600, controllers: [{ name: 'Paul Martin', birthDate: '1970-01-01', birthPlace: 'Paris', nationality: 'française', address: 'x', pct: 100 }],
    company: { name: 'H', form: 'SAS', capital: 1, seat: 'x', rcsCity: 'Paris', siren: '123456789', representative: 'Paul Martin', representativeRole: 'président' } };
  const d: SciDossier = { ...input({ partners: [{ ...base.partners[0]!, cash: 400 }, holding] }), mode: 'modele' };
  const owners = beneficialOwners(d);
  assert.deepEqual(owners.map((b) => [b.name, b.full, b.indirect]), [['M. Jean DUPONT', 40, 0], ['Paul Martin', 0, 60]]);
});

test('audit avocat : gérant cohérent, apport en nature en projet notarié, premier exercice, annexe réelle', () => {
  assert.ok(checkStatutes(input({ managers: ['M. Jean DUPRÉ'] })).errors.some((e) => /Gérant « M. Jean DUPRÉ »/.test(e)));
  const ik = input({ partners: [{ ...input().partners[0]!, inKind: { description: 'T2 à Vincennes', value: 100_000 } }, input().partners[1]!] });
  assert.ok(checkStatutes(ik).errors.some((e) => /origine de propriété/.test(e)));
  ik.partners[0]!.inKind = { description: 'T2 à Vincennes', value: 100_000, origin: 'Acquis le 3 mars 2015, Me X', encumbrances: 'aucune', valuation: 'avis de valeur' };
  assert.deepEqual(checkStatutes(ik).errors, []);
  const doc = buildStatutes(ik);
  assert.match(doc.title, /^Projet de statuts/);
  assert.match(doc.fileName, /^projet-statuts/);
  const t = JSON.stringify(doc.sections);
  assert.match(t, /libérées à la signature de l’acte authentique/);
  assert.match(t, /premier exercice commence à la date d’immatriculation de la société et se termine le 31 décembre 2027/);
  assert.doesNotMatch(t, /\[Autres actes/);
  assert.match(t, /tentative de règlement amiable/);
  assert.match(t, /plus de la moitié des parts sociales, quelle que soit la majorité/);
  assert.match(t, /1863 du Code civil/);
  assert.match(t, /acceptent au préalable par écrit|accepté au préalable par écrit/);
  const noCash = buildStatutes({ ...ik, partners: ik.partners.map((x) => ({ ...x, cash: x.inKind ? 0 : 10 })) });
  assert.match(JSON.stringify(noCash.sections), /dépôt des apports en numéraire \(10 euros\)/);
  const enc = JSON.stringify(buildStatutes(input({ borrowLimit: 300_000, borrowBasis: 'encours' })).sections);
  assert.match(enc, /encours total des emprunts/);
  const is = JSON.stringify(buildStatutes(input({ taxRegime: 'is' })).sections);
  assert.match(is, /qu’une fois cette notification faite/);
});

test('capital versé plus tard, sur appel de la gérance : ni dépôt ni attestation, clause de libération adaptée', () => {
  const i = input({ cashPaid: 'appel' });
  assert.deepEqual(checkStatutes(i).errors, []);
  const t = JSON.stringify(buildStatutes(i).sections);
  assert.match(t, /sur appel de la gérance/);
  assert.match(t, /1843-3 du Code civil/);
  assert.doesNotMatch(t, /attestation du dépositaire/);
  assert.doesNotMatch(t, /entièrement libérées/);
  assert.doesNotMatch(t, /Annexe/);
  assert.deepEqual(pendingClauses(i), []);
  assert.equal(formalitySteps(i)[0]!.label, 'Compte bancaire');
  const d = { ...i, mode: 'modele' as const } as SciDossier;
  assert.ok(!requiredPieces(d).some((p) => p.key === 'fonds'));
  assert.ok(requiredPieces({ ...d, cashPaid: 'creation' }).some((p) => p.key === 'fonds'));
});

test('confidentialité de l’adresse : statuts signés complets, version occultée pour le dépôt, mention dans la fiche', () => {
  const i = input({ partners: [{ ...input().partners[0]!, hideAddress: true }, input().partners[1]!] });
  const full = JSON.stringify(buildStatutes(i).sections);
  assert.match(full, /M. Jean DUPONT, né le 1er mai 1980 à Paris, de nationalité française, demeurant 1 rue A, Paris/);
  const occ = buildStatutes(i, { occulted: true });
  const t = JSON.stringify(occ.sections);
  assert.match(t, /M. Jean DUPONT, né le 1er mai 1980 à Paris, de nationalité française, demeurant \[adresse personnelle occultée/);
  assert.match(t, /Mme Anne DUPONT, née le 2 mars 1982 à Lyon, de nationalité française, demeurant 1 rue A, Paris/);
  assert.match(occ.fileName, /version-occultee\.pdf$/);
  const sheet = JSON.stringify(dossierSheet({ ...i, mode: 'modele' } as SciDossier).sections);
  assert.match(sheet, /Confidentialité des adresses personnelles/);
  assert.match(sheet, /2024-537/);
});

test('ajouts du 22/12 inspirés des statuts Legalstart (9 clauses)', () => {
  const t = JSON.stringify(buildStatutes(input()).sections);
  assert.match(t, /M\. Jean DUPONT déclare accepter les fonctions de gérant et n’être frappé d’aucune incompatibilité/); // 1
  assert.doesNotMatch(t, /Les associés donnent mandat/, 'pas de mandat sans projet déclaré'); // 2
  assert.match(t, /Si la société se trouve dépourvue de gérant, tout associé peut réunir les associés/); // 3
  assert.match(t, /droit de préférence à la souscription des parts nouvelles/); // 4
  assert.match(t, /ou tenu sous forme électronique/); // 5
  assert.match(t, /certifiés conformes par un gérant/); // 5
  assert.match(t, /convocation verbale et sans délai si tous les associés/); // 6
  assert.match(t, /déléguer par écrit une partie de ses pouvoirs/); // 7
  assert.match(t, /habilitée à modifier les statuts en conséquence/); // 8
  assert.match(t, /première mise à jour des statuts suivant l’immatriculation/); // 9
  assert.match(t, /complétée pour l’associé gérant par « et des fonctions de gérant »/);
  // 2. mandat déterminé : seulement si adresse et prix sont donnés
  const m = JSON.stringify(buildStatutes(input({ preMandate: { address: '3 rue B, 94300 Vincennes', maxPrice: 320000, loanAmount: 280000, loanYears: 25, loanRate: 3.9 } })).sections);
  assert.match(m, /Les associés donnent mandat à M\. Jean DUPONT/);
  assert.match(m, /3 rue B, 94300 Vincennes, au prix maximum de 320 000 euros ; demander et accepter un prêt d’un montant maximum de 280 000 euros, sur une durée maximale de 25 ans et à un taux maximal de 3,9 % hors assurance/);
  assert.doesNotMatch(JSON.stringify(buildStatutes(input({ preMandate: { address: '3 rue B', maxPrice: null } })).sections), /donnent mandat/);
});
