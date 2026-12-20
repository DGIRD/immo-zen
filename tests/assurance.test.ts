import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DocumentRow } from '../src/data/types.ts';
import { createDemoAssurance, localInsuranceStore } from '../src/data/assurance.ts';
import { insuranceView, needsRequest, type InsuranceRequest } from '../src/domain/insurance.ts';
import { createInsurance, insuranceUrl, placeLabel, validateDeposit, type InsuranceRequestRow } from '../supabase/functions/_shared/assurance.ts';
import type { MailMessage } from '../supabase/functions/_shared/outbox.ts';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}

const TOKEN = 'b'.repeat(64);
const NOW = new Date('2026-12-19T10:00:00Z');
const request = (patch: Partial<InsuranceRequestRow> = {}): InsuranceRequestRow => ({
  id: 'r1', user_id: 'u1', lease_id: 'l1', tenant_id: 't1', property_id: 'p1', token: TOKEN, status: 'en_attente', auto_reminders: true, reminders_sent: 0,
  last_sent_at: '2026-12-19T09:00:00Z', expires_at: '2027-02-17T09:00:00Z', upload_token_hash: null, upload_path: null, upload_started_at: null,
  document_id: null, valid_until: null, received_at: null, created_at: '2026-12-19T09:00:00Z', updated_at: '2026-12-19T09:00:00Z', ...patch,
});
function seed(storage: Storage, rows: InsuranceRequestRow[]) {
  storage.setItem('immozen:demo:v1', JSON.stringify({
    properties: [{ id: 'p1', user_id: 'u1', title: 'F3 Pasteur', address: '98 rue Pasteur', zip: '94120', city: 'Fontenay-sous-Bois' }],
    leases: [{ id: 'l1', user_id: 'u1', property_id: 'p1', label: null, landlord_name: 'DG Invest' }],
    tenants: [{ id: 't1', user_id: 'u1', first_name: 'Léa', last_name: 'Martin', email: 'lea@example.test', archived_at: null }],
    lease_tenants: [{ lease_id: 'l1', tenant_id: 't1' }],
    documents: [],
  }));
  storage.setItem('immozen:demo:assurance', JSON.stringify(rows));
}

test('lien de dépôt et libellé du logement', () => {
  assert.equal(insuranceUrl('https://immo-zen.fr/app', TOKEN), `https://immo-zen.fr/app/#/assurance?jeton=${TOKEN}`);
  assert.equal(placeLabel({ property: { title: 'F3', address: '98 rue Pasteur', zip: '94120', city: 'Fontenay-sous-Bois' }, lease: { label: 'Chambre 2', landlord_name: null } }),
    '98 rue Pasteur, 94120 Fontenay-sous-Bois, Chambre 2');
  assert.equal(placeLabel({ property: { title: 'F3 Pasteur', address: null, zip: null, city: null }, lease: { label: null, landlord_name: null } }), 'F3 Pasteur');
});

test('contrôle du fichier et de la date de validité', () => {
  const ok = { name: 'attestation.pdf', type: 'application/pdf', size: 1000 };
  assert.deepEqual(validateDeposit(ok, null, '2026-12-19'), {});
  assert.deepEqual(validateDeposit({ ...ok, name: 'photo.HEIC', type: '' }, '2027-09-30', '2026-12-19'), {});
  assert.ok(validateDeposit(null, null, '2026-12-19').file);
  assert.match(validateDeposit({ ...ok, name: 'a.docx', type: 'application/msword' }, null, '2026-12-19').file!, /Format/);
  assert.match(validateDeposit({ ...ok, size: 21 * 1024 * 1024 }, null, '2026-12-19').file!, /20 Mo/);
  assert.match(validateDeposit(ok, '2026-06-30', '2026-12-19').valid_until!, /plus valable/);
  assert.match(validateDeposit(ok, '2031-01-01', '2026-12-19').valid_until!, /lointaine/);
});

test('dépôt sans compte : document rangé avec le bien, le bail et le locataire, demande close, bailleur prévenu', async () => {
  const storage = new MemStorage();
  seed(storage, [request()]);
  const store = localInsuranceStore(storage);
  const mails: MailMessage[] = [];
  const engine = createInsurance({ store: { ...store, landlordEmail: async () => 'bailleur@example.test' }, appUrl: 'https://immo-zen.fr/app/', now: () => NOW, mail: async (m) => { mails.push(m); } });

  const info = await engine.info(TOKEN);
  assert.equal(info.tenant, 'Léa Martin');
  assert.equal(info.landlord, 'DG Invest');
  assert.equal(info.place, '98 rue Pasteur, 94120 Fontenay-sous-Bois');
  assert.equal(info.status, 'en_attente');

  await assert.rejects(engine.start(TOKEN, { name: 'x.zip', type: 'application/zip', size: 10 }), /Format/);
  const s = await engine.start(TOKEN, { name: 'Attestation MAIF 2027.pdf', type: 'application/pdf', size: 3 });
  assert.match(s.path, /^u1\/assurance\/r1\/[0-9a-f-]+-Attestation_MAIF_2027\.pdf$/);
  await assert.rejects(engine.complete(TOKEN, s.upload_token, null), /non reçu/);
  store.putFile(s.path, new Uint8Array([1, 2, 3]), 'application/pdf');
  await assert.rejects(engine.complete(TOKEN, 'mauvais', null), /introuvable/);
  const { document_id } = await engine.complete(TOKEN, s.upload_token, '2027-10-31');

  const doc = store.db().documents!.find((d) => d.id === document_id)!;
  assert.equal(doc.category, 'assurance');
  assert.equal(doc.property_id, 'p1');
  assert.equal(doc.lease_id, 'l1');
  assert.equal(doc.tenant_id, 't1');
  assert.equal(doc.mime_type, 'application/pdf');
  assert.equal(doc.title, 'Attestation d’assurance habitation – Léa Martin (jusqu’au 31/10/2027)');
  const r = store.read()[0]!;
  assert.equal(r.status, 'recue');
  assert.equal(r.document_id, document_id);
  assert.equal(r.valid_until, '2027-10-31');
  assert.equal(r.upload_token_hash, null);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0]!.to, ['bailleur@example.test']);
  assert.match(mails[0]!.text, /#\/baux\/l1/);
  // jeton d'envoi à usage unique
  await assert.rejects(engine.complete(TOKEN, s.upload_token, null), /introuvable/);
  assert.equal((await engine.info(TOKEN)).status, 'recue');
});

test('lien annulé, expiré ou inconnu', async () => {
  const storage = new MemStorage();
  seed(storage, [request({ status: 'annulee' }), request({ id: 'r2', token: 'c'.repeat(64), expires_at: '2026-12-01T00:00:00Z' })]);
  const engine = createInsurance({ store: localInsuranceStore(storage), appUrl: 'https://immo-zen.fr/app/', now: () => NOW });
  await assert.rejects(engine.info(TOKEN), /annulée/);
  await assert.rejects(engine.info('c'.repeat(64)), /expiré/);
  await assert.rejects(engine.info('d'.repeat(64)), /invalide/);
  await assert.rejects(engine.info('pas-un-jeton'), /invalide/);
});

test('démonstration : demande, renvoi sur le même lien, attestation ajoutée à la main', async () => {
  const storage = new MemStorage();
  seed(storage, []);
  (globalThis as { location?: unknown }).location ??= { origin: 'http://localhost', pathname: '/' };
  const api = createDemoAssurance(storage, () => 'u1');
  const a = await api.request('l1', 't1');
  assert.equal(a.email, 'lea@example.test');
  const b = await api.request('l1', 't1');
  assert.equal(b.token, a.token, 'renvoi : même lien');
  assert.equal((await api.requests()).length, 1);
  await assert.rejects(api.request('l1', 'inconnu'), /ne figure pas/);
  // le bailleur ajoute l'attestation lui-même dans Documents : la demande est close
  const db = JSON.parse(storage.getItem('immozen:demo:v1')!);
  db.documents.push({ id: 'd9', user_id: 'u1', category: 'assurance', tenant_id: 't1', lease_id: 'l1', created_at: new Date(Date.now() + 1000).toISOString() });
  storage.setItem('immozen:demo:v1', JSON.stringify(db));
  const [r] = await api.requests();
  assert.equal(r!.status, 'recue');
  assert.equal(r!.document_id, 'd9');
});

test('état de l’attestation par locataire', () => {
  const doc = (id: string, created: string): DocumentRow => ({ id, user_id: 'u1', property_id: 'p1', lease_id: 'l1', tenant_id: 't1', category: 'assurance', title: 'Attestation',
    storage_path: `u1/${id}.pdf`, mime_type: 'application/pdf', size_bytes: 1, notes: null, version: 1, created_at: created, updated_at: created } as DocumentRow);
  const req = (patch: Partial<InsuranceRequest>): InsuranceRequest => {
    const { upload_token_hash: _h, upload_path: _p, upload_started_at: _s, ...r } = request(patch);
    return r;
  };
  const today = '2026-12-19';
  assert.equal(insuranceView('t1', 'l1', [], [], today).state, 'aucune');
  assert.ok(needsRequest(insuranceView('t1', 'l1', [], [], today)));
  assert.equal(insuranceView('t1', 'l1', [req({})], [], today).state, 'demandee');
  // attestation ajoutée à la main : valable un an (estimé)
  const v = insuranceView('t1', 'l1', [], [doc('d1', '2026-03-01T10:00:00Z')], today);
  assert.equal(v.state, 'a_jour');
  assert.equal(v.validUntil, '2027-03-01');
  assert.ok(v.estimated);
  assert.equal(insuranceView('t1', 'l1', [], [doc('d1', '2025-11-01T10:00:00Z')], today).state, 'expiree');
  // date déclarée au dépôt
  const declared = insuranceView('t1', 'l1', [req({ status: 'recue', document_id: 'd2', valid_until: '2027-01-05' })], [doc('d2', '2026-12-01T10:00:00Z')], today);
  assert.equal(declared.state, 'bientot');
  assert.equal(declared.estimated, false);
  assert.ok(needsRequest(declared));
  // autre locataire : rien
  assert.equal(insuranceView('t2', 'l1', [req({})], [doc('d1', '2026-03-01T10:00:00Z')], today).state, 'aucune');
});
