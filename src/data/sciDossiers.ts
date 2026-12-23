/**
 * Création de SCI clé en main : dossier envoyé à Immo-Zen (réponses et pièces), suivi des étapes par
 * l'administrateur (annonce légale, dépôt au guichet unique, régularisation, immatriculation).
 * En ligne : table sci_dossiers (RLS), paiement par la fonction « platform » (action envoi_sci), étapes par
 * iz_admin_sci_dossier. En démonstration, le même déroulé tourne dans le navigateur, sans paiement.
 */
import type { PieceCheck } from '../domain/pieceCheck.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';

export type SciDossierStatus = 'brouillon' | 'envoye' | 'annonce' | 'depose' | 'regularisation' | 'immatricule' | 'annule';
export const SCI_STATUS_LABELS: Record<SciDossierStatus, string> = {
  brouillon: 'Brouillon', envoye: 'Reçu, en relecture', annonce: 'Annonce légale commandée', depose: 'Déposé au guichet unique',
  regularisation: 'Complément demandé par le greffe', immatricule: 'Immatriculée', annule: 'Clos',
};
/** Pièce déposée ; esign : procédure de signature électronique dont elle est issue. */
export interface SciPiece { doc: string; path: string; title: string; esign?: string; check?: PieceCheck }
export interface SciDossierEvent { at: string; status: SciDossierStatus; note: string | null }
export interface SciDossierRow {
  id: string; user_id: string; name: string; data: Record<string, unknown>; pieces: Record<string, SciPiece>;
  status: SciDossierStatus; events: SciDossierEvent[]; siren: string | null; submitted_at: string | null; updated_at: string;
  /** Frais légaux payés (à l'envoi, ou d'avance avec la création). */
  fees_paid_at?: string | null;
  /** Pièces refusées par Immo-Zen (clé → motif) : le client en dépose une nouvelle version. */
  refused?: Record<string, { reason: string; at: string }>;
  /** Administration : e-mail du compte. */
  email?: string | null;
  /** Administration : date du dernier message du client, tant qu'Immo-Zen n'y a pas répondu. */
  unanswered?: string | null;
}

/** Message du fil « Contact » d'un dossier : le client écrit, Immo-Zen répond (e-mails des deux côtés). */
export interface SciMessage { id: string; dossier_id: string; author: 'client' | 'immozen'; body: string; created_at: string }

export interface SciDossiersApi {
  get(id: string): Promise<SciDossierRow | null>;
  /** Enregistre le brouillon (création ou mise à jour) ; renvoie la ligne. */
  save(id: string | null, name: string, data: Record<string, unknown>, pieces: Record<string, SciPiece>): Promise<SciDossierRow>;
  /** Paiement (frais légaux, et création si besoin) puis envoi : URL de paiement Stripe. */
  send(id: string): Promise<string>;
  /** Tout payer d'avance (création + frais légaux) à l'étape des statuts : URL de paiement Stripe. */
  prepay(id: string): Promise<string>;
  /** Envoi d'un dossier dont les frais légaux sont déjà payés. */
  submit(id: string): Promise<void>;
  /** Fil des messages d'un dossier. */
  messages(id: string): Promise<SciMessage[]>;
  /** Message du client : contact@immo-zen.fr le reçoit par e-mail. */
  postMessage(id: string, body: string): Promise<void>;
  /** Nouvelle version d'une pièce refusée (dossier envoyé). */
  replacePiece(id: string, key: string, piece: SciPiece): Promise<SciDossierRow>;
  // administrateur
  list(): Promise<SciDossierRow[]>;
  /** Réponse d'Immo-Zen : le client est prévenu par e-mail. */
  reply(id: string, body: string): Promise<void>;
  step(id: string, status: SciDossierStatus, note: string | null, siren: string | null): Promise<void>;
  /** Pièce refusée : le client est prévenu (message et e-mail) et peut en déposer une nouvelle. */
  refuse(id: string, key: string, reason: string): Promise<void>;
}

const COLUMNS = 'id, user_id, name, data, pieces, status, events, siren, submitted_at, updated_at, fees_paid_at, refused';
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    if (missing(r.error)) throw new RepoError('Mise à jour de la base requise pour la création de SCI clé en main.');
    if (r.error.code === '23505') throw new RepoError('Un dossier existe déjà pour une SCI de ce nom.');
    throw new RepoError(r.error.message);
  }
  return r.data;
}

/** Dossiers dont le dernier message vient du client (messages du plus récent au plus ancien) : dossier → date. */
export function unansweredBy(messages: Pick<SciMessage, 'dossier_id' | 'author' | 'created_at'>[]): Map<string, string> {
  const last = new Map<string, Pick<SciMessage, 'author' | 'created_at'>>();
  for (const m of messages) if (!last.has(m.dossier_id)) last.set(m.dossier_id, m);
  return new Map([...last].filter(([, m]) => m.author === 'client').map(([id, m]) => [id, m.created_at]));
}

export function createSupabaseSciDossiers(sb: SupabaseClient, invoke: (body: Record<string, unknown>) => Promise<Record<string, unknown>>): SciDossiersApi {
  return {
    async get(id) { return check(await sb.from('sci_dossiers').select(COLUMNS).eq('id', id).maybeSingle()) as SciDossierRow | null; },
    async save(id, name, data, pieces) {
      if (id) {
        const row = check(await sb.from('sci_dossiers').update({ name: name.trim(), data, pieces }).eq('id', id).select(COLUMNS).maybeSingle()) as SciDossierRow | null;
        if (row) return row;
        const current = check(await sb.from('sci_dossiers').select(COLUMNS).eq('id', id).maybeSingle()) as SciDossierRow | null;
        if (current) return current; // déjà envoyé : plus modifiable
      }
      return check(await sb.from('sci_dossiers').insert({ name: name.trim(), data, pieces }).select(COLUMNS).single()) as SciDossierRow;
    },
    async send(id) { return String((await invoke({ action: 'envoi_sci', dossier: id })).url); },
    async prepay(id) { return String((await invoke({ action: 'envoi_sci', dossier: id, etape: 'avance' })).url); },
    async submit(id) { check(await sb.rpc('iz_sci_submit', { p_dossier: id })); },
    async messages(id) { return check(await sb.from('sci_messages').select('id, dossier_id, author, body, created_at').eq('dossier_id', id).order('created_at').limit(500)) as SciMessage[]; },
    async postMessage(id, body) { check(await sb.from('sci_messages').insert({ dossier_id: id, body: body.trim() })); },
    async reply(id, body) { check(await sb.rpc('iz_admin_sci_message', { p_dossier: id, p_body: body })); },
    async replacePiece(id, key, piece) { return check(await sb.rpc('iz_sci_piece_replace', { p_dossier: id, p_key: key, p_piece: piece })) as SciDossierRow; },
    async refuse(id, key, reason) { check(await sb.rpc('iz_admin_sci_piece_refuse', { p_dossier: id, p_key: key, p_reason: reason })); },
    async list() {
      const sent = check(await sb.from('sci_dossiers').select(COLUMNS).neq('status', 'brouillon').order('submitted_at', { ascending: false }).limit(200)) as SciDossierRow[];
      // brouillons dont le client a écrit à Immo-Zen (bouton « Contact »)
      const asked = check(await sb.from('sci_messages').select('dossier_id, author, created_at').order('created_at', { ascending: false }).limit(1000)) as Pick<SciMessage, 'dossier_id' | 'author' | 'created_at'>[];
      const waiting = unansweredBy(asked);
      const ids = [...new Set(asked.filter((m) => m.author === 'client').map((m) => m.dossier_id))].filter((id) => !sent.some((r) => r.id === id));
      const drafts = ids.length ? check(await sb.from('sci_dossiers').select(COLUMNS).in('id', ids.slice(0, 100))) as SciDossierRow[] : [];
      const rows = [...drafts, ...sent];
      // e-mail des comptes (liste des comptes de l'administration)
      const users = await sb.rpc('iz_admin_users');
      const emails = new Map(((users.data ?? []) as { user_id: string; email: string }[]).map((u) => [u.user_id, u.email]));
      return rows.map((r) => ({ ...r, email: emails.get(r.user_id) ?? null, unanswered: waiting.get(r.id) ?? null }));
    },
    async step(id, status, note, siren) { check(await sb.rpc('iz_admin_sci_dossier', { p_dossier: id, p_status: status, p_note: note, p_siren: siren })); },
  };
}

export function createDemoSciDossiers(storage: Storage, userId: () => string | null): SciDossiersApi {
  const KEY = 'immozen:demo:dossiers-sci';
  const MSG = 'immozen:demo:messages-sci';
  const readMsg = (): SciMessage[] => { try { return JSON.parse(storage.getItem(MSG) ?? '[]') as SciMessage[]; } catch { return []; } };
  const addMsg = (dossier_id: string, author: SciMessage['author'], body: string) => {
    if (!body.trim()) throw new RepoError('Message vide.');
    try { storage.setItem(MSG, JSON.stringify([...readMsg(), { id: crypto.randomUUID(), dossier_id, author, body: body.trim().slice(0, 4000), created_at: new Date().toISOString() }])); } catch { /* stockage plein */ }
  };
  const read = (): SciDossierRow[] => { try { return JSON.parse(storage.getItem(KEY) ?? '[]') as SciDossierRow[]; } catch { return []; } };
  const write = (rows: SciDossierRow[]) => { try { storage.setItem(KEY, JSON.stringify(rows)); } catch { /* stockage plein */ } };
  return {
    async get(id) { return read().find((r) => r.id === id) ?? null; },
    async save(id, name, data, pieces) {
      const rows = read();
      const now = new Date().toISOString();
      const cur = id ? rows.find((r) => r.id === id) : undefined;
      if (cur && cur.status !== 'brouillon') return cur;
      if (rows.some((r) => r.id !== id && r.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new RepoError('Un dossier existe déjà pour une SCI de ce nom.');
      const row: SciDossierRow = cur ? { ...cur, name: name.trim(), data, pieces, updated_at: now }
        : { id: crypto.randomUUID(), user_id: userId() ?? 'demo', name: name.trim(), data, pieces, status: 'brouillon', events: [], siren: null, submitted_at: null, updated_at: now };
      write([row, ...rows.filter((r) => r.id !== row.id)]);
      return row;
    },
    // démonstration : pas de paiement, le dossier part directement
    async send(id) {
      const rows = read();
      const now = new Date().toISOString();
      write(rows.map((r) => (r.id === id && r.status === 'brouillon' ? { ...r, status: 'envoye', submitted_at: now, events: [{ at: now, status: 'envoye', note: 'Dossier envoyé (démonstration, sans paiement)' }] } : r)));
      return '#/creer-sci?retour=envoye';
    },
    async prepay(id) {
      const now = new Date().toISOString();
      write(read().map((r) => (r.id === id && r.status === 'brouillon' ? { ...r, fees_paid_at: now } : r)));
      return '#/creer-sci?retour=paye';
    },
    async submit(id) {
      const now = new Date().toISOString();
      write(read().map((r) => (r.id === id && r.status === 'brouillon' && r.fees_paid_at ? { ...r, status: 'envoye', submitted_at: now, events: [{ at: now, status: 'envoye', note: 'Dossier envoyé (frais légaux payés d’avance)' }] } : r)));
    },
    async messages(id) { return readMsg().filter((m) => m.dossier_id === id); },
    async postMessage(id, body) { addMsg(id, 'client', body); },
    async reply(id, body) { addMsg(id, 'immozen', body); },
    async replacePiece(id, key, piece) {
      const cur = read().find((r) => r.id === id);
      if (!cur?.refused?.[key]) throw new RepoError('Cette pièce n’est pas à remplacer.');
      const { [key]: _done, ...refused } = cur.refused;
      const row = { ...cur, pieces: { ...cur.pieces, [key]: piece }, refused };
      write(read().map((r) => (r.id === id ? row : r)));
      return row;
    },
    async refuse(id, key, reason) {
      if (reason.trim().length < 3) throw new RepoError('Indiquez le motif du refus.');
      const row = read().find((r) => r.id === id);
      write(read().map((r) => (r.id === id ? { ...r, refused: { ...(r.refused ?? {}), [key]: { reason: reason.trim(), at: new Date().toISOString() } } } : r)));
      addMsg(id, 'immozen', `Pièce à remplacer : ${row?.pieces[key]?.title ?? key}\nMotif : ${reason.trim()}`);
    },
    async list() { const asked = new Set(readMsg().map((m) => m.dossier_id)); const waiting = unansweredBy([...readMsg()].reverse()); return read().filter((r) => r.status !== 'brouillon' || asked.has(r.id)).map((r) => ({ ...r, unanswered: waiting.get(r.id) ?? null })); },
    async step(id, status, note, siren) {
      if (status === 'immatricule' && !/^\d{9}$/.test((siren ?? '').replace(/\s/g, ''))) throw new RepoError('Indiquez le SIREN (9 chiffres).');
      const now = new Date().toISOString();
      write(read().map((r) => (r.id === id ? { ...r, status, siren: siren ? siren.replace(/\s/g, '') : r.siren, events: [...r.events, { at: now, status, note: note?.trim() || null }] } : r)));
    },
  };
}
