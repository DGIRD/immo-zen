/**
 * Gestion déléguée : mandats, candidatures, demandes et relevés de gestion.
 * Réservée à l'administrateur (la base l'impose : propriétaire de la ligne ET administrateur).
 * En démonstration, les mêmes règles sont simulées dans le stockage local.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';
import type {
  ApplicationInput, Mandate, MandateApplication, MandateInput, ManagementRequest, ManagementStatement, RequestInput, StatementDraft,
} from '../domain/management.ts';
import { mandateErrors } from '../domain/management.ts';

export interface ManagementData { mandates: Mandate[]; applications: MandateApplication[]; requests: ManagementRequest[]; statements: ManagementStatement[] }

export interface ManagementApi {
  /** false : migration de la gestion déléguée non exécutée. */
  ready(): Promise<boolean>;
  load(): Promise<ManagementData>;
  saveMandate(id: string | null, version: number | null, input: MandateInput): Promise<Mandate>;
  deleteMandate(id: string): Promise<void>;
  saveApplication(id: string | null, version: number | null, input: ApplicationInput): Promise<MandateApplication>;
  deleteApplication(id: string): Promise<void>;
  saveRequest(id: string | null, version: number | null, input: RequestInput): Promise<ManagementRequest>;
  deleteRequest(id: string): Promise<void>;
  /** Arrête (ou réarrête, tant qu'il n'est pas versé) le relevé d'un mois. */
  closeStatement(mandateId: string, draft: StatementDraft): Promise<ManagementStatement>;
  markPaid(id: string, version: number, paidOn: string): Promise<void>;
  /** Annule un relevé arrêté non versé. */
  reopenStatement(id: string): Promise<void>;
}

const CONFLICT = 'Cet élément a été modifié depuis un autre appareil : rechargez la page avant de recommencer.';
const num = (v: unknown) => (v === null || v === undefined ? v : Number(v));
const toMandate = (r: Record<string, unknown>): Mandate => ({
  ...(r as unknown as Mandate),
  fee_location_pct: Number(r.fee_location_pct), fee_gestion_pct: Number(r.fee_gestion_pct), fee_gestion_min: Number(r.fee_gestion_min),
  fee_gli_pct: Number(r.fee_gli_pct), vat_rate: Number(r.vat_rate), works_auto_threshold: Number(r.works_auto_threshold),
});
const toApplication = (r: Record<string, unknown>): MandateApplication => ({ ...(r as unknown as MandateApplication), monthly_income: Number(r.monthly_income), guarantor_income: Number(r.guarantor_income) });
const toRequest = (r: Record<string, unknown>): ManagementRequest => ({ ...(r as unknown as ManagementRequest), final_cost: num(r.final_cost) as number | null });
const toStatement = (r: Record<string, unknown>): ManagementStatement => ({
  ...(r as unknown as ManagementStatement), called: Number(r.called), collected: Number(r.collected), fees: Number(r.fees), works: Number(r.works), payout: Number(r.payout),
});

function assertMandate(input: MandateInput) {
  const first = Object.values(mandateErrors(input))[0];
  if (first) throw new RepoError(first);
}

// ------------------------------------------------------------------ en ligne

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|does not exist/i.test(e.message ?? ''));
function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) throw missing(r.error) ? new RepoError('Mise à jour de la base requise : exécutez la migration de la gestion déléguée (20261205000100).') : new RepoError(r.error.message);
  return r.data;
}

export function createSupabaseManagement(sb: SupabaseClient): ManagementApi {
  async function save<T>(table: string, id: string | null, version: number | null, row: Record<string, unknown>, map: (r: Record<string, unknown>) => T): Promise<T> {
    if (!id) return map(check(await sb.from(table).insert(row).select('*').single()) as Record<string, unknown>);
    const rows = check(await sb.from(table).update(row).eq('id', id).eq('version', version ?? 0).select('*')) as Record<string, unknown>[];
    if (!rows.length) throw new RepoError(CONFLICT);
    return map(rows[0]!);
  }
  async function remove(table: string, id: string) { check(await sb.from(table).delete().eq('id', id)); }
  return {
    async ready() {
      const r = await sb.from('management_mandates').select('id').limit(1);
      return !missing(r.error);
    },
    async load() {
      const [m, a, r, s] = await Promise.all([
        sb.from('management_mandates').select('*').order('number', { ascending: true }),
        sb.from('management_applications').select('*').order('created_at', { ascending: true }),
        sb.from('management_requests').select('*').order('created_at', { ascending: false }),
        sb.from('management_statements').select('*').order('month', { ascending: false }),
      ]);
      return {
        mandates: (check(m) as Record<string, unknown>[]).map(toMandate),
        applications: (check(a) as Record<string, unknown>[]).map(toApplication),
        requests: (check(r) as Record<string, unknown>[]).map(toRequest),
        statements: (check(s) as Record<string, unknown>[]).map(toStatement),
      };
    },
    async saveMandate(id, version, input) { assertMandate(input); return save('management_mandates', id, version, { ...input }, toMandate); },
    deleteMandate: (id) => remove('management_mandates', id),
    saveApplication: (id, version, input) => save('management_applications', id, version, { ...input }, toApplication),
    deleteApplication: (id) => remove('management_applications', id),
    saveRequest: (id, version, input) => save('management_requests', id, version, { ...input }, toRequest),
    deleteRequest: (id) => remove('management_requests', id),
    async closeStatement(mandateId, d) {
      const row = { mandate_id: mandateId, month: `${d.month}-01`, called: d.called, collected: d.collected, fees: d.fees, works: d.works, payout: d.payout, lines: d.lines };
      return toStatement(check(await sb.from('management_statements').upsert(row, { onConflict: 'mandate_id,month' }).select('*').single()) as Record<string, unknown>);
    },
    async markPaid(id, version, paidOn) {
      const rows = check(await sb.from('management_statements').update({ status: 'verse', paid_on: paidOn }).eq('id', id).eq('version', version).select('id')) as unknown[];
      if (!rows.length) throw new RepoError(CONFLICT);
    },
    reopenStatement: (id) => remove('management_statements', id),
  };
}

// ------------------------------------------------------------------ démonstration

const DEMO_KEY = 'immozen:demo:management';

export function createDemoManagement(storage: Storage, userId: () => string | null): ManagementApi {
  const read = (): ManagementData => {
    try { const v = storage.getItem(DEMO_KEY); if (v) return JSON.parse(v) as ManagementData; } catch { /* stockage indisponible */ }
    return { mandates: [], applications: [], requests: [], statements: [] };
  };
  const write = (d: ManagementData) => { try { storage.setItem(DEMO_KEY, JSON.stringify(d)); } catch { /* stockage indisponible */ } };
  const stamp = () => new Date().toISOString();
  function upsert<T extends { id: string; version: number; created_at: string; updated_at: string; user_id: string }>(list: T[], id: string | null, version: number | null, input: object, extra: Partial<T> = {}): T {
    const now = stamp();
    if (!id) {
      const row = { ...input, ...extra, id: crypto.randomUUID(), user_id: userId() ?? 'demo', version: 1, created_at: now, updated_at: now } as T;
      list.push(row);
      return row;
    }
    const i = list.findIndex((x) => x.id === id);
    if (i < 0 || list[i]!.version !== version) throw new RepoError(CONFLICT);
    const row = { ...list[i]!, ...input, version: list[i]!.version + 1, updated_at: now } as T;
    list[i] = row;
    return row;
  }
  const mandateOf = (d: ManagementData, id: string) => {
    if (!d.mandates.some((m) => m.id === id)) throw new RepoError('Mandat introuvable.');
  };
  return {
    async ready() { return true; },
    async load() { return read(); },
    async saveMandate(id, version, input) {
      assertMandate(input);
      const d = read();
      const today = stamp().slice(0, 10);
      const next = d.mandates.reduce((a, m) => Math.max(a, m.number), 0) + 1;
      const row = upsert(d.mandates, id, version, input, id ? {} : { number: next, registered_on: today });
      write(d);
      return row;
    },
    async deleteMandate(id) {
      const d = read();
      const m = d.mandates.find((x) => x.id === id);
      if (m && m.status !== 'brouillon') throw new RepoError('Un mandat inscrit au registre ne peut pas être supprimé : résiliez-le.');
      d.mandates = d.mandates.filter((x) => x.id !== id);
      d.applications = d.applications.filter((x) => x.mandate_id !== id);
      d.requests = d.requests.filter((x) => x.mandate_id !== id);
      d.statements = d.statements.filter((x) => x.mandate_id !== id);
      write(d);
    },
    async saveApplication(id, version, input) {
      if (input.status === 'refusee' && !input.refusal_reason?.trim()) throw new RepoError('Motif de refus obligatoire.');
      const d = read(); mandateOf(d, input.mandate_id);
      const row = upsert(d.applications, id, version, input); write(d); return row;
    },
    async deleteApplication(id) { const d = read(); d.applications = d.applications.filter((x) => x.id !== id); write(d); },
    async saveRequest(id, version, input) {
      const d = read(); mandateOf(d, input.mandate_id);
      const row = upsert(d.requests, id, version, input); write(d); return row;
    },
    async deleteRequest(id) { const d = read(); d.requests = d.requests.filter((x) => x.id !== id); write(d); },
    async closeStatement(mandateId, draft) {
      const d = read(); mandateOf(d, mandateId);
      const month = `${draft.month}-01`;
      const cur = d.statements.find((s) => s.mandate_id === mandateId && s.month === month);
      if (cur?.status === 'verse') throw new RepoError('Relevé déjà versé : il ne peut plus être modifié ni supprimé.');
      const input = { mandate_id: mandateId, month, called: draft.called, collected: draft.collected, fees: draft.fees, works: draft.works, payout: draft.payout, lines: draft.lines };
      const row = upsert(d.statements, cur?.id ?? null, cur?.version ?? null, input, { status: 'arrete', paid_on: null } as Partial<ManagementStatement>);
      write(d);
      return row;
    },
    async markPaid(id, version, paidOn) {
      const d = read();
      const s = d.statements.find((x) => x.id === id);
      if (!s || s.version !== version) throw new RepoError(CONFLICT);
      if (s.status === 'verse') throw new RepoError('Relevé déjà versé.');
      upsert(d.statements, id, version, { status: 'verse', paid_on: paidOn });
      write(d);
    },
    async reopenStatement(id) {
      const d = read();
      if (d.statements.find((x) => x.id === id)?.status === 'verse') throw new RepoError('Relevé déjà versé : il ne peut plus être modifié ni supprimé.');
      d.statements = d.statements.filter((x) => x.id !== id);
      write(d);
    },
  };
}
