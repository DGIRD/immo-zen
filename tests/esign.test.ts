import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as pdfLib from 'pdf-lib';
import type { Lease, Property, Tenant } from '../src/data/types.ts';
import { buildContract, defaultContract, type ContractContext } from '../src/domain/leaseContract.ts';
import { buildDocPdf } from '../src/domain/docPdf.ts';
import { localEsignStore } from '../src/data/esign.ts';
import { createEsign, maskEmail, sha256Hex, TENANT_CONSENT, type SignBox } from '../supabase/functions/_shared/esign.ts';
import { parisDateTime, stampLine } from '../supabase/functions/_shared/esignPdf.ts';
import type { MailMessage } from '../supabase/functions/_shared/outbox.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}

const property = { id: 'p1', user_id: 'u1', title: 'T2 Lilas', status: 'acquis', address: '3 rue des Lilas', zip: '69003', city: 'Lyon', surface: 42.5, rooms: 2, dpe: 'D' } as unknown as Property;
const lease = {
  id: 'l1', user_id: 'u1', property_id: 'p1', label: null, furnished: false, start_date: '2026-11-01', end_date: null, rent_hc: 800, charges_amount: 60, charges_mode: 'provision',
  deposit_amount: 800, payment_day: 5, landlord_name: 'Paul Bailleur', landlord_address: '1 place Bellecour, 69002 Lyon', irl_enabled: true, irl_base_label: '2026-T2', irl_base_value: 147.12,
} as unknown as Lease;
const tenant = (last: string): Tenant => ({ id: last, user_id: 'u1', version: 1, created_at: '', updated_at: '', first_name: 'Léa', last_name: last, email: `${last.toLowerCase()}@example.test`, phone: null, notes: null, archived_at: null });

async function setup(clock: { t: number }) {
  const storage = new MemStorage();
  storage.setItem('immozen:demo:v1', JSON.stringify({ leases: [{ id: 'l1', property_id: 'p1', user_id: 'u1' }], documents: [] }));
  const store = localEsignStore(storage, { userEmail: () => 'paul@example.test', now: () => new Date(clock.t) });
  const d = store.read(); d.landlord = { image: PNG, signer_name: 'Paul Bailleur', updated_at: '' }; store.write(d);
  const mails: MailMessage[] = [];
  const esign = createEsign({ store, pdfLib, appUrl: 'https://immo-zen.fr/app', mail: async (m) => { mails.push(m); }, now: () => new Date(clock.t) });
  const ctx: ContractContext = { lease, property, tenants: [tenant('Martin'), tenant('Durand')], today: '2026-12-13', electronic: true };
  const doc = buildContract({ ...defaultContract(ctx), construction_period: '1949_1974', energy_cost_min: 900, energy_cost_max: 1300, energy_ref_year: 2025 }, ctx);
  const boxes: SignBox[] = [];
  const pdf = await buildDocPdf(pdfLib as never, { title: doc.title, subtitle: doc.subtitle, sections: doc.sections, signBoxes: boxes });
  return { storage, store, mails, esign, pdf, boxes, doc };
}
const meta = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 test' };

test('contrat pour signature électronique : pas de date ni de mention manuscrite, cadres de signature repérés', async () => {
  const { doc, boxes } = await setup({ t: Date.parse('2026-12-13T10:00:00Z') });
  const sign = doc.sections.at(-1)!;
  const text = sign.blocks.map((b) => (b.t === 'p' ? b.text : '')).join(' ');
  assert.match(text, /signé électroniquement/);
  assert.doesNotMatch(text, /lu et approuvé/);
  assert.equal(boxes.length, 3, 'bailleur + 2 locataires');
  assert.match(boxes[0]!.label, /bailleur/i);
  assert.ok(boxes.every((b) => b.width > 100 && b.height === 80));
});

test('heure de Paris avec secondes', () => {
  assert.equal(parisDateTime('2026-12-13T10:42:05.123Z'), '13/12/2026 à 11:42:05');
  assert.equal(parisDateTime('2026-07-01T22:00:00Z'), '02/07/2026 à 00:00:00');
  assert.equal(stampLine('2026-12-13T10:42:05Z'), 'Signé électroniquement le 13/12/2026 à 11:42:05 (heure de Paris)');
  assert.equal(maskEmail('martin@example.test'), 'ma••••@example.test');
});

test('procédure complète : bailleur, codes par e-mail, signatures horodatées, PDF scellé et dossier de preuve', async () => {
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
  const { store, mails, esign, pdf, boxes, storage } = await setup(clock);
  const tenants = [{ tenant_id: 'Martin', name: 'Léa Martin', email: 'martin@example.test', box: 1 }, { tenant_id: 'Durand', name: 'Léa Durand', email: 'durand@example.test', box: 2 }];
  const input = { lease_id: 'l1', title: 'Bail T2 Lilas', file_name: 'Contrat de location T2.pdf', landlord_name: 'Paul Bailleur', pdf, boxes, landlord: { email: 'paul@example.test', box: 0 }, tenants };
  const created = await esign.create('u1', meta, input);
  assert.equal(created.links.length, 2);
  assert.ok(created.links.every((l) => l.emailed && l.url.startsWith('https://immo-zen.fr/app/#/signer?jeton=')));
  assert.equal(mails.length, 2);
  assert.match(mails[0]!.text, /Paul Bailleur vous invite à signer/);
  await assert.rejects(esign.create('u1', meta, input), /déjà en cours/);
  await assert.rejects(esign.create('u2', meta, input), /Bail introuvable/);

  const r = (await store.request(created.id))!;
  assert.equal(r.original_sha256, await sha256Hex(pdf));
  const landlord = (await store.signers(r.id)).find((s) => s.role === 'bailleur')!;
  assert.equal(landlord.signed_at, '2026-12-13T10:00:00.000Z', 'le bailleur signe à l’envoi, heure du serveur');
  assert.equal(landlord.ip, '203.0.113.7');

  const token1 = created.links[0]!.url.split('jeton=')[1]!;
  const token2 = created.links[1]!.url.split('jeton=')[1]!;
  await assert.rejects(esign.view('x'.repeat(40), meta), /invalide/);
  const v = await esign.view(token1, meta);
  assert.equal(v.signer.name, 'Léa Martin');
  assert.equal(v.request.status, 'en_cours');
  assert.equal(v.consent_text, TENANT_CONSENT);
  assert.ok(v.pdf_url?.startsWith('data:application/pdf;base64,'));

  await assert.rejects(esign.sign(token1, meta, { code: '000000', image: PNG, consent: true }), /Demandez d’abord le code/);
  clock.t += 5_000;
  await esign.sendCode(token1, meta);
  const code1 = /\n(\d{6})\n/.exec(mails.at(-1)!.text)![1]!;
  await assert.rejects(esign.sendCode(token1, meta), /patientez une minute/);
  await assert.rejects(esign.sign(token1, meta, { code: code1, image: PNG, consent: false }), /Cochez la case/);
  await assert.rejects(esign.sign(token1, meta, { code: code1 === '111111' ? '222222' : '111111', image: PNG, consent: true }), /Code incorrect/);
  clock.t += 7_000;
  const s1 = await esign.sign(token1, { ip: '198.51.100.1', userAgent: 'iPhone' }, { code: code1, image: PNG, consent: true });
  assert.equal(s1.signed_at, '2026-12-13T10:00:12.000Z');
  assert.equal(s1.finalized, false);
  await assert.rejects(esign.sign(token1, meta, { code: code1, image: PNG, consent: true }), /déjà signé/);

  // code expiré
  clock.t += 60_000;
  await esign.sendCode(token2, meta);
  const code2 = /\n(\d{6})\n/.exec(mails.at(-1)!.text)![1]!;
  clock.t += 11 * 60_000;
  await assert.rejects(esign.sign(token2, meta, { code: code2, image: PNG, consent: true }), /Code expiré/);
  clock.t += 60_000;
  await esign.sendCode(token2, meta);
  const code3 = /\n(\d{6})\n/.exec(mails.at(-1)!.text)![1]!;
  const before = mails.length;
  const s2 = await esign.sign(token2, { ip: '198.51.100.2', userAgent: 'Android' }, { code: code3, image: PNG, consent: true });
  assert.equal(s2.finalized, true);

  const done = (await store.request(r.id))!;
  assert.equal(done.status, 'signe');
  assert.equal(done.completed_at, s2.signed_at);
  assert.ok(done.signed_path?.startsWith('u1/') && done.signed_path.endsWith('_signe.pdf'));
  const signed = await store.getFile(done.signed_path!);
  assert.equal(done.signed_sha256, await sha256Hex(signed));
  const loaded = await pdfLib.PDFDocument.load(signed);
  assert.ok(loaded.getPageCount() > (await pdfLib.PDFDocument.load(pdf)).getPageCount(), 'dossier de preuve ajouté');
  // bail signé ajouté aux documents, partagé avec le locataire
  const docs = JSON.parse(storage.getItem('immozen:demo:v1')!).documents;
  assert.equal(docs.length, 1);
  assert.equal(docs[0].lease_id, 'l1');
  assert.equal(docs[0].shared_with_tenant, true);
  // e-mail final à chacun (2 locataires + bailleur), PDF joint
  const finals = mails.slice(before);
  assert.deepEqual(finals.map((m) => m.to[0]).sort(), ['durand@example.test', 'martin@example.test', 'paul@example.test']);
  assert.ok(finals.every((m) => m.attachments[0]?.contentType === 'application/pdf' && m.text.includes(done.signed_sha256!)));
  assert.match(finals[0]!.text, /Léa Martin \(locataire\) : le 13\/12\/2026 à 11:00:12/);
  const events = (await store.events(r.id)).map((e) => e.event);
  for (const e of ['creation', 'envoi', 'ouverture', 'code_envoye', 'code_errone', 'signature', 'finalisation']) assert.ok(events.includes(e), e);
  const v2 = await esign.view(token1, meta);
  assert.equal(v2.request.status, 'signe');
  assert.ok(v2.signed && v2.pdf_url);
});

test('relance, annulation, expiration et document modifié', async () => {
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
  const { store, esign, pdf, boxes, mails } = await setup(clock);
  const input = { lease_id: 'l1', title: 'Bail', file_name: 'b.pdf', landlord_name: 'Paul', pdf, boxes, landlord: { email: 'paul@example.test', box: 0 }, tenants: [{ tenant_id: null, name: 'Léa', email: 'lea@example.test', box: 1 }] };
  await assert.rejects(esign.create('u1', meta, { ...input, tenants: [{ ...input.tenants[0]!, email: 'pas-une-adresse' }] }), /Adresse e-mail invalide/);
  await assert.rejects(esign.create('u1', meta, { ...input, pdf: new TextEncoder().encode('bonjour') }), /PDF invalide/);
  const c = await esign.create('u1', meta, input);
  const old = c.links[0]!.url.split('jeton=')[1]!;
  await assert.rejects(esign.remind('u1', meta, c.links[0]!.signer_id), /patientez/);
  clock.t += 120_000;
  await assert.rejects(esign.remind('u2', meta, c.links[0]!.signer_id), /introuvable/);
  const again = await esign.remind('u1', meta, c.links[0]!.signer_id);
  assert.match(mails.at(-1)!.subject, /Rappel/);
  await assert.rejects(esign.view(old, meta), /invalide/, 'l’ancien lien ne fonctionne plus');
  const token = again.url.split('jeton=')[1]!;
  await esign.cancel('u1', meta, c.id);
  assert.equal((await store.request(c.id))!.status, 'annule');
  await assert.rejects(esign.view(token, meta), /invalide/, 'liens désactivés à l’annulation');

  // nouvelle procédure possible ; expiration après 30 jours
  const c2 = await esign.create('u1', meta, input);
  const t2 = c2.links[0]!.url.split('jeton=')[1]!;
  clock.t += 31 * 86400000;
  assert.equal((await esign.view(t2, meta)).request.status, 'expire');
  await assert.rejects(esign.sendCode(t2, meta), /plus en cours/);

  // document soumis modifié entre-temps : scellement refusé
  const c3 = await esign.create('u1', meta, input);
  const r3 = (await store.request(c3.id))!;
  await store.putFile(r3.original_path, new TextEncoder().encode('%PDF-falsifié'), 'application/pdf');
  const t3 = c3.links[0]!.url.split('jeton=')[1]!;
  await esign.sendCode(t3, meta);
  const code = /\n(\d{6})\n/.exec(mails.at(-1)!.text)![1]!;
  const res = await esign.sign(t3, meta, { code, image: PNG, consent: true });
  assert.equal(res.finalized, false, 'signature acquise, scellement bloqué');
  assert.equal((await store.request(c3.id))!.status, 'en_cours');
  await assert.rejects(esign.retryFinalize('u1', c3.id), /a été modifié/);
});

test('sans service d’e-mail : lien à communiquer, code impossible (sauf démonstration)', async () => {
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
  const { store, pdf, boxes } = await setup(clock);
  const esign = createEsign({ store, pdfLib, appUrl: 'https://immo-zen.fr/app/', now: () => new Date(clock.t) });
  const c = await esign.create('u1', meta, { lease_id: 'l1', title: 'Bail', file_name: 'b.pdf', landlord_name: 'Paul', pdf, boxes, landlord: { email: 'p@x.fr', box: 0 }, tenants: [{ tenant_id: null, name: 'Léa', email: 'lea@example.test', box: 1 }] });
  assert.equal(c.links[0]!.emailed, false);
  const token = c.links[0]!.url.split('jeton=')[1]!;
  await assert.rejects(esign.sendCode(token, meta), /pas encore activé/);
  const demo = createEsign({ store, pdfLib, appUrl: 'https://immo-zen.fr/app/', now: () => new Date(clock.t), demo: true });
  assert.match((await demo.sendCode(token, meta)).demoCode ?? '', /^\d{6}$/);
});

test('document de création de SCI : le titulaire signe avec sa signature, l’associé par lien et code, pièce rangée', async () => {
  const clock = { t: Date.parse('2026-12-22T10:00:00Z') };
  const { storage, store, mails, esign } = await setup(clock);
  storage.setItem('immozen:demo:dossiers-sci', JSON.stringify([{ id: 'sci1', name: 'SCI Les Tilleuls' }]));
  const boxes: SignBox[] = [];
  const pdf = await buildDocPdf(pdfLib as never, { title: 'Statuts de la SCI Les Tilleuls', subtitle: 'Capital 1 000 €', sections: [{ title: 'Signatures', blocks: [{ t: 'p', text: 'Fait à Fontenay.' }, { t: 'sign', parties: ['M. Jean DUPONT', 'Mme Anne DUPONT'] }] }], signBoxes: boxes });
  const input = { dossier_id: 'sci1', doc_key: 'statuts', kind: 'statuts' as const, title: 'Statuts de SCI Les Tilleuls', file_name: 'statuts.pdf', owner_name: 'SCI Les Tilleuls', pdf, boxes,
    self: { email: 'paul@example.test', box: 0 }, signers: [{ name: 'Mme Anne DUPONT', email: 'anne@example.test', box: 1 }] };
  await assert.rejects(esign.createDoc('u1', meta, { ...input, dossier_id: 'autre' }), /introuvable/);
  await assert.rejects(esign.createDoc('u1', meta, { ...input, signers: [{ ...input.signers[0]!, email: 'paul@example.test' }] }), /même adresse/);
  const c = await esign.createDoc('u1', meta, input);
  assert.equal(c.finalized, false);
  assert.equal(c.links.length, 1);
  assert.match(mails[0]!.subject, /^Document à signer : Statuts de SCI Les Tilleuls/);
  await assert.rejects(esign.createDoc('u1', meta, input), /déjà en cours/);
  const token = c.links[0]!.url.split('jeton=')[1]!;
  const view = await esign.view(token, meta);
  assert.equal(view.request.kind, 'statuts');
  assert.match(view.consent_text, /intégralité du document/);
  await esign.sendCode(token, meta);
  const code = mails.at(-1)!.subject.match(/(\d{6})/)![1]!;
  clock.t += 60_000;
  const s = await esign.sign(token, meta, { code, image: PNG, consent: true });
  assert.ok(s.finalized);
  const r = store.read().requests[0]!;
  assert.equal(r.status, 'signe');
  assert.equal(r.doc_key, 'statuts');
  const doc = (JSON.parse(storage.getItem('immozen:demo:v1')!).documents as { category: string; shared_with_tenant: boolean; title: string }[]).at(-1)!;
  assert.equal(doc.category, 'autre');
  assert.equal(doc.shared_with_tenant, false);
  assert.match(doc.title, /signé électroniquement/);
  const signedMail = mails.filter((m) => /^Document signé/.test(m.subject));
  assert.equal(signedMail.length, 2, 'titulaire et associée reçoivent le document signé');
  const owner = store.read().signers.find((x) => x.box === 0)!;
  assert.equal(owner.role, 'signataire');
  assert.equal(owner.invited_at, null);
});

test('document signé par le seul titulaire du compte : scellé aussitôt', async () => {
  const { storage, store, esign } = await setup({ t: Date.parse('2026-12-22T10:00:00Z') });
  storage.setItem('immozen:demo:dossiers-sci', JSON.stringify([{ id: 'sci1', name: 'SCI Les Tilleuls' }]));
  const boxes: SignBox[] = [];
  const pdf = await buildDocPdf(pdfLib as never, { title: 'Déclaration', subtitle: 'Gérant', sections: [{ title: 'Signature', blocks: [{ t: 'sign', parties: ['M. Jean DUPONT'] }] }], signBoxes: boxes });
  const c = await esign.createDoc('u1', meta, { dossier_id: 'sci1', doc_key: 'dnc-M. Jean DUPONT', kind: 'dnc', title: 'Déclaration de non-condamnation', file_name: 'dnc.pdf', owner_name: 'SCI Les Tilleuls', pdf, boxes, self: { email: 'paul@example.test', box: 0 }, signers: [] });
  assert.equal(c.finalized, true);
  assert.equal(store.read().requests[0]!.status, 'signe');
});

test('code de signature : essais simultanés décomptés, cinq au plus', async () => {
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
  const { store, esign, pdf, boxes, mails } = await setup(clock);
  const c = await esign.create('u1', meta, { lease_id: 'l1', title: 'Bail', file_name: 'b.pdf', landlord_name: 'Paul', pdf, boxes, landlord: { email: 'p@x.fr', box: 0 }, tenants: [{ tenant_id: null, name: 'Léa', email: 'lea@example.test', box: 1 }] });
  const token = c.links[0]!.url.split('jeton=')[1]!;
  await esign.sendCode(token, meta);
  const good = mails.at(-1)!.text.match(/\b\d{6}\b/)![0];
  const wrong = good === '000000' ? '000001' : '000000';
  const attempt = (code: string) => esign.sign(token, meta, { code, image: PNG, consent: true });
  // vingt demandes lancées ensemble : au plus cinq codes comparés
  await Promise.allSettled(Array.from({ length: 20 }, () => attempt(wrong)));
  const checked = async () => (await store.events(c.id)).filter((e) => e.event === 'code_errone').length;
  assert.ok((await checked()) <= 5 && (await checked()) >= 1);
  assert.equal((await store.signer(c.links[0]!.signer_id))!.otp_attempts, await checked(), 'chaque code comparé est décompté');
  while ((await checked()) < 5) await assert.rejects(attempt(wrong), /Code incorrect/);
  await assert.rejects(attempt(good), /Trop d’essais/);
});

test('demandes de signature : plafond quotidien par compte, vérifié avant tout envoi', async () => {
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') };
  const { store, pdf, boxes } = await setup(clock);
  const mails: MailMessage[] = [];
  const asked: number[] = [];
  let left = 1;
  const limited = { ...store, async reserveMails(_u: string, n: number) { asked.push(n); if (n > left) return false; left -= n; return true; } };
  const esign = createEsign({ store: limited, pdfLib, appUrl: 'https://immo-zen.fr/app/', mail: async (m) => { mails.push(m); }, now: () => new Date(clock.t) });
  const input = (n: number) => ({ lease_id: 'l1', title: 'Bail', file_name: 'b.pdf', landlord_name: 'Paul', pdf, boxes, landlord: { email: 'p@x.fr', box: 0 },
    tenants: Array.from({ length: n }, (_, i) => ({ tenant_id: null, name: `L${i}`, email: `l${i}@example.test`, box: i + 1 })) });
  await assert.rejects(esign.create('u1', meta, input(2)), /Limite de 40 demandes de signature par jour/);
  assert.equal(mails.length, 0);
  assert.equal(await store.openRequestForLease('u1', 'l1'), null, 'aucune procédure créée');
  const c = await esign.create('u1', meta, input(1));
  assert.equal(mails.length, 1);
  clock.t += 120_000;
  await assert.rejects(esign.remind('u1', meta, c.links[0]!.signer_id), /Limite de 40/);
  assert.deepEqual(asked, [2, 1, 1]);
});
