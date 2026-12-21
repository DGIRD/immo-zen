/**
 * Statuts fictifs générés avec le modèle Immo-Zen, une configuration par fichier, pour relecture par l'avocat
 * (toutes les options du questionnaire sont couvertes au moins une fois). Noms, adresses et numéros inventés.
 * Usage : node --experimental-strip-types scripts/statuts-exemples.ts [dossier de sortie]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as lib from 'pdf-lib';
import { buildDocPdf } from '../src/domain/docPdf.ts';
import {
  buildStatutes, checkStatutes, emptyPartner, pendingClauses, STATUTES_DEFAULTS, STATUTES_MODEL_VERSION, type Partner, type SciStatutesInput,
} from '../src/domain/sciStatutes.ts';

const out = process.argv[2] ?? 'test-results/statuts-exemples';
mkdirSync(out, { recursive: true });

const person = (o: Partial<Partner>): Partner => ({
  ...emptyPartner(), birthDate: '1978-03-14', birthPlace: 'Créteil (94)', address: '8 allée des Érables, 94300 Vincennes', ...o,
});
const holding = (name: string, cash: number, rep: string): Partner => ({
  ...emptyPartner(), kind: 'societe', cash,
  company: { name, form: 'SAS', capital: 5000, seat: '21 boulevard Fictif, 75012 Paris', rcsCity: 'Paris', siren: '901234567', representative: rep, representativeRole: 'président' },
});
const base = (o: Partial<SciStatutesInput>): SciStatutesInput => ({
  ...STATUTES_DEFAULTS, seat: '8 allée des Érables, 94300 Vincennes', signPlace: 'Vincennes', signDate: '2027-01-15', ...o,
});

const cases: { file: string; title: string; what: string[]; input: SciStatutesInput }[] = [
  {
    file: '01-sci-ir-deux-associes.pdf', title: 'SCI à l’IR, deux associés, configuration par défaut',
    what: ['IR (location nue)', 'apports en numéraire', 'cessions libres entre associés, agrément des tiers', 'majorité des deux tiers', 'gérant associé, gratuit', 'tout emprunt soumis aux associés'],
    input: base({ name: 'SCI Les Érables', managers: ['M. Marc LEFICTIF'], partners: [
      person({ firstName: 'Marc', lastName: 'Lefictif', cash: 600 }),
      person({ civility: 'Mme', firstName: 'Julie', lastName: 'Exemplaire', birthPlace: 'Lyon (69)', cash: 400 }),
    ] }),
  },
  {
    file: '02-sci-is-epoux-communaute.pdf', title: 'SCI à l’IS, époux communs en biens et tiers associé',
    what: ['option IS', 'époux marié sous la communauté : intervention du conjoint qui renonce (art. 1832-2), signature distincte', 'agrément pour toute cession', 'unanimité', 'emprunts libres jusqu’à 150 000 €', 'gérance rémunérée', 'premier exercice clos le 31/12/2027', 'préavis des comptes courants de 6 mois'],
    input: base({ name: 'SCI Horizon Test', taxRegime: 'is', approval: 'tous', majority: 'unanimite', borrowLimit: 150_000, managerPaid: true, firstYearEnd: '2027-12-31', currentAccountNotice: 6,
      managers: ['M. Paul DUPREFICTIF'], partners: [
        person({ firstName: 'Paul', lastName: 'Duprefictif', marital: 'marie_communaute', spouseName: 'Mme Claire DUPREFICTIF', spouseCivility: 'Mme', cash: 7000 }),
        person({ firstName: 'Hugo', lastName: 'Duprefictif', birthDate: '1982-07-01', marital: 'celibataire', cash: 3000 }),
      ] }),
  },
  {
    file: '03-sci-ir-apport-immeuble-cogerance.pdf', title: 'SCI à l’IR, apport d’un appartement et deux cogérants',
    what: ['apport en nature d’un immeuble : PROJET pour le notaire (origine, charges, évaluation ; parts libérées à l’acte authentique)', 'apport en numéraire', 'cessions libres en famille', 'majorité des trois quarts', 'deux gérants', 'clôture au 30 juin', 'parts de 100 €'],
    input: base({ name: 'SCI Rue Imaginaire', approval: 'sauf_famille', majority: 'trois_quarts', yearEnd: '06-30', nominal: 100, preActs: 'Signature d’une promesse de bail pour un local de stockage, 2 rue Fictive, 75020 Paris (loyer 150 € par mois).',
      managers: ['Mme Sophie MARTINFICTIF', 'M. Luc MARTINFICTIF'], partners: [
        person({ civility: 'Mme', firstName: 'Sophie', lastName: 'Martinfictif', marital: 'pacse', spouseName: 'Luc Martinfictif', cash: 0,
          inKind: { description: 'un appartement de deux pièces de 42 m² au 3e étage, 5 rue Imaginaire, 75020 Paris, lot n° 14 de la copropriété, cadastré section AB n° 99', value: 180_000,
            origin: 'acquis le 12 avril 2016 par acte de Me Fictif, notaire à Paris, publié au service de la publicité foncière de Paris 4', encumbrances: 'aucune hypothèque ni inscription ; bien libre de toute occupation', valuation: 'avis de valeur de l’agence Exemple Immobilier du 5 janvier 2027 et ventes comparables de la rue (DVF)' } }),
        person({ firstName: 'Luc', lastName: 'Martinfictif', marital: 'pacse', spouseName: 'Sophie Martinfictif', cash: 20_000 }),
      ] }),
  },
  {
    file: '04-sci-is-associe-holding.pdf', title: 'SCI à l’IS, associé personne morale (holding) gérante',
    what: ['associé personne morale : comparution, représentant, signature', 'holding gérante', 'option IS', 'CLAUSE NOUVELLE À VALIDER'],
    input: base({ name: 'SCI Patrimoine Fictif', taxRegime: 'is', managers: ['Fictive Holding'], partners: [
      holding('Fictive Holding', 9900, 'M. Alain FICTIF'),
      person({ firstName: 'Alain', lastName: 'Fictif', cash: 100 }),
    ] }),
  },
  {
    file: '05-sci-ir-demembrement-familial.pdf', title: 'SCI familiale à l’IR : parents usufruitiers, enfants nus-propriétaires',
    what: ['parts démembrées : usufruit indivis des deux parents (mandataire commun : Henri), nue-propriété de chaque enfant', 'valeurs selon le barème de l’art. 669 (usufruit 40 % : plus jeune usufruitier 69 ans), fonds des enfants reçus par donation déclarée', 'droit de vote : règle légale (nu-propriétaire, sauf affectation des bénéfices)', 'parents gérants', 'CLAUSE NOUVELLE À VALIDER'],
    input: base({ name: 'SCI Famille Exemple', approval: 'sauf_famille', managers: ['M. Henri EXEMPLE', 'Mme Rose EXEMPLE'],
      partners: [
        person({ firstName: 'Henri', lastName: 'Exemple', birthDate: '1955-05-05', marital: 'marie_separation', spouseName: 'Rose Exemple', cash: 1000 }),
        person({ civility: 'Mme', firstName: 'Rose', lastName: 'Exemple', birthDate: '1957-09-09', marital: 'marie_separation', spouseName: 'Henri Exemple', cash: 1000 }),
        person({ civility: 'Mme', firstName: 'Léa', lastName: 'Exemple', birthDate: '1990-01-20', cash: 0 }),
        person({ firstName: 'Tom', lastName: 'Exemple', birthDate: '1993-11-02', cash: 0 }),
      ],
      lots: [
        { usufructuaries: [0, 1], bareOwner: 2, cash: 4000, usufructValue: 1600, bareValue: 2400, valuation: 'bareme', bareFunds: 'donation', mandatary: 0 },
        { usufructuaries: [0, 1], bareOwner: 3, cash: 4000, usufructValue: 1600, bareValue: 2400, valuation: 'bareme', bareFunds: 'donation', mandatary: 0 },
      ],
      dismemberVote: 'legal' }),
  },
  {
    file: '06-sci-is-demembrement-vote-usufruitier-gerant-tiers.pdf', title: 'SCI à l’IS : démembrement avec vote de l’usufruitier, gérant non associé',
    what: ['parts démembrées : un usufruitier, un nu-propriétaire', 'droit de vote : usufruitier pour les décisions ordinaires', 'gérant non associé (identité complète, filiation, acceptation des fonctions)', 'option IS', 'CLAUSE NOUVELLE À VALIDER'],
    input: base({ name: 'SCI Transmission Test', taxRegime: 'is', dismemberVote: 'usufruitier', managers: ['M. Victor TIERSFICTIF'],
      thirdManager: { civility: 'M.', firstName: 'Victor', lastName: 'Tiersfictif', birthDate: '1970-02-02', birthPlace: 'Nantes (44)', nationality: 'française', address: '3 quai Fictif, 44000 Nantes', fatherName: 'Jean Tiersfictif', motherName: 'Anne Leblanc' },
      partners: [
        person({ civility: 'Mme', firstName: 'Odile', lastName: 'Transmis', birthDate: '1950-04-04', marital: 'veuf', cash: 500 }),
        person({ firstName: 'Bruno', lastName: 'Transmis', birthDate: '1980-08-08', cash: 500 }),
      ],
      lots: [{ usufructuaries: [0], bareOwner: 1, cash: 9000, usufructValue: 2700, bareValue: 6300, valuation: 'bareme', bareFunds: 'propres' }] }),
  },
  {
    file: '07-sci-is-configuration-complete.pdf', title: 'SCI à l’IS : holding, époux communs en biens et démembrement',
    what: ['associé personne morale', 'époux communs en biens (renonciation)', 'parts démembrées', 'agrément pour toute cession, trois quarts', 'plafond d’emprunt de 200 000 € sur l’encours total', 'usufruit évalué à sa valeur économique', 'CLAUSES NOUVELLES À VALIDER'],
    input: base({ name: 'SCI Combinaison Fictive', taxRegime: 'is', approval: 'tous', majority: 'trois_quarts', borrowLimit: 200_000, borrowBasis: 'encours', managers: ['M. Gilles COMBINE'], partners: [
      person({ firstName: 'Gilles', lastName: 'Combine', marital: 'marie_communaute', spouseName: 'Mme Nadia COMBINE', spouseCivility: 'Mme', cash: 2000 }),
      holding('Combine Invest', 5000, 'M. Gilles COMBINE'),
      person({ civility: 'Mme', firstName: 'Inès', lastName: 'Combine', birthDate: '2001-06-06', cash: 0 }),
    ], lots: [{ usufructuaries: [0], bareOwner: 2, cash: 3000, usufructValue: 1800, bareValue: 1200, valuation: 'economique', bareFunds: 'propres' }] }),
  },
  {
    file: '08-sci-ir-capital-sur-appel.pdf', title: 'SCI à l’IR, capital versé plus tard sur appel du gérant',
    what: ['apports en numéraire souscrits mais non versés à la signature', 'libération sur appel de la gérance (préavis de 15 jours, intérêt de retard art. 1843-3)', 'pas d’attestation de dépôt ni d’annexe', 'CLAUSE NOUVELLE À VALIDER'],
    input: base({ name: 'SCI Appel Fictif', cashPaid: 'appel', managers: ['Mme Claire APPELFICTIF'], partners: [
      person({ civility: 'Mme', firstName: 'Claire', lastName: 'Appelfictif', cash: 500 }),
      person({ firstName: 'Denis', lastName: 'Appelfictif', birthDate: '1975-10-10', cash: 500 }),
    ] }),
  },
];

const index: string[] = [`# Statuts fictifs à faire vérifier (modèle ${STATUTES_MODEL_VERSION})`, '', 'Personnes, sociétés, adresses et numéros inventés. Chaque fichier couvre une configuration du questionnaire.', 'Corrections de l’audit du 21/12/2026 : voir REPONSE-AUDIT.md.', ''];
for (const c of cases) {
  const check = checkStatutes(c.input);
  if (check.errors.length) throw new Error(`${c.file} : ${check.errors.join(' ; ')}`);
  const doc = buildStatutes(c.input);
  const pending = pendingClauses(c.input);
  const bytes = await buildDocPdf(lib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, airy: true,
    footer: `EXEMPLE FICTIF ${c.file.slice(0, 2)} – modèle Immo-Zen${pending.length ? ' – clauses à valider : ' + pending.join(', ') : ''}` });
  writeFileSync(join(out, c.file), bytes);
  index.push(`## ${c.file} – ${c.title}`, ...c.what.map((w) => `- ${w}`), ...check.warnings.filter((w) => /seul\(e\)/.test(w)).map((w) => `- Contrôle des voix : ${w}`), '');
}
writeFileSync(join(out, 'LISEZ-MOI.md'), index.join('\n'));
console.log(`${cases.length} exemples écrits dans ${out}`);
