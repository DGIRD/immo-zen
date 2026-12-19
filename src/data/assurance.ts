/**
 * Attestations d'assurance des locataires : demandes du bailleur, dépôt par le locataire sans compte.
 * En ligne, le bailleur demande par la fonction SQL iz_request_insurance (contrôles, e-mail) et lit ses demandes
 * directement (RLS) ; le locataire passe par la fonction serveur « assurance » puis envoie son fichier par un lien
 * d'envoi signé (stockage privé). En démonstration, le même déroulé tourne dans le navigateur.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';
import type { DocumentRow } from './types.ts';
import type { InsuranceRequest } from '../domain/insurance.ts';
import {
  createInsurance, InsuranceError, MAX_FILE_BYTES, REQUEST_DAYS, fileMime,
  type InsuranceContext, type InsuranceRequestRow, type InsuranceStore, type PublicRequest, type UploadStart,
} from '../../supabase/functions/_shared/assurance.ts';

export type { InsuranceRequest, PublicRequest };
export interface RequestResult { id: string; token: string; email: string | null; queued: boolean; expires_at: string }

export interface AssuranceApi {
  /** false : migration des attestations non exécutée. */
  ready(): Promise<boolean>;
  requests(): Promise<InsuranceRequest[]>;
  /** Demande (ou renvoi) de l'attestation à un titulaire du bail : e-mail avec le lien personnel. */
  request(leaseId: string, tenantId: string): Promise<RequestResult>;
  cancel(id: string): Promise<void>;
  setAutoReminders(id: string, on: boolean): Promise<void>;
  // page publique (locataire sans compte)
  info(token: string): Promise<PublicRequest>;
  submit(token: string, file: File, validUntil: string | null, progress?: (pct: number) => void): Promise<void>;
}

const COLUMNS = 'id, user_id, lease_id, tenant_id, property_id, token, status, auto_reminders, reminders_sent, last_sent_at, expires_at, document_id, valid_until, received_at, created_at, updated_at';
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) throw missing(r.error) ? new RepoError('Mise à jour de la base requise pour les attestations d’assurance.') : new RepoError(r.error.message);
  return r.data;
}
const fileDecl = (f: File) => ({ name: f.name, type: fileMime(f.name, f.type) ?? f.type, size: f.size });

// ------------------------------------------------------------------ en ligne

export function createSupabaseAssurance(sb: SupabaseClient): AssuranceApi {
  async function invoke<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke('assurance', { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      let msg = 'Service indisponible : réessayez dans quelques minutes.';
      if (ctx?.status === 404 && !(await ctx.clone().json().catch(() => null))?.error) msg = 'Le dépôt des attestations n’est pas encore activé sur le serveur.';
      try { const j = await ctx?.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
      throw new RepoError(msg);
    }
    return data as T;
  }
  return {
    async ready() { return !missing((await sb.from('insurance_requests').select('id').limit(1)).error); },
    async requests() { return check(await sb.from('insurance_requests').select(COLUMNS).order('created_at', { ascending: false }).limit(2000)) as InsuranceRequest[]; },
    async request(leaseId, tenantId) { return check(await sb.rpc('iz_request_insurance', { p_lease: leaseId, p_tenant: tenantId })) as RequestResult; },
    async cancel(id) { check(await sb.from('insurance_requests').update({ status: 'annulee' }).eq('id', id)); },
    async setAutoReminders(id, on) { check(await sb.from('insurance_requests').update({ auto_reminders: on }).eq('id', id)); },
    async info(token) { return invoke({ action: 'info', token }); },
    async submit(token, file, validUntil, progress) {
      const res = await invoke<UploadStart>({ action: 'start', token, file: fileDecl(file) });
      progress?.(10);
      const { error } = await sb.storage.from('documents').uploadToSignedUrl(res.path, res.signed!.token, file, { contentType: fileDecl(file).type || undefined });
      if (error) throw new RepoError(`Envoi du fichier impossible (${error.message}) : réessayez.`);
      progress?.(90);
      await invoke({ action: 'complete', token, upload_token: res.upload_token, valid_until: validUntil });
      progress?.(100);
    },
  };
}

// ------------------------------------------------------------------ démonstration

const DEMO_KEY = 'immozen:demo:assurance';
const DEMO_DB = 'immozen:demo:v1';
const DEMO_FILES = 'immozen:demo:file:';
const DEMO_FILE_LIMIT = 2 * 1024 * 1024;
interface DemoDb {
  tenants?: { id: string; user_id: string; first_name: string | null; last_name: string; email: string | null; archived_at: string | null }[];
  leases?: { id: string; user_id: string; property_id: string; label: string | null; landlord_name: string | null }[];
  lease_tenants?: { lease_id: string; tenant_id: string }[];
  properties?: { id: string; user_id: string; title: string; address: string | null; zip: string | null; city: string | null }[];
  documents?: (DocumentRow & { user_id: string })[];
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const randomHex = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Stockage des demandes dans le navigateur (mode démonstration, tests) ; les attestations vont dans les documents de la démonstration. */
export function localInsuranceStore(storage: Storage) {
  const read = (): InsuranceRequestRow[] => { try { return JSON.parse(storage.getItem(DEMO_KEY) ?? '[]') as InsuranceRequestRow[]; } catch { return []; } };
  const write = (rows: InsuranceRequestRow[]) => storage.setItem(DEMO_KEY, JSON.stringify(rows));
  const db = (): DemoDb => { try { return JSON.parse(storage.getItem(DEMO_DB) ?? '{}') as DemoDb; } catch { return {}; } };
  const store: InsuranceStore & { read: typeof read; write: typeof write; db: typeof db; putFile(path: string, bytes: Uint8Array, type: string): void } = {
    read, write, db,
    putFile(path, bytes, type) {
      try { storage.setItem(DEMO_FILES + path, `data:${type};base64,${b64(bytes)}`); } catch { throw new InsuranceError('Espace de stockage du navigateur insuffisant (mode démonstration).'); }
    },
    async requestByToken(token) { return read().find((r) => r.token === token) ?? null; },
    async updateRequest(id, patch) { write(read().map((r) => (r.id === id ? { ...r, ...patch, updated_at: new Date().toISOString() } : r))); },
    async context(r) {
      const d = db();
      const t = d.tenants?.find((x) => x.id === r.tenant_id);
      const p = d.properties?.find((x) => x.id === r.property_id);
      const l = d.leases?.find((x) => x.id === r.lease_id);
      return t && p && l ? { tenant: t, property: p, lease: l } as InsuranceContext : null;
    },
    async uploadTarget() { return null; },
    async objectSize(path) {
      const v = storage.getItem(DEMO_FILES + path);
      return v ? Math.floor(((v.length - v.indexOf(',') - 1) * 3) / 4) : null;
    },
    async insertDocument(row) {
      const raw = storage.getItem(DEMO_DB);
      const d = raw ? JSON.parse(raw) as Record<string, unknown> & { documents?: unknown[] } : {};
      const at = new Date().toISOString();
      d.documents = [...(d.documents ?? []), { ...row, version: 1, created_at: at, updated_at: at }];
      storage.setItem(DEMO_DB, JSON.stringify(d));
    },
    async landlordEmail() { return null; },
  };
  return store;
}

export function createDemoAssurance(storage: Storage, userId: () => string | null): AssuranceApi {
  const store = localInsuranceStore(storage);
  const engine = () => createInsurance({ store, appUrl: `${location.origin}${location.pathname}` });
  const wrap = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { throw e instanceof InsuranceError ? new RepoError(e.message) : e; }
  };
  const strip = ({ upload_token_hash: _h, upload_path: _p, upload_started_at: _s, ...r }: InsuranceRequestRow): InsuranceRequest => r;
  return {
    async ready() { return true; },
    async requests() {
      const u = userId();
      // règle de la base reproduite : une attestation ajoutée à la main dans Documents clôt la demande en attente
      const docs = (store.db().documents ?? []).filter((d) => d.category === 'assurance' && d.tenant_id);
      const rows = store.read().map((r) => {
        if (r.status !== 'en_attente') return r;
        const d = docs.find((x) => x.tenant_id === r.tenant_id && (!x.lease_id || x.lease_id === r.lease_id) && x.created_at > r.created_at);
        return d ? { ...r, status: 'recue' as const, document_id: d.id, received_at: d.created_at } : r;
      });
      store.write(rows);
      return rows.filter((r) => r.user_id === u).map(strip).sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async request(leaseId, tenantId) {
      const u = userId();
      if (!u) throw new RepoError('Session expirée.');
      const d = store.db();
      const lease = d.leases?.find((l) => l.id === leaseId);
      if (!lease) throw new RepoError('Bail introuvable.');
      const t = d.tenants?.find((x) => x.id === tenantId);
      if (!t || !d.lease_tenants?.some((x) => x.lease_id === leaseId && x.tenant_id === tenantId)) throw new RepoError('Ce locataire ne figure pas sur le bail.');
      if (t.archived_at) throw new RepoError('Ce locataire est archivé.');
      const at = new Date();
      const later = new Date(at.getTime() + REQUEST_DAYS * 86400_000).toISOString();
      let rows = store.read();
      let r = rows.find((x) => x.lease_id === leaseId && x.tenant_id === tenantId && x.status === 'en_attente');
      if (r && Date.parse(r.expires_at) > at.getTime()) {
        r = { ...r, expires_at: later > r.expires_at ? later : r.expires_at, last_sent_at: at.toISOString(), updated_at: at.toISOString() };
        rows = rows.map((x) => (x.id === r!.id ? r! : x));
      } else {
        rows = rows.map((x) => (x === r ? { ...x, status: 'annulee' as const } : x));
        r = {
          id: crypto.randomUUID(), user_id: u, lease_id: leaseId, tenant_id: tenantId, property_id: lease.property_id, token: randomHex(), status: 'en_attente',
          auto_reminders: true, reminders_sent: 0, last_sent_at: at.toISOString(), expires_at: later, upload_token_hash: null, upload_path: null, upload_started_at: null,
          document_id: null, valid_until: null, received_at: null, created_at: at.toISOString(), updated_at: at.toISOString(),
        };
        rows.push(r);
      }
      store.write(rows);
      return { id: r.id, token: r.token, email: t.email?.toLowerCase() ?? null, queued: false, expires_at: r.expires_at };
    },
    async cancel(id) { await store.updateRequest(id, { status: 'annulee', upload_token_hash: null }); },
    async setAutoReminders(id, on) { await store.updateRequest(id, { auto_reminders: on }); },
    info: (token) => wrap(() => engine().info(token)),
    submit: (token, file, validUntil, progress) => wrap(async () => {
      if (file.size > DEMO_FILE_LIMIT) throw new RepoError(`Mode démonstration : fichiers de 2 Mo au plus. En ligne, la limite est de ${MAX_FILE_BYTES / 1024 / 1024} Mo.`);
      const res = await engine().start(token, fileDecl(file));
      progress?.(10);
      store.putFile(res.path, new Uint8Array(await file.arrayBuffer()), fileDecl(file).type || 'application/pdf');
      progress?.(90);
      await engine().complete(token, res.upload_token, validUntil);
      progress?.(100);
    }),
  };
}
