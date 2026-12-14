/**
 * Candidatures des locataires : liens de candidature du bailleur, dossiers reçus, formulaire public.
 * En ligne, le bailleur lit et décide directement (RLS) ; le candidat, sans compte, passe par la fonction
 * serveur « candidature » puis envoie ses justificatifs par des liens d'envoi signés (stockage privé).
 * En démonstration, le même déroulé tourne dans le navigateur.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';
import {
  createCandidature, CandidatureError, type ApplicationInput, type ApplicationRow, type CandidatureStore, type FileRow, type LinkRow, type PersonRow,
  type PropertyInfo, type PublicLink, type SubmitResult,
} from '../../supabase/functions/_shared/candidature.ts';

export type { ApplicationRow, FileRow, LinkRow, PersonRow, PublicLink };
export type ApplicationView = Omit<ApplicationRow, 'upload_token_hash' | 'ip' | 'user_agent'> & { people: PersonRow[]; files: FileRow[] };
export interface LinkInput {
  property_id: string; title: string; furnished: boolean; rent_hc: number; charges_amount: number; deposit_amount: number;
  available_from: string | null; max_candidates: number; landlord_message: string | null; active?: boolean;
}

export interface CandidaturesApi {
  /** false : migration des candidatures non exécutée. */
  ready(): Promise<boolean>;
  links(): Promise<LinkRow[]>;
  createLink(input: LinkInput): Promise<LinkRow>;
  updateLink(id: string, patch: Partial<LinkInput>): Promise<void>;
  deleteLink(id: string): Promise<void>;
  /** Dossiers transmis (les envois en cours sont masqués), les plus récents d'abord. */
  applications(): Promise<ApplicationView[]>;
  setStatus(id: string, status: 'recue' | 'retenue' | 'refusee'): Promise<void>;
  setLease(id: string, leaseId: string): Promise<void>;
  /** Supprime le dossier et ses justificatifs (droit à l'effacement, dossier non retenu). */
  deleteApplication(id: string): Promise<void>;
  deleteFile(file: FileRow): Promise<void>;
  fileUrl(path: string): Promise<string>;
  // formulaire public (candidat sans compte)
  link(token: string): Promise<PublicLink>;
  /** Dépose le dossier puis envoie les justificatifs (dans l'ordre de input.files). */
  submit(token: string, input: ApplicationInput, files: File[], progress?: (done: number, total: number) => void): Promise<void>;
}

const APP_COLUMNS = 'id, user_id, link_id, property_id, status, move_in_date, message, consent_text, lease_id, created_at, submitted_at, decided_at, purge_after';
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) throw missing(r.error) ? new RepoError('Mise à jour de la base requise pour les candidatures.') : new RepoError(r.error.message);
  return r.data;
}
function assemble(apps: Omit<ApplicationView, 'people' | 'files'>[], people: PersonRow[], files: FileRow[]): ApplicationView[] {
  return apps.filter((a) => a.status !== 'depot_en_cours')
    .map((a) => ({ ...a, people: people.filter((p) => p.application_id === a.id).sort((x, y) => x.position - y.position), files: files.filter((f) => f.application_id === a.id) }))
    .sort((a, b) => (b.submitted_at ?? b.created_at).localeCompare(a.submitted_at ?? a.created_at));
}

// ------------------------------------------------------------------ en ligne

export function createSupabaseCandidatures(sb: SupabaseClient): CandidaturesApi {
  async function invoke<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke('candidature', { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      let msg = 'Service de candidature indisponible : réessayez dans quelques minutes.';
      if (ctx?.status === 404 && !(await ctx.clone().json().catch(() => null))?.error) msg = 'Les candidatures en ligne ne sont pas encore activées sur le serveur.';
      try { const j = await ctx?.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
      throw new RepoError(msg);
    }
    return data as T;
  }
  return {
    async ready() { return !missing((await sb.from('application_links').select('id').limit(1)).error); },
    async links() { return check(await sb.from('application_links').select('*').order('created_at', { ascending: false })) as LinkRow[]; },
    async createLink(input) { return check(await sb.from('application_links').insert(input).select('*').single()) as LinkRow; },
    async updateLink(id, patch) { check(await sb.from('application_links').update(patch).eq('id', id)); },
    async deleteLink(id) { check(await sb.from('application_links').delete().eq('id', id)); },
    async applications() {
      const apps = check(await sb.from('rental_applications').select(APP_COLUMNS).neq('status', 'depot_en_cours').order('created_at', { ascending: false }).limit(500)) as Omit<ApplicationView, 'people' | 'files'>[];
      if (!apps.length) return [];
      const ids = apps.map((a) => a.id);
      const people = check(await sb.from('application_people').select('*').in('application_id', ids)) as PersonRow[];
      const files = check(await sb.from('application_files').select('*').in('application_id', ids)) as FileRow[];
      return assemble(apps, people, files);
    },
    async setStatus(id, status) { check(await sb.from('rental_applications').update({ status }).eq('id', id)); },
    async setLease(id, leaseId) { check(await sb.from('rental_applications').update({ status: 'retenue', lease_id: leaseId }).eq('id', id)); },
    async deleteApplication(id) {
      const files = check(await sb.from('application_files').select('storage_path').eq('application_id', id)) as { storage_path: string }[];
      // fichiers supprimés tout de suite ; à défaut, la base les met en file et la tâche quotidienne s'en charge
      if (files.length) await sb.storage.from('documents').remove(files.map((f) => f.storage_path)).catch(() => undefined);
      check(await sb.from('rental_applications').delete().eq('id', id));
    },
    async deleteFile(file) {
      await sb.storage.from('documents').remove([file.storage_path]).catch(() => undefined);
      check(await sb.from('application_files').delete().eq('id', file.id));
    },
    async fileUrl(path) {
      const { data, error } = await sb.storage.from('documents').createSignedUrl(path, 60);
      if (error || !data) throw new RepoError('Fichier indisponible.');
      return data.signedUrl;
    },
    async link(token) { return invoke({ action: 'link', token }); },
    async submit(token, input, files, progress) {
      const res = await invoke<SubmitResult>({ action: 'submit', token, application: input });
      let done = 0;
      progress?.(0, res.uploads.length);
      for (const u of res.uploads) {
        const file = files[u.index]!;
        const { error } = await sb.storage.from('documents').uploadToSignedUrl(u.path, u.signed!.token, file, { contentType: input.files[u.index]!.type || undefined });
        if (error) throw new RepoError(`Envoi de « ${file.name} » impossible (${error.message}) : réessayez.`);
        progress?.(++done, res.uploads.length);
      }
      const end = await invoke<{ missing: string[] }>({ action: 'complete', application_id: res.application_id, upload_token: res.upload_token });
      if (end.missing.length) throw new RepoError(`Justificatifs non reçus : ${end.missing.join(', ')}. Réessayez.`);
    },
  };
}

// ------------------------------------------------------------------ démonstration

const DEMO_KEY = 'immozen:demo:candidatures';
const DEMO_DB = 'immozen:demo:v1';
const DEMO_FILES = 'immozen:demo:file:';
/** Les fichiers de démonstration restent dans le navigateur : taille limitée. */
export const DEMO_FILE_LIMIT = 2 * 1024 * 1024;
interface DemoData { links: LinkRow[]; applications: ApplicationRow[]; people: PersonRow[]; files: FileRow[] }

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Stockage des candidatures dans le navigateur (mode démonstration, tests). */
export function localCandidatureStore(storage: Storage, opts: { userEmail: () => string }): CandidatureStore & { read(): DemoData; write(d: DemoData): void; putFile(path: string, bytes: Uint8Array, type: string): void } {
  const read = (): DemoData => {
    try { const v = storage.getItem(DEMO_KEY); if (v) return JSON.parse(v) as DemoData; } catch { /* stockage indisponible */ }
    return { links: [], applications: [], people: [], files: [] };
  };
  const write = (d: DemoData) => storage.setItem(DEMO_KEY, JSON.stringify(d));
  const demoDb = (): { properties?: (PropertyInfo & { id: string; user_id: string })[] } => {
    try { return JSON.parse(storage.getItem(DEMO_DB) ?? '{}'); } catch { return {}; }
  };
  return {
    read, write,
    putFile(path, bytes, type) {
      try { storage.setItem(DEMO_FILES + path, `data:${type};base64,${b64(bytes)}`); } catch { throw new CandidatureError('Espace de stockage du navigateur insuffisant (mode démonstration).'); }
    },
    async linkByToken(token) { return read().links.find((l) => l.token === token) ?? null; },
    async property(userId, propertyId) { return demoDb().properties?.find((p) => p.id === propertyId && p.user_id === userId) ?? null; },
    async recentFromIp() { return 0; },
    async countForLink(linkId) { return read().applications.filter((a) => a.link_id === linkId).length; },
    async insertApplication(r) { const d = read(); d.applications.push(r); write(d); },
    async updateApplication(id, patch) { const d = read(); d.applications = d.applications.map((a) => (a.id === id ? { ...a, ...patch } : a)); write(d); },
    async application(id) { return read().applications.find((a) => a.id === id) ?? null; },
    async insertPeople(rows) { const d = read(); d.people.push(...rows); write(d); },
    async people(applicationId) { return read().people.filter((p) => p.application_id === applicationId); },
    async insertFiles(rows) { const d = read(); d.files.push(...rows); write(d); },
    async files(applicationId) { return read().files.filter((f) => f.application_id === applicationId); },
    async updateFile(id, patch) { const d = read(); d.files = d.files.map((f) => (f.id === id ? { ...f, ...patch } : f)); write(d); },
    async uploadTarget() { return null; },
    async objectSize(path) {
      const v = storage.getItem(DEMO_FILES + path);
      return v ? Math.floor(((v.length - v.indexOf(',') - 1) * 3) / 4) : null;
    },
    async landlordEmail() { return opts.userEmail(); },
  };
}

const randomHex = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
const addMonths = (iso: string, n: number) => { const d = new Date(iso); d.setMonth(d.getMonth() + n); return d.toISOString(); };

export function createDemoCandidatures(storage: Storage, userId: () => string | null, email: () => string): CandidaturesApi {
  const store = localCandidatureStore(storage, { userEmail: email });
  const appUrl = () => `${location.origin}${location.pathname}`;
  const engine = () => createCandidature({ store, appUrl: appUrl() });
  const meta = () => ({ ip: null, userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent });
  const uid = () => { const u = userId(); if (!u) throw new RepoError('Session expirée.'); return u; };
  const wrap = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { throw e instanceof CandidatureError ? new RepoError(e.message) : e; }
  };
  /** Règles de la base reproduites : conservation (3 mois si non retenu), purge des dossiers échus. */
  const purge = () => {
    const d = store.read();
    const now = Date.now();
    const gone = new Set(d.applications.filter((a) => {
      const until = a.status === 'retenue' ? null : a.status === 'depot_en_cours' ? Date.parse(a.created_at) + 86400_000 : Date.parse(addMonths(a.created_at, 3));
      return until !== null && until < now;
    }).map((a) => a.id));
    if (!gone.size) return;
    for (const f of d.files) if (gone.has(f.application_id)) storage.removeItem(DEMO_FILES + f.storage_path);
    write({ links: d.links, applications: d.applications.filter((a) => !gone.has(a.id)), people: d.people.filter((p) => !gone.has(p.application_id)), files: d.files.filter((f) => !gone.has(f.application_id)) });
  };
  const write = (d: DemoData) => store.write(d);
  const withPurge = (a: ApplicationRow): ApplicationRow => ({
    ...a, purge_after: a.status === 'retenue' ? null : a.status === 'depot_en_cours' ? new Date(Date.parse(a.created_at) + 86400_000).toISOString() : addMonths(a.created_at, 3),
  });
  return {
    async ready() { return true; },
    async links() { const u = userId(); return store.read().links.filter((l) => l.user_id === u).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
    async createLink(input) {
      const at = new Date().toISOString();
      const row: LinkRow = { id: crypto.randomUUID(), user_id: uid(), token: randomHex(), active: true, expires_at: null, created_at: at, updated_at: at, ...input };
      const d = store.read(); d.links.push(row); write(d);
      return row;
    },
    async updateLink(id, patch) { const d = store.read(); d.links = d.links.map((l) => (l.id === id ? { ...l, ...patch, updated_at: new Date().toISOString() } : l)); write(d); },
    async deleteLink(id) { const d = store.read(); d.links = d.links.filter((l) => l.id !== id); d.applications = d.applications.map((a) => (a.link_id === id ? { ...a, link_id: null } : a)); write(d); },
    async applications() {
      purge();
      const d = store.read();
      const u = userId();
      const strip = ({ upload_token_hash: _t, ip: _i, user_agent: _a, ...a }: ApplicationRow) => a;
      return assemble(d.applications.filter((a) => a.user_id === u).map(withPurge).map(strip), d.people, d.files);
    },
    async setStatus(id, status) {
      const d = store.read();
      d.applications = d.applications.map((a) => (a.id === id ? { ...a, status, decided_at: status === 'recue' ? null : new Date().toISOString() } : a));
      write(d);
    },
    async setLease(id, leaseId) {
      const d = store.read();
      d.applications = d.applications.map((a) => (a.id === id ? { ...a, status: 'retenue', lease_id: leaseId, decided_at: new Date().toISOString() } : a));
      write(d);
    },
    async deleteApplication(id) {
      const d = store.read();
      for (const f of d.files) if (f.application_id === id) storage.removeItem(DEMO_FILES + f.storage_path);
      write({ links: d.links, applications: d.applications.filter((a) => a.id !== id), people: d.people.filter((p) => p.application_id !== id), files: d.files.filter((f) => f.application_id !== id) });
    },
    async deleteFile(file) {
      storage.removeItem(DEMO_FILES + file.storage_path);
      const d = store.read(); d.files = d.files.filter((f) => f.id !== file.id); write(d);
    },
    async fileUrl(path) {
      const v = storage.getItem(DEMO_FILES + path);
      if (!v) throw new RepoError('Fichier introuvable.');
      return v;
    },
    link: (token) => wrap(() => engine().link(token)),
    submit: (token, input, files, progress) => wrap(async () => {
      const big = files.find((f) => f.size > DEMO_FILE_LIMIT);
      if (big) throw new RepoError(`Mode démonstration : fichiers de 2 Mo au plus (${big.name}). En ligne, la limite est de 20 Mo par document.`);
      const res = await engine().submit(token, meta(), input);
      let done = 0;
      progress?.(0, res.uploads.length);
      for (const u of res.uploads) {
        store.putFile(u.path, new Uint8Array(await files[u.index]!.arrayBuffer()), input.files[u.index]!.type || 'application/pdf');
        progress?.(++done, res.uploads.length);
      }
      const end = await engine().complete(res.application_id, res.upload_token, meta());
      if (end.missing.length) throw new RepoError(`Justificatifs non reçus : ${end.missing.join(', ')}.`);
    }),
  };
}
