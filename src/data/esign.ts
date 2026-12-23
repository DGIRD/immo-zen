/**
 * Signature électronique des baux : signature enregistrée du bailleur, procédures en cours, page de signature
 * du locataire. En ligne, toute la procédure passe par la fonction serveur « signature » (heure du serveur,
 * code envoyé par e-mail, scellement du PDF) ; le bailleur lit ses procédures en lecture seule (RLS).
 * En démonstration, le même déroulé tourne dans le navigateur et le code s'affiche à l'écran.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';
import {
  createEsign, EsignError, type EsignStore, type PublicView, type SignBox, type SignEventRow, type SignerRow, type SignRequestRow,
} from '../../supabase/functions/_shared/esign.ts';

export type { PublicView, SignBox, SignEventRow };
export type SignerView = Omit<SignerRow, 'token_hash' | 'otp_hash' | 'signature_image'>;
export type SignRequestView = Omit<SignRequestRow, 'boxes'> & { signers: SignerView[]; events: SignEventRow[] };
export interface LandlordSignature { image: string; signer_name: string | null; updated_at: string }
export interface CreateSignInput {
  lease_id: string; title: string; file_name: string; landlord_name: string; pdf: Uint8Array; boxes: SignBox[];
  landlord: { email: string; box: number };
  tenants: { tenant_id: string | null; name: string; email: string; box: number }[];
}
export interface SignLink { signer_id: string; name: string; email: string; url: string; emailed: boolean }
/** Document d'un dossier de création de SCI à signer (statuts, pouvoir, déclaration du gérant). */
export interface CreateDocSignInput {
  dossier_id: string; doc_key: string; kind: 'statuts' | 'pouvoir' | 'dnc'; title: string; file_name: string; owner_name: string;
  pdf: Uint8Array; boxes: SignBox[];
  /** Le titulaire du compte signe tout de suite avec « Ma signature » (cadre box). */
  self: { email: string; box: number } | null;
  signers: { name: string; email: string; box: number }[];
}

export const SIGN_STATUS_LABELS: Record<SignRequestRow['status'], string> = {
  en_cours: 'En cours', signe: 'Signé par tous', annule: 'Annulé', expire: 'Expiré',
};

export interface EsignApi {
  /** false : migration de la signature électronique non exécutée. */
  ready(): Promise<boolean>;
  landlordSignature(): Promise<LandlordSignature | null>;
  saveLandlordSignature(image: string, signerName: string | null): Promise<void>;
  removeLandlordSignature(): Promise<void>;
  /** Procédures du bailleur, les plus récentes d'abord. */
  list(): Promise<SignRequestView[]>;
  create(input: CreateSignInput): Promise<{ id: string; links: SignLink[] }>;
  createDoc(input: CreateDocSignInput): Promise<{ id: string; links: SignLink[]; finalized: boolean }>;
  remind(signerId: string): Promise<{ url: string; emailed: boolean }>;
  cancel(requestId: string): Promise<void>;
  retryFinalize(requestId: string): Promise<void>;
  /** Lien temporaire vers le bail signé (ou le document soumis). */
  fileUrl(path: string): Promise<string>;
  // page publique du signataire
  view(token: string): Promise<PublicView>;
  sendCode(token: string): Promise<{ email: string; demoCode?: string }>;
  sign(token: string, input: { code: string; image: string; consent: boolean }): Promise<{ signed_at: string; finalized: boolean }>;
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const SIGNER_COLUMNS = 'id, request_id, user_id, role, tenant_id, name, email, box, otp_expires_at, otp_attempts, otp_sent_at, invited_at, viewed_at, signed_at, ip, user_agent, consent_text';
const REQUEST_COLUMNS = 'id, user_id, lease_id, property_id, kind, sci_dossier_id, doc_key, title, file_name, landlord_name, status, original_path, original_sha256, signed_path, signed_sha256, document_id, created_at, expires_at, completed_at, cancelled_at';

function assemble(requests: Omit<SignRequestRow, 'boxes'>[], signers: SignerView[], events: SignEventRow[]): SignRequestView[] {
  return requests
    .map((r) => ({ ...r, signers: signers.filter((s) => s.request_id === r.id).sort((a, b) => (a.role === b.role ? a.box - b.box : a.role === 'bailleur' ? -1 : 1)), events: events.filter((e) => e.request_id === r.id).sort((a, b) => a.at.localeCompare(b.at)) }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// ------------------------------------------------------------------ en ligne

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) throw missing(r.error) ? new RepoError('Mise à jour de la base requise pour la signature électronique.') : new RepoError(r.error.message);
  return r.data;
}

export function createSupabaseEsign(sb: SupabaseClient): EsignApi {
  async function invoke<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke('signature', { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      let msg = 'Service de signature indisponible : réessayez dans quelques minutes.';
      if (ctx?.status === 404 && !(await ctx.clone().json().catch(() => null))?.error) msg = 'La signature électronique n’est pas encore activée sur le serveur.';
      try { const j = await ctx?.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
      throw new RepoError(msg);
    }
    return data as T;
  }
  return {
    async ready() {
      const r = await sb.from('landlord_signatures').select('user_id').limit(1);
      return !missing(r.error);
    },
    async landlordSignature() {
      return check(await sb.from('landlord_signatures').select('image, signer_name, updated_at').maybeSingle()) as LandlordSignature | null;
    },
    async saveLandlordSignature(image, signerName) {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) throw new RepoError('Session expirée.');
      check(await sb.from('landlord_signatures').upsert({ user_id: u.user.id, image, signer_name: signerName?.trim() || null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
    },
    async removeLandlordSignature() {
      const { data: u } = await sb.auth.getUser();
      check(await sb.from('landlord_signatures').delete().eq('user_id', u.user?.id ?? ''));
    },
    async list() {
      const requests = check(await sb.from('sign_requests').select(REQUEST_COLUMNS).order('created_at', { ascending: false }).limit(200)) as Omit<SignRequestRow, 'boxes'>[];
      if (!requests.length) return [];
      const ids = requests.map((r) => r.id);
      const signers = check(await sb.from('sign_signers').select(SIGNER_COLUMNS).in('request_id', ids)) as SignerView[];
      const events = check(await sb.from('sign_events').select('request_id, signer_id, user_id, at, event, ip, user_agent, details').in('request_id', ids)) as SignEventRow[];
      return assemble(requests, signers, events);
    },
    async create(input) {
      const { pdf, ...rest } = input;
      return invoke({ action: 'create', ...rest, pdf_b64: b64(pdf) });
    },
    async createDoc(input) {
      const { pdf, ...rest } = input;
      return invoke({ action: 'create_doc', ...rest, pdf_b64: b64(pdf) });
    },
    async remind(signerId) { return invoke({ action: 'remind', signer_id: signerId }); },
    async cancel(requestId) { await invoke({ action: 'cancel', request_id: requestId }); },
    async retryFinalize(requestId) { await invoke({ action: 'finalize', request_id: requestId }); },
    async fileUrl(path) {
      const { data, error } = await sb.storage.from('documents').createSignedUrl(path, 60);
      if (error || !data) throw new RepoError('Fichier indisponible.');
      return data.signedUrl;
    },
    async view(token) { return invoke({ action: 'view', token }); },
    async sendCode(token) { return invoke({ action: 'code', token }); },
    async sign(token, input) { return invoke({ action: 'sign', token, ...input }); },
  };
}

// ------------------------------------------------------------------ démonstration

const DEMO_KEY = 'immozen:demo:esign';
const DEMO_DB = 'immozen:demo:v1';
const DEMO_FILES = 'immozen:demo:file:';
interface DemoEsign { landlord: LandlordSignature | null; requests: SignRequestRow[]; signers: SignerRow[]; events: SignEventRow[] }

/** Stockage de la procédure dans le navigateur (mode démonstration, tests). */
export function localEsignStore(storage: Storage, opts: { userEmail: () => string; now?: () => Date }): EsignStore & { read(): DemoEsign; write(d: DemoEsign): void } {
  const read = (): DemoEsign => {
    try { const v = storage.getItem(DEMO_KEY); if (v) return JSON.parse(v) as DemoEsign; } catch { /* stockage indisponible */ }
    return { landlord: null, requests: [], signers: [], events: [] };
  };
  const write = (d: DemoEsign) => storage.setItem(DEMO_KEY, JSON.stringify(d));
  const demoDb = (): { leases?: { id: string; property_id: string; user_id: string }[]; documents?: Record<string, unknown>[] } => {
    try { return JSON.parse(storage.getItem(DEMO_DB) ?? '{}'); } catch { return {}; }
  };
  return {
    read, write,
    async insertRequest(r) { const d = read(); d.requests.push(r); write(d); },
    async updateRequest(id, patch) { const d = read(); d.requests = d.requests.map((r) => (r.id === id ? { ...r, ...patch } : r)); write(d); },
    async request(id) { return read().requests.find((r) => r.id === id) ?? null; },
    async insertSigners(rows) { const d = read(); d.signers.push(...rows); write(d); },
    async updateSigner(id, patch) { const d = read(); d.signers = d.signers.map((s) => (s.id === id ? { ...s, ...patch } : s)); write(d); },
    async takeAttempt(id, seen) {
      const d = read();
      const s = d.signers.find((x) => x.id === id);
      if (!s || s.signed_at || s.otp_attempts !== seen) return false;
      s.otp_attempts = seen + 1;
      write(d);
      return true;
    },
    async reserveMails() { return true; /* démonstration : aucun e-mail */ },
    async signers(requestId) { return read().signers.filter((s) => s.request_id === requestId); },
    async signerByToken(hash) { return read().signers.find((s) => s.token_hash === hash) ?? null; },
    async signer(id) { return read().signers.find((s) => s.id === id) ?? null; },
    async addEvent(e) { const d = read(); d.events.push(e); write(d); },
    async events(requestId) { return read().events.filter((e) => e.request_id === requestId); },
    async openRequestForLease(userId, leaseId) { return read().requests.find((r) => r.user_id === userId && r.lease_id === leaseId && r.status === 'en_cours') ?? null; },
    async openRequestForDoc(userId, dossierId, docKey) { return read().requests.find((r) => r.user_id === userId && r.sci_dossier_id === dossierId && r.doc_key === docKey && r.status === 'en_cours') ?? null; },
    async sciDossier(_userId, dossierId) {
      try {
        const rows = JSON.parse(storage.getItem('immozen:demo:dossiers-sci') ?? '[]') as { id: string; name: string }[];
        const d = rows.find((x) => x.id === dossierId);
        return d ? { id: d.id, name: d.name } : null;
      } catch { return null; }
    },
    async putFile(path, bytes, type) {
      try { storage.setItem(DEMO_FILES + path, `data:${type};base64,${b64(bytes)}`); } catch { throw new EsignError('Espace de stockage du navigateur insuffisant.'); }
    },
    async getFile(path) {
      const v = storage.getItem(DEMO_FILES + path);
      if (!v) throw new EsignError('Fichier introuvable.', 404);
      return unb64(v.slice(v.indexOf(',') + 1));
    },
    async fileUrl(path) {
      const v = storage.getItem(DEMO_FILES + path);
      if (!v) throw new EsignError('Fichier introuvable.', 404);
      return v;
    },
    async landlordSignature() { const l = read().landlord; return l ? { image: l.image, signer_name: l.signer_name } : null; },
    async landlordEmail() { return opts.userEmail(); },
    async lease(userId, leaseId) {
      const l = demoDb().leases?.find((x) => x.id === leaseId && x.user_id === userId);
      return l ? { id: l.id, property_id: l.property_id } : null;
    },
    async addDocument({ kind, ...doc }) {
      // document signé ajouté aux documents de la démonstration
      const db = demoDb();
      if (!db.documents) return null;
      const at = (opts.now?.() ?? new Date()).toISOString();
      const lease = kind === 'bail';
      db.documents.push({ ...doc, tenant_id: null, category: lease ? 'bail' : 'autre', mime_type: 'application/pdf', notes: null, shared_with_tenant: lease, version: 1, created_at: at, updated_at: at });
      storage.setItem(DEMO_DB, JSON.stringify(db));
      return doc.id;
    },
  };
}

export function createDemoEsign(storage: Storage, userId: () => string | null, email: () => string): EsignApi {
  const store = localEsignStore(storage, { userEmail: email });
  // adresse lue à l'usage (la démonstration est aussi créée hors navigateur, dans les tests)
  const appUrl = () => `${location.origin}${location.pathname}`;
  const engine = () => createEsign({ store, pdfLib: null, appUrl: appUrl(), demo: true });
  // pdf-lib chargé à la demande (scellement), comme pour les autres PDF de l'application
  const withPdf = async () => createEsign({ store, pdfLib: await import('pdf-lib'), appUrl: appUrl(), demo: true });
  const meta = () => ({ ip: '127.0.0.1 (démonstration)', userAgent: navigator.userAgent });
  const uid = () => { const u = userId(); if (!u) throw new RepoError('Session expirée.'); return u; };
  const wrap = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { throw e instanceof EsignError ? new RepoError(e.message) : e; }
  };
  return {
    async ready() { return true; },
    async landlordSignature() { return store.read().landlord; },
    async saveLandlordSignature(image, signerName) { const d = store.read(); d.landlord = { image, signer_name: signerName?.trim() || null, updated_at: new Date().toISOString() }; store.write(d); },
    async removeLandlordSignature() { const d = store.read(); d.landlord = null; store.write(d); },
    async list() {
      const d = store.read();
      const u = userId();
      const strip = ({ token_hash: _t, otp_hash: _o, signature_image: _i, ...s }: SignerRow): SignerView => s;
      return assemble(d.requests.filter((r) => r.user_id === u).map(({ boxes: _b, ...r }) => r), d.signers.map(strip), d.events);
    },
    create: (input) => wrap(() => engine().create(uid(), meta(), input)),
    // pdf-lib chargé : sans autre signataire, le document est scellé aussitôt
    createDoc: (input) => wrap(async () => (await withPdf()).createDoc(uid(), meta(), input)),
    remind: (signerId) => wrap(() => engine().remind(uid(), meta(), signerId)),
    cancel: (requestId) => wrap(() => engine().cancel(uid(), meta(), requestId)),
    retryFinalize: (requestId) => wrap(async () => { await (await withPdf()).retryFinalize(uid(), requestId); }),
    async fileUrl(path) { return store.fileUrl(path, 60); },
    view: (token) => wrap(() => engine().view(token, meta())),
    sendCode: (token) => wrap(() => engine().sendCode(token, meta())),
    sign: (token, input) => wrap(async () => (await withPdf()).sign(token, meta(), input)),
  };
}
