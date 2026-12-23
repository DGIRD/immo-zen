import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HELP_TOPICS, helpCorpus, searchHelp } from '../supabase/functions/_shared/help.ts';
import { SCREENS, splitScreens } from '../supabase/functions/_shared/assistantScreens.ts';
import { adviceFor, PAGE_REQUESTS } from '../src/domain/assistantHints.ts';
import type { HomeAction } from '../src/domain/home.ts';
import { NAV } from '../src/ui/nav.ts';

/** Écrans visibles de tous (hors administration et gestion déléguée). */
const PAGES = NAV.filter((n) => !n.adminOnly).map((n) => n.key);

test('aide : chaque écran du menu a sa fiche, avec une question proposée et des demandes pour l’assistant', () => {
  for (const key of PAGES) {
    const topics = HELP_TOPICS.filter((t) => t.pages.includes(key));
    assert.ok(topics.length, `écran « ${key} » sans fiche d’aide : compléter supabase/functions/_shared/help.ts avant la mise en ligne`);
    assert.ok(topics.some((t) => t.questions?.length), `écran « ${key} » sans question proposée`);
    const asks = PAGE_REQUESTS[key];
    assert.ok(asks && asks.length >= 2 && asks.length <= 3, `écran « ${key} » : 2 ou 3 demandes dans src/domain/assistantHints.ts`);
  }
});

test('aide : tous les écrans de l’application sont connus du menu ou de cette liste', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const routes = new Set([...app.matchAll(/\ba === '([a-z-]+)'/g)].map((m) => m[1]!));
  // pages publiques, sous-pages d'un écran du menu et administration
  const known = new Set(['signer', 'candidater', 'assurance', 'nouveau-mot-de-passe', 'espace-locataire', 'bien', 'baux', 'simulateur', 'declaration', 'synthese', 'abonnement', 'admin', 'gestion']);
  const nav = new Set(NAV.map((n) => n.path.slice(1).split('?')[0]));
  for (const r of routes) assert.ok(nav.has(r) || known.has(r), `nouvel écran « ${r} » : ajouter sa fiche d’aide, puis le déclarer ici s’il n’est pas au menu`);
});

test('aide : les liens des fiches et des boutons mènent à un écran existant', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const links = [...HELP_TOPICS.flatMap((t) => t.actions ?? []), ...Object.values(SCREENS)];
  for (const l of links) {
    const first = l.path.slice(1).split(/[/?]/)[0]!;
    assert.ok(first === '' || app.includes(`a === '${first}'`), l.path);
  }
});

/** Question d'un utilisateur → fiche attendue en premier, sans l'IA (aide intégrée). */
const EXPECTED: [string, string][] = [
  ['Où en sont mes loyers ce mois-ci ?', 'loyers'],
  ['Quel bien me rapporte le moins ?', 'mes-biens'],
  ['Quels travaux et entretien ai-je faits par bien ?', 'depenses'],
  ['Quelles quittances me reste-t-il à émettre ?', 'quittances'],
  ['Mon locataire n’a pas payé, que faire ?', 'relances'],
  ['Prépare le bail de mon nouveau locataire', 'baux'],
  ['J’ai reçu 1 200 € de loyer, enregistre-le', 'loyers'],
  ['Ajoute une dépense de 85 € de plombier', 'depenses'],
  ['Quel sera le nouveau loyer après révision ?', 'revision'],
  ['Comment faire signer un bail à distance ?', 'signature-electronique'],
  ['Comment recevoir les dossiers des candidats ?', 'candidatures'],
  ['Comment demander l’attestation d’assurance ?', 'attestation-assurance'],
  ['Puis-je créer une SCI ici et combien ça coûte ?', 'creer-sci'],
  ['Vaut-il mieux du LMNP ou une SCI à l’IS ?', 'choisir-structure'],
  ['Quel est mon cash-flow mensuel ?', 'mes-biens'],
  ['Combien me reste-t-il à rembourser ?', 'mes-biens'],
  ['Quelles cases remplir pour une déclaration LMNP au réel ?', 'fiscal'],
  ['Comment donner congé à mon locataire pour vendre un meublé ?', 'fin-de-bail'],
  ['Compare mes deux meilleurs projets', 'prospection'],
  ['Quel loyer maximum pour un 40 m² à Paris 19e ?', 'encadrement-complement'],
  ['Comment supprimer mon compte ?', 'supprimer-compte'],
  ['Quel est le prix de l’abonnement et à partir de quand ?', 'abonnement'],
  // sans rapport avec un écran précis, ou formulées autrement
  ['Comment inviter mon locataire dans son espace ?', 'espace-locataire'],
  ['Comment importer mes loyers depuis Excel ?', 'import-loyers'],
  ['Comment importer mon relevé bancaire ?', 'import-depenses'],
  ['Comment amortir un meuble ?', 'amortissements'],
  ['Comment changer mon mot de passe ?', 'compte'],
  ['Comment préparer un dossier pour la banque ?', 'dossiers-banque'],
  ['Que peut faire l’assistant ?', 'assistant'],
];

test('aide sans l’IA : la bonne fiche arrive en premier pour les questions de l’audit', () => {
  const wrong = EXPECTED.map(([q, id]) => [q, id, searchHelp(q)[0]?.id ?? 'aucune'] as const).filter(([, id, got]) => id !== got);
  assert.deepEqual(wrong, []);
  assert.deepEqual(searchHelp('recette de la tarte aux pommes'), [], 'hors sujet : aucune fiche');
  assert.deepEqual(searchHelp('quel temps fera-t-il demain ?'), []);
});

test('aide : les réponses attendues figurent dans la documentation donnée à l’assistant', () => {
  const doc = helpCorpus();
  for (const re of [/1er mars 2027/, /Choisir la structure/, /99 € HT/, /3 mois pour un meublé/, /Supprimer mon compte/, /attestation d'assurance/, /Candidatures/, /capital restant dû/, /5NA/, /plafond/, /ne permet pas de le remplir/]) assert.match(doc, re);
});

test('repères d’écran : boutons connus seulement, retirés du texte, écran du sujet à défaut', () => {
  const a = splitScreens('Il reste **700 €**.\n\n[[ecran:loyers]] [[bail:l1]]');
  assert.equal(a.text, 'Il reste **700 €**.');
  assert.deepEqual(a.links.map((l) => l.path), ['/loyers', '/baux/l1']);
  assert.deepEqual(splitScreens('Voilà. [[ecran:toString]] [[bien:../admin]] [[lien:https://exemple.fr]]'), { text: 'Voilà.', links: [] });
  assert.deepEqual(splitScreens('Voilà.', ['quittances']).links, [SCREENS.quittances]);
  assert.equal(splitScreens('[[ecran:loyers]][[ecran:loyers]][[ecran:biens]][[ecran:depenses]][[ecran:documents]]').links.length, 3);
});

test('conseil selon l’écran : première action utile, limitée à l’écran affiché', () => {
  const act = (key: string, kind: HomeAction['kind']): HomeAction => ({ key, kind, at: '2026-12-01', late: false, title: key, detail: '', cta: '', to: '/' });
  const list = [act('loyer:1', 'loyer'), act('visite:1', 'visite'), act('relance:p', 'relance'), act('contact:c', 'relance')];
  assert.equal(adviceFor('dashboard', list)?.key, 'loyer:1');
  assert.equal(adviceFor('prospection', list)?.key, 'visite:1');
  assert.equal(adviceFor('contacts', list)?.key, 'contact:c');
  assert.equal(adviceFor('depenses', list), null);
  assert.equal(adviceFor('loyers', []), null);
});
