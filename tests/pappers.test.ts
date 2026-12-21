import { test } from 'node:test';
import assert from 'node:assert/strict';
import { departementFromAddress, noticeHtml, pappersClient, pappersConfig, PappersError, pickSciConstitution, priceCents } from '../supabase/functions/_shared/pappers.ts';
import { annonceEngine, AnnonceError, type OrderRow, type Store } from '../supabase/functions/_shared/annonceLegale.ts';

test('département du siège : dernier code postal, Corse et outre-mer', () => {
  assert.equal(departementFromAddress('98 rue Pasteur, 94120 Fontenay-sous-Bois'), '94');
  assert.equal(departementFromAddress('12 avenue des 10000 jours, 75011 Paris'), '75');
  assert.equal(departementFromAddress('1 cours Napoléon, 20000 Ajaccio'), '2A');
  assert.equal(departementFromAddress('Bastia 20200'), '2B');
  assert.equal(departementFromAddress('Saint-Denis 97400'), '974');
  assert.equal(departementFromAddress('Monaco 98000'), null);
  assert.equal(departementFromAddress('sans code postal'), null);
});

test('type « constitution de SCI » choisi dans la liste Pappers', () => {
  const types = [
    { id: '1', nom: 'Constitution SAS', categorie: 'Constitution' },
    { id: '2', nom: 'Constitution de société civile', categorie: 'Constitution' },
    { id: '3', nom: 'Constitution SCI', categorie: 'Constitution' },
    { id: '4', nom: 'Transfert de siège SCI', categorie: 'Modification' },
  ];
  assert.equal(pickSciConstitution(types)?.id, '3');
  assert.equal(pickSciConstitution(types.filter((t) => t.id !== '3'))?.id, '2');
  assert.equal(pickSciConstitution([types[0]!, types[3]!]), null);
});

test('texte de l’annonce : paragraphes, intitulés en gras, caractères spéciaux remplacés et échappés', () => {
  const html = noticeHtml('Avis de constitution. Par acte du 01/01/2027 :\nDénomination : SCI L’Étoile « A&B ».\nCapital : 1\u202f000 euros.\n\n');
  assert.equal(html, '<p>Avis de constitution. Par acte du 01/01/2027 :</p><p><b>Dénomination :</b> SCI L\'Étoile "A&amp;B".</p><p><b>Capital :</b> 1 000 euros.</p>');
  assert.ok(!/<(?!\/?(p|b)>)/.test(html), 'seules les balises p et b');
});

test('prix HT en texte → centimes', () => {
  assert.equal(priceCents('191,00'), 19100);
  assert.equal(priceCents('193.2'), 19320);
  assert.equal(priceCents('191 €'), 19100);
  assert.equal(priceCents(''), null);
});

test('configuration : test par défaut, clé exigée selon le mode', () => {
  assert.deepEqual(pappersConfig((k) => ({ PAPPERS_SERVICES_API_KEY_TEST: 'kt' } as Record<string, string>)[k]), { mode: 'test', key: 'kt' });
  assert.deepEqual(pappersConfig((k) => ({ PAPPERS_SERVICES_MODE: 'Production', PAPPERS_SERVICES_API_KEY: 'kp' } as Record<string, string>)[k]), { mode: 'production', key: 'kp' });
  assert.ok('error' in pappersConfig((k) => ({ PAPPERS_SERVICES_MODE: 'production', PAPPERS_SERVICES_API_KEY_TEST: 'kt' } as Record<string, string>)[k]));
});

type Call = { url: string; method: string; auth: string; body?: string };
function fakeFetch(routes: Record<string, (u: URL) => { status?: number; json?: unknown; bytes?: Uint8Array }>, calls: Call[]) {
  return async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const u = new URL(url);
    calls.push({ url, method: init?.method ?? 'GET', auth: init?.headers?.Authorization ?? '', body: init?.body });
    const key = `${init?.method ?? 'GET'} ${u.pathname.replace('/v1/annonces-legales', '')}`.replace(/\/annonces\/\d+$/, '/annonces/:id');
    const r = routes[key]?.(u) ?? { status: 404, json: { message: 'absent' } };
    const status = r.status ?? 200;
    return {
      ok: status < 400, status,
      text: async () => JSON.stringify(r.json ?? {}), json: async () => r.json,
      arrayBuffer: async () => (r.bytes ?? new Uint8Array()).buffer as ArrayBuffer,
    };
  };
}

test('client : URL de test, clé dans l’en-tête et jamais dans l’URL, erreurs traduites', async () => {
  const calls: Call[] = [];
  const c = pappersClient({ mode: 'test', key: 'secret', fetch: fakeFetch({ 'GET /journaux': () => ({ json: [{ id: 'j', nom: 'Le Journal' }] }), 'POST /devis': () => ({ status: 401 }) }, calls) });
  assert.deepEqual(await c.journaux('94'), [{ id: 'j', nom: 'Le Journal' }]);
  assert.match(calls[0]!.url, /^https:\/\/test-api-services\.pappers\.fr\/v1\/annonces-legales\/journaux\?departement=94$/);
  assert.equal(calls[0]!.auth, 'Bearer secret');
  await assert.rejects(c.devis({ id_journal: 'j', id_annonce: 't', departement: '94', contenu: '<p>x</p>' }), (e: unknown) => e instanceof PappersError && /Clé Pappers Services refusée/.test(e.message));
  assert.ok(calls.every((x) => !x.url.includes('secret')));
});

const PDF = new TextEncoder().encode('%PDF-1.7 attestation');
function memoryStore(status = 'envoye') {
  const orders: OrderRow[] = [];
  const docs: { owner: string; path: string }[] = [];
  const pieces: Record<string, unknown> = {};
  const steps: string[] = [];
  const store: Store = {
    dossier: async (id) => (id === 'd1' ? { id: 'd1', user_id: 'client', name: 'SCI Les Tilleuls', status, data: { seat: '98 rue Pasteur, 94120 Fontenay-sous-Bois' } } : null),
    orders: async (id) => orders.filter((o) => o.dossier_id === id),
    lock: async (row) => {
      if (orders.some((o) => o.dossier_id === row.dossier_id && o.mode === row.mode && !['Annulée', 'Échec'].includes(o.status))) return null;
      const o = { ...row, id: `o${orders.length + 1}`, status: 'Commande en cours', id_commande: null, price_cents: null, publication_date: null, closing_date: null, notice_number: null, attestation_doc: null, justificatif_doc: null, error: null, created_at: '' } as OrderRow;
      orders.push(o); return o;
    },
    update: async (id, patch) => { const o = orders.find((x) => x.id === id)!; Object.assign(o, patch); return { ...o }; },
    saveDocument: async (owner, path, _b, title) => { docs.push({ owner, path }); return { doc: `doc${docs.length}`, path, title }; },
    setPiece: async (_d, key, p) => { pieces[key] = p; },
    markAnnonce: async (_d, note) => { steps.push(note); },
  };
  return { store, orders, docs, pieces, steps };
}
const annonceOk = { id_commande: 4242, type_annonce: 'Constitution SCI', statut: 'En cours', journal_publication: 'Le Journal du 94', prix_total_ht: '191,00', date_publication: '2027-01-08', date_bouclage: '2027-01-06' };

test('commande en production : publiée, attestation rangée chez le client, dossier passé à « annonce », double commande refusée', async () => {
  const calls: Call[] = [];
  const client = pappersClient({ mode: 'production', key: 'k', fetch: fakeFetch({ 'POST /publication': () => ({ json: annonceOk }), 'GET /attestation': () => ({ bytes: PDF }) }, calls) });
  const m = memoryStore();
  const e = annonceEngine({ client, store: m.store, adminId: 'admin' });
  const o = await e.order({ dossier: 'd1', id_journal: 'j94', id_annonce: 't3', contenu: 'Avis de constitution.\nDénomination : SCI Les Tilleuls.' });
  assert.equal(o.id_commande, 4242);
  assert.equal(o.price_cents, 19100);
  assert.equal(o.attestation_doc, 'doc1');
  assert.equal(m.docs[0]!.owner, 'client');
  assert.match(m.docs[0]!.path, /^client\/sci\/d1\/attestation-annonce-production-4242\.pdf$/);
  assert.ok(m.pieces.annonce);
  assert.match(m.steps[0]!, /Le Journal du 94, parution prévue le 08\/01\/2027/);
  const pub = new URL(calls.find((c) => c.method === 'POST')!.url);
  assert.equal(pub.searchParams.get('departement'), '94');
  const sent = JSON.parse(calls.find((c) => c.method === 'POST')!.body!);
  assert.equal(sent.departement, '94', 'paramètres aussi dans le corps JSON');
  assert.equal(sent.id_annonce, 't3');
  assert.equal(pub.searchParams.get('contenu'), '<p>Avis de constitution.</p><p><b>Dénomination :</b> SCI Les Tilleuls.</p>');
  await assert.rejects(e.order({ dossier: 'd1', id_journal: 'j94', id_annonce: 't3', contenu: 'Avis de constitution.\nDénomination : SCI Les Tilleuls.' }), (x: unknown) => x instanceof AnnonceError && x.status === 409);
});

test('commande d’essai : attestation chez l’administrateur, client ni prévenu ni modifié', async () => {
  const client = pappersClient({ mode: 'test', key: 'k', fetch: fakeFetch({ 'POST /publication': () => ({ json: annonceOk }), 'GET /attestation': () => ({ bytes: PDF }) }, []) });
  const m = memoryStore();
  await annonceEngine({ client, store: m.store, adminId: 'admin' }).order({ dossier: 'd1', id_journal: 'j', id_annonce: 't', contenu: 'Avis de constitution de la SCI Les Tilleuls, essai.' });
  assert.equal(m.docs[0]!.owner, 'admin');
  assert.deepEqual(m.pieces, {});
  assert.deepEqual(m.steps, []);
});

test('échec de publication : commande marquée « Échec », verrou levé', async () => {
  const client = pappersClient({ mode: 'production', key: 'k', fetch: fakeFetch({ 'POST /publication': () => ({ status: 402 }) }, []) });
  const m = memoryStore();
  const e = annonceEngine({ client, store: m.store, adminId: 'admin' });
  await assert.rejects(e.order({ dossier: 'd1', id_journal: 'j', id_annonce: 't', contenu: 'Avis de constitution de la SCI Les Tilleuls.' }), /Solde Pappers Services insuffisant/);
  assert.equal(m.orders[0]!.status, 'Échec');
  assert.equal(m.steps.length, 0);
});

test('brouillon et dossier déjà déposé : commande refusée', async () => {
  const client = pappersClient({ mode: 'production', key: 'k', fetch: fakeFetch({}, []) });
  for (const st of ['brouillon', 'depose']) {
    const m = memoryStore(st);
    await assert.rejects(annonceEngine({ client, store: m.store, adminId: 'a' }).order({ dossier: 'd1', id_journal: 'j', id_annonce: 't', contenu: 'Avis de constitution de la SCI.' }), AnnonceError);
  }
});

test('suivi : statut relu, justificatif rangé une fois publiée', async () => {
  let statut = 'En cours';
  const client = pappersClient({ mode: 'production', key: 'k', fetch: fakeFetch({
    'POST /publication': () => ({ json: annonceOk }), 'GET /attestation': () => ({ bytes: PDF }),
    'GET /annonces/:id': () => ({ json: { ...annonceOk, date_publication: statut === 'Publiée' ? '2027-01-08' : 'En attente de publication', statut, numero_annonce: statut === 'Publiée' ? 'N-77' : undefined } }),
    'GET /justificatif': () => ({ bytes: PDF }),
  }, []) });
  const m = memoryStore();
  const e = annonceEngine({ client, store: m.store, adminId: 'admin' });
  await e.order({ dossier: 'd1', id_journal: 'j', id_annonce: 't', contenu: 'Avis de constitution de la SCI Les Tilleuls.' });
  const pending = await e.refresh('d1');
  assert.equal(pending!.justificatif_doc, null);
  assert.equal(pending!.publication_date, '2027-01-08', 'date prévue conservée');
  statut = 'Publiée';
  const o = await e.refresh('d1');
  assert.equal(o!.notice_number, 'N-77');
  assert.equal(o!.justificatif_doc, 'doc2');
  assert.ok(m.pieces.justificatif_annonce);
});

test('préparation : département, journaux, type proposé ; siège sans code postal refusé', async () => {
  const client = pappersClient({ mode: 'test', key: 'k', fetch: fakeFetch({
    'GET /journaux': (u) => ({ json: u.searchParams.get('departement') === '94' ? [{ id: 'j94', nom: 'Le Journal du 94' }] : [] }),
    'GET /types-annonces': () => ({ json: [{ id: '3', nom: 'Constitution SCI', categorie: 'Constitution' }, { id: '9', nom: 'Dissolution', categorie: 'Dissolution' }] }),
  }, []) });
  const m = memoryStore();
  const p = await annonceEngine({ client, store: m.store, adminId: 'a' }).prepare('d1');
  assert.equal(p.departement, '94');
  assert.equal(p.type?.id, '3');
  assert.deepEqual(p.types.map((t) => t.id), ['3']);
  const m2 = memoryStore();
  m2.store.dossier = async () => ({ id: 'd1', user_id: 'c', name: 'X', status: 'envoye', data: { seat: 'Paris' } });
  await assert.rejects(annonceEngine({ client, store: m2.store, adminId: 'a' }).prepare('d1'), /Code postal du siège/);
});
