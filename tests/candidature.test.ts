import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Lease, Property, Tenant } from '../src/data/types.ts';
import { localCandidatureStore, type LinkRow } from '../src/data/candidatures.ts';
import {
  CONSENT_TEXT, createCandidature, emptyCandidate, emptyGuarantor, monthlyIncome, validateApplication, FILE_CATEGORIES,
  type ApplicationInput, type CandidateInput, type FileDecl,
} from '../supabase/functions/_shared/candidature.ts';
import { effortRate, guarantorText, leaseFromApplication } from '../src/domain/applicationLease.ts';
import { buildContract, defaultContract } from '../src/domain/leaseContract.ts';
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

const TOKEN = 'a'.repeat(64);
const link = (patch: Partial<LinkRow> = {}): LinkRow => ({
  id: 'lk1', user_id: 'u1', property_id: 'p1', token: TOKEN, title: 'T3 Vincennes colocation', furnished: true, rent_hc: 1500, charges_amount: 150, deposit_amount: 3000,
  available_from: '2027-01-15', max_candidates: 2, landlord_message: 'Visites le samedi.', active: true, expires_at: null, created_at: '2026-12-14T10:00:00Z', updated_at: '2026-12-14T10:00:00Z', ...patch,
});
const person = (first: string, last: string, extra: Partial<CandidateInput> = {}): CandidateInput => ({
  ...emptyCandidate(), first_name: first, last_name: last, email: `${first.toLowerCase()}@example.test`, phone: '06 12 34 56 78', situation: 'cdi', employer: 'ACME',
  income_amount: 2600, income_period: 'mensuel', ...extra,
});
const files = (key: string, ...cats: FileDecl['category'][]): FileDecl[] => cats.map((category, i) => ({ person: key, category, name: `${category}-${i}.pdf`, size: 1000 + i, type: 'application/pdf' }));

function input(patch: Partial<ApplicationInput> = {}): ApplicationInput {
  const lea = person('Léa', 'Martin', {
    guarantors: [{ ...emptyGuarantor(), first_name: 'Jean', last_name: 'Martin', email: 'jean@example.test', phone: '0612345679', address: '8 rue de la Paix, 75002 Paris', situation: 'retraite', income_amount: 42000, income_period: 'annuel' }],
  });
  const tom = person('Tom', 'Durand', { situation: 'etudiant', income_amount: 600, guarantors: [{ ...emptyGuarantor(), kind: 'visale', visale_number: 'V123456789' }] });
  return {
    candidates: [lea, tom], move_in_date: '2027-02-01', message: 'Disponibles pour une visite.', consent: true,
    files: [...files('c0', 'identite', 'bulletins_salaire', 'bulletins_salaire', 'avis_imposition'), ...files('c0g0', 'identite', 'avis_imposition'),
      ...files('c1', 'identite', 'activite', 'autres_ressources'), ...files('c1g0', 'visale')],
    ...patch,
  };
}

function setup(now = Date.parse('2026-12-14T10:00:00Z')) {
  const storage = new MemStorage();
  storage.setItem('immozen:demo:v1', JSON.stringify({ properties: [{ id: 'p1', user_id: 'u1', title: 'T3 Vincennes', address: '1 rue X', zip: '94300', city: 'Vincennes', property_type: 'appartement', surface: 64, rooms: 3 }] }));
  const store = localCandidatureStore(storage, { userEmail: () => 'bailleur@example.test' });
  const d = store.read(); d.links.push(link()); store.write(d);
  const mails: MailMessage[] = [];
  const clock = { t: now };
  const engine = createCandidature({ store, appUrl: 'https://immo-zen.fr/app', mail: async (m) => { mails.push(m); }, now: () => new Date(clock.t) });
  return { storage, store, engine, mails, clock };
}

test('formulaire complet : aucune erreur', () => {
  assert.deepEqual(validateApplication(input(), link()), {});
});

test('formulaire : champs requis, colocataires, e-mails, date d’entrée', () => {
  const e = validateApplication(input({
    candidates: [person('', 'Martin', { email: 'pas-un-mail', phone: '', income_amount: null, situation: '' }), person('Tom', 'Durand'), person('Zoé', 'Petit')],
    move_in_date: '2027-01-01', consent: false,
  }), link());
  assert.equal(e['c0.first_name'], 'Prénom requis.');
  assert.equal(e['c0.email'], 'Adresse e-mail invalide.');
  assert.equal(e['c0.phone'], 'Téléphone requis.');
  assert.equal(e['c0.situation'], 'Choisissez la situation professionnelle.');
  assert.match(e['c0.income_amount']!, /Revenus requis/);
  assert.match(e.candidates!, /2 colocataires au plus/);
  assert.match(e.move_in_date!, /disponible à partir du 15\/01\/2027/);
  assert.match(e.consent!, /Cochez/);
  const same = validateApplication(input({ candidates: [person('Léa', 'Martin'), person('Léa', 'Autre')], files: [...files('c0', 'identite', 'avis_imposition'), ...files('c1', 'identite', 'avis_imposition')] }), link());
  assert.match(same['c1.email']!, /propre adresse/);
});

test('justificatifs : identité et ressources obligatoires, 20 Mo, formats, Visale', () => {
  const base = input();
  const e = validateApplication({ ...base, files: [
    ...files('c0', 'identite'),
    { person: 'c0g0', category: 'identite', name: 'cni.pdf', size: 20 * 1024 * 1024 + 1, type: 'application/pdf' },
    { person: 'c1', category: 'identite', name: 'cni.docx', size: 10, type: 'application/msword' },
  ] }, link());
  assert.match(e['c0.files']!, /justificatif de ressources/);
  assert.match(e['c0g0.files']!, /20 Mo au plus/);
  assert.match(e['c1.files']!, /Format non accepté/);
  assert.equal(e['c1g0.files'], 'Ajoutez le visa Visale.');
  // garant personne physique : adresse requise (acte de cautionnement)
  const g = validateApplication(input({ candidates: [person('Léa', 'Martin', { guarantors: [{ ...emptyGuarantor(), first_name: 'Jean', last_name: 'Martin', email: 'j@example.test', phone: '0600000000', situation: 'cdi', income_amount: 3000 }] })],
    files: [...files('c0', 'identite', 'avis_imposition'), ...files('c0g0', 'identite', 'bulletins_salaire')] }), link());
  assert.match(g['c0g0.address']!, /Adresse du garant/);
});

test('catalogue : pièces du décret n° 2015-1437 uniquement (pas de relevé bancaire)', () => {
  assert.deepEqual(Object.keys(FILE_CATEGORIES).sort(), ['activite', 'autre', 'autres_ressources', 'avis_imposition', 'bulletins_salaire', 'domicile', 'identite', 'visale']);
  assert.ok(!JSON.stringify(FILE_CATEGORIES).match(/relev[ée] (de compte|bancaire)/i));
  assert.match(CONSENT_TEXT, /3 mois/);
});

test('dépôt : dossier, personnes, justificatifs, envoi terminé et e-mails', async () => {
  const { engine, store, mails } = setup();
  const view = await engine.link(TOKEN);
  assert.equal(view.property.city, 'Vincennes');
  assert.equal(view.max_candidates, 2);
  const res = await engine.submit(TOKEN, { ip: '203.0.113.5', userAgent: 'test' }, input());
  assert.equal(res.uploads.length, 10);
  assert.ok(res.uploads.every((u) => u.path.startsWith(`u1/candidatures/${res.application_id}/`) && u.signed === null));
  const a = await store.application(res.application_id);
  assert.equal(a!.status, 'depot_en_cours');
  assert.notEqual(a!.upload_token_hash, res.upload_token, 'seule l’empreinte du jeton est conservée');
  const people = await store.people(res.application_id);
  assert.equal(people.filter((p) => p.role === 'candidat').length, 2);
  const g = people.filter((p) => p.role === 'garant');
  assert.equal(g.length, 2);
  assert.equal(g.find((p) => p.guarantor_kind === 'visale')!.visale_number, 'V123456789');
  assert.equal(g.find((p) => p.guarantor_kind === 'physique')!.candidate_id, people.find((p) => p.first_name === 'Léa')!.id);

  // fichiers manquants : le dossier n'est pas transmis
  const partial = await engine.complete(res.application_id, res.upload_token, { ip: null, userAgent: null });
  assert.equal(partial.missing.length, 10);
  for (const u of res.uploads) store.putFile(u.path, new Uint8Array(1200), 'application/pdf');
  assert.deepEqual(await engine.complete(res.application_id, res.upload_token, { ip: null, userAgent: null }), { missing: [] });
  const done = await store.application(res.application_id);
  assert.equal(done!.status, 'recue');
  assert.equal(done!.upload_token_hash, null);
  assert.ok((await store.files(res.application_id)).every((f) => f.uploaded_at && f.size_bytes === 1200));
  assert.equal(mails.length, 3, 'bailleur + deux candidats');
  assert.match(mails[0]!.subject, /Nouvelle candidature : Léa Martin, Tom Durand/);
  assert.deepEqual(mails[0]!.to, ['bailleur@example.test']);
  assert.match(mails[0]!.text, /#\/candidatures/);
  assert.match(mails[1]!.text, /supprimé au plus tard 3 mois/);
  await assert.rejects(engine.complete(res.application_id, res.upload_token, { ip: null, userAgent: null }), /déjà terminé/);
});

test('dépôt refusé : lien fermé ou expiré, jeton invalide, robot, formulaire incomplet', async () => {
  const { engine, store } = setup();
  await assert.rejects(engine.link('b'.repeat(64)), /invalide/);
  await assert.rejects(engine.link('<script>'), /invalide/);
  await assert.rejects(engine.submit(TOKEN, { ip: null, userAgent: null }, input({ website: 'http://spam' })), /refusé/);
  await assert.rejects(engine.submit(TOKEN, { ip: null, userAgent: null }, input({ consent: false })), /Cochez/);
  const d = store.read(); d.links[0]!.active = false; store.write(d);
  await assert.rejects(engine.link(TOKEN), /n’accepte plus/);
  d.links[0]!.active = true; d.links[0]!.expires_at = '2026-12-01T00:00:00Z'; store.write(d);
  await assert.rejects(engine.submit(TOKEN, { ip: null, userAgent: null }, input()), /n’accepte plus/);
});

test('envoi : délai de 2 heures pour déposer les fichiers', async () => {
  const { engine, store, clock } = setup();
  const res = await engine.submit(TOKEN, { ip: null, userAgent: null }, input());
  for (const u of res.uploads) store.putFile(u.path, new Uint8Array(10), 'application/pdf');
  clock.t += 3 * 3600_000;
  await assert.rejects(engine.complete(res.application_id, res.upload_token, { ip: null, userAgent: null }), /Délai d’envoi dépassé/);
  await assert.rejects(engine.complete(res.application_id, 'mauvais', { ip: null, userAgent: null }), /introuvable/);
});

test('revenus mensuels, taux d’effort et mention des garants', () => {
  assert.equal(monthlyIncome({ income_amount: 42000, income_period: 'annuel' }), 3500);
  assert.equal(monthlyIncome({ income_amount: 2600, income_period: 'mensuel' }), 2600);
  const people = [
    { id: 'a', role: 'candidat', candidate_id: null, first_name: 'Léa', last_name: 'Martin', income_amount: 2600, income_period: 'mensuel', position: 0 },
    { id: 'b', role: 'candidat', candidate_id: null, first_name: 'Tom', last_name: 'Durand', income_amount: 600, income_period: 'mensuel', position: 1 },
    { id: 'c', role: 'garant', candidate_id: 'a', guarantor_kind: 'physique', first_name: 'Jean', last_name: 'Martin', address: '8 rue de la Paix, 75002 Paris', income_amount: 42000, income_period: 'annuel' },
    { id: 'd', role: 'garant', candidate_id: 'b', guarantor_kind: 'visale', visale_number: 'V1', last_name: 'Visale' },
  ] as never;
  assert.equal(effortRate(people, 1650), 1650 / 3200);
  assert.equal(guarantorText(people), 'Jean Martin, demeurant 8 rue de la Paix, 75002 Paris pour Léa Martin ; garantie Visale (Action Logement), visa n° V1 pour Tom Durand');
});

test('bail en un clic : locataires, bail et contrat générés à partir des réponses', async () => {
  const { engine, store } = setup();
  const res = await engine.submit(TOKEN, { ip: null, userAgent: null }, input());
  const people = await store.people(res.application_id);
  const draft = leaseFromApplication({ property_id: 'p1', move_in_date: '2027-02-01', people }, link(), {
    today: '2026-12-14', landlordName: 'David Bailleur', landlordAddress: '1 avenue de Paris, 94300 Vincennes', automations: true,
  });
  assert.deepEqual(draft.tenants.map((t) => [t.first_name, t.last_name, t.email, t.phone]), [
    ['Léa', 'Martin', 'léa@example.test', '06 12 34 56 78'], ['Tom', 'Durand', 'tom@example.test', '06 12 34 56 78']]);
  assert.match(draft.tenants[0]!.notes!, /Salarié en CDI \(ACME\) · revenus déclarés : 2[\s ]600 € par mois/);
  assert.equal(draft.lease.start_date, '2027-02-01');
  assert.equal(draft.lease.furnished, true);
  assert.equal(draft.lease.rent_hc, 1500);
  assert.equal(draft.lease.charges_amount, 150);
  assert.equal(draft.lease.deposit_amount, 3000);
  assert.equal(draft.lease.landlord_name, 'David Bailleur');
  assert.equal(draft.lease.contract!.kind, 'meuble');
  assert.match(draft.lease.contract!.guarantor!, /Jean Martin, demeurant 8 rue de la Paix/);
  // date d'entrée absente : date de disponibilité ; passée : aujourd'hui
  assert.equal(leaseFromApplication({ property_id: 'p1', move_in_date: null, people }, link(), { today: '2026-12-14', landlordName: null, landlordAddress: null, automations: false }).lease.start_date, '2027-01-15');
  assert.equal(leaseFromApplication({ property_id: 'p1', move_in_date: '2026-01-01', people }, link({ available_from: null }), { today: '2026-12-14', landlordName: null, landlordAddress: null, automations: false }).lease.start_date, '2026-12-14');

  // le contrat se génère avec ces informations : parties, colocation, garant et acte de cautionnement en annexe
  const lease = { ...draft.lease, id: 'l1', user_id: 'u1', version: 1, created_at: '', updated_at: '' } as Lease;
  const tenants = draft.tenants.map((t, i) => ({ ...t, id: `t${i}`, user_id: 'u1', version: 1, created_at: '', updated_at: '' }) as Tenant);
  const property = { id: 'p1', user_id: 'u1', title: 'T3 Vincennes', status: 'acquis', property_type: 'appartement', address: '1 rue X', zip: '94300', city: 'Vincennes', surface: 64, rooms: 3 } as unknown as Property;
  const ctx = { lease, property, tenants, today: '2026-12-14' };
  const doc = buildContract(defaultContract(ctx), ctx);
  const text = JSON.stringify(doc.sections);
  assert.match(text, /Colocataire 1 : nom et prénom","Léa Martin/);
  assert.match(text, /Colocataire 2 : nom et prénom","Tom Durand/);
  assert.match(text, /tom@example.test/);
  assert.match(text, /garant : Jean Martin/);
  assert.match(text, /Acte de cautionnement/);
  assert.ok(!doc.errors.some((e) => /locataire|garant|loyer|dépôt/i.test(e)), `points bloquants inattendus : ${doc.errors.join(' | ')}`);
});
