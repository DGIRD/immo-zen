import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELP_TOPICS, searchHelp } from '../supabase/functions/_shared/help.ts';
import { NAV } from '../src/ui/nav.ts';

const cases: [string, string, string?][] = [
  ['Comment importer mes loyers depuis Excel ?', 'import-loyers', 'loyers'],
  ['Comment réviser le loyer avec l’IRL ?', 'revision'],
  ['Pourquoi je ne vois pas les amortissements ?', 'amortissements', 'fiscal'],
  ['Comment créer un bail ?', 'baux'],
  ['Comment générer le contrat de bail meublé en PDF ?', 'contrat-bail'],
  ['Comment inviter mon locataire à son espace ?', 'espace-locataire'],
  ['Où déclarer ma liasse 2031 sur l’espace professionnel ?', 'fiscal'],
  ['Quelles cases remplir pour ma déclaration ?', 'fiscal'],
  ['Comment supprimer plusieurs dépenses ?', 'depenses', 'depenses'],
  ['Comment ajouter un bien en prospection ?', 'prospection'],
  ['Ajouter un rappel de charges sur une quittance', 'quittances'],
  ['Comment renseigner mon crédit ?', 'mes-biens', 'biens'],
  ['Comment importer mon relevé bancaire ?', 'import-depenses', 'depenses'],
  ['Par où commencer ?', 'demarrer', 'dashboard'],
  ['code postal automatique', 'adresses'],
  ['Comment est calculé le cash-flow ?', 'simulateur', 'simulateur'],
  // audit du 23/12/2026 : fonctions récentes et questions courantes
  ['Recevoir des candidatures', 'candidatures'],
  ['Comment calculer ma rentabilité ?', 'simulateur'],
  ['Faire un état des lieux', 'fin-de-bail'],
  ['Déclarer mes revenus de location meublée', 'fiscal'],
  ['Mon locataire n’a pas payé son loyer', 'relances'],
  ['Ajouter mon appartement', 'mes-biens'],
  ['Créer une SCI', 'creer-sci'],
  ['Faire une offre d’achat', 'dossiers-banque'],
  ['Supprimer mon compte', 'supprimer-compte'],
  ['Ajouter un colocataire', 'baux', 'locataires'],
  ['Attestation d’assurance', 'attestation-assurance'],
  ['Donner congé à mon locataire', 'fin-de-bail'],
  ['Augmenter le loyer', 'revision'],
  ['Faire signer un bail à distance', 'signature-electronique'],
  ['Comparer LMNP et SCI', 'choisir-structure'],
  ['Quel est le prix de l’abonnement ?', 'abonnement'],
];

test('aide : chaque question type trouve le bon sujet en premier', () => {
  for (const [q, id, page] of cases) assert.equal(searchHelp(q, page)[0]?.id, id, q);
});

test('aide : chaque rubrique du menu a son sujet et ses liens mènent à une page existante', () => {
  for (const n of NAV.filter((x) => !x.adminOnly)) assert.ok(HELP_TOPICS.some((t) => t.pages.includes(n.key)), `rubrique sans aide : ${n.label}`);
  const paths = new Set(NAV.map((n) => n.path));
  for (const id of ['candidatures', 'signature-electronique', 'creer-sci', 'choisir-structure', 'societes']) {
    for (const a of HELP_TOPICS.find((t) => t.id === id)!.actions!) assert.ok(paths.has(a.path), `${id} : ${a.path}`);
  }
});

test('aide : question hors sujet sans réponse inventée, questions proposées valides', () => {
  assert.equal(searchHelp('recette de la tarte aux pommes').length, 0);
  for (const t of HELP_TOPICS) for (const q of t.questions ?? []) assert.ok(searchHelp(q, t.pages[0]).length > 0, `question proposée sans réponse : ${q}`);
});
