/**
 * Annonce légale de constitution des SCI clé en main, commandée chez Pappers Services par la fonction
 * « annonce-legale » (administrateur seul ; voir docs/ANNONCES-LEGALES.md). En démonstration, le déroulé est
 * simulé dans le navigateur (aucun appel, aucun débit).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { RepoError } from './repo.ts';

export interface LegalJournal { id: string; nom: string }
export interface LegalNoticeType { id: string; nom: string; categorie: string }
export interface LegalNoticeQuote { prix_total_ht: string; date_publication: string; date_bouclage: string; journal_publication: string }
export interface LegalNoticeOrder {
  id: string; dossier_id: string; mode: 'test' | 'production' | 'demo'; status: string; id_commande: number | null;
  departement: string; journal: string | null; type_label: string | null; price_cents: number | null;
  publication_date: string | null; closing_date: string | null; notice_number: string | null;
  attestation_doc: string | null; justificatif_doc: string | null; error: string | null; created_at: string;
}
export interface LegalNoticePrep {
  mode: 'test' | 'production' | 'demo'; departement: string; journaux: LegalJournal[]; types: LegalNoticeType[];
  type: LegalNoticeType | null; orders: LegalNoticeOrder[];
}
export interface LegalNoticeInput { id_journal: string; journal: string | null; id_annonce: string; type_label: string | null; contenu: string; date_publication: string | null }

export interface LegalNoticesApi {
  prepare(dossier: string): Promise<LegalNoticePrep>;
  quote(dossier: string, input: LegalNoticeInput): Promise<LegalNoticeQuote>;
  order(dossier: string, input: LegalNoticeInput): Promise<LegalNoticeOrder>;
  refresh(dossier: string): Promise<LegalNoticeOrder | null>;
  /** Kbis reçu du greffe : rangé dans les documents du client et dans le dossier. */
  kbis(dossier: string, pdf: Uint8Array): Promise<void>;
}
function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function createSupabaseLegalNotices(sb: SupabaseClient): LegalNoticesApi {
  async function invoke(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await sb.functions.invoke('annonce-legale', { body });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      if (!ctx || ctx.status === 404 && !(await ctx.clone().json().catch(() => null))?.error) throw new RepoError('Service d’annonces légales indisponible : la fonction « annonce-legale » n’est peut-être pas encore déployée.');
      let msg = 'Service d’annonces légales indisponible.';
      try { const j = await ctx.json(); if (j?.error) msg = j.error; } catch { /* corps illisible */ }
      throw new RepoError(msg);
    }
    return data as Record<string, unknown>;
  }
  return {
    async prepare(dossier) { return (await invoke({ action: 'preparer', dossier })) as unknown as LegalNoticePrep; },
    async quote(dossier, input) { return (await invoke({ action: 'devis', dossier, ...input })).devis as LegalNoticeQuote; },
    async order(dossier, input) { return (await invoke({ action: 'commander', dossier, ...input })).order as LegalNoticeOrder; },
    async refresh(dossier) { return ((await invoke({ action: 'suivre', dossier })).order ?? null) as LegalNoticeOrder | null; },
    async kbis(dossier, pdf) { await invoke({ action: 'kbis', dossier, pdf_b64: b64(pdf) }); },
  };
}

const DEMO_KEY = 'immozen:demo-annonces-legales';
export function createDemoLegalNotices(storage: Storage): LegalNoticesApi {
  const read = (): LegalNoticeOrder[] => { try { return JSON.parse(storage.getItem(DEMO_KEY) ?? '[]'); } catch { return []; } };
  const write = (rows: LegalNoticeOrder[]) => storage.setItem(DEMO_KEY, JSON.stringify(rows));
  const journaux = [{ id: 'demo-1', nom: 'Journal d’annonces légales (démonstration)' }];
  const types = [{ id: 'demo-sci', nom: 'Constitution SCI', categorie: 'Constitution' }];
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return {
    async prepare(dossier) { return { mode: 'demo', departement: '94', journaux, types, type: types[0]!, orders: read().filter((o) => o.dossier_id === dossier) }; },
    async quote() { return { prix_total_ht: '191,00', date_publication: inDays(3), date_bouclage: inDays(1), journal_publication: journaux[0]!.nom }; },
    async order(dossier, input) {
      const rows = read();
      if (rows.some((o) => o.dossier_id === dossier && o.status !== 'Annulée')) throw new RepoError('Une annonce est déjà commandée pour ce dossier.');
      const o: LegalNoticeOrder = {
        id: crypto.randomUUID(), dossier_id: dossier, mode: 'demo', status: 'En cours', id_commande: 1000 + rows.length, departement: '94',
        journal: input.journal, type_label: input.type_label, price_cents: 19100, publication_date: input.date_publication ?? inDays(3), closing_date: inDays(1),
        notice_number: null, attestation_doc: null, justificatif_doc: null, error: null, created_at: new Date().toISOString(),
      };
      write([...rows, o]);
      return o;
    },
    async kbis(dossier) {
      // démonstration : le Kbis est noté dans le dossier, sans fichier
      const key = 'immozen:demo:dossiers-sci';
      const rows = JSON.parse(storage.getItem(key) ?? '[]') as { id: string; name: string; pieces: Record<string, unknown> }[];
      const d = rows.find((x) => x.id === dossier);
      if (!d) throw new RepoError('Dossier introuvable.');
      d.pieces = { ...(d.pieces ?? {}), kbis: { doc: 'demo-kbis', path: 'demo/kbis.pdf', title: `Kbis de ${d.name}` } };
      storage.setItem(key, JSON.stringify(rows));
    },
    async refresh(dossier) {
      const rows = read();
      const o = rows.find((x) => x.dossier_id === dossier);
      if (!o) return null;
      o.status = 'Publiée'; o.notice_number = `DEMO-${o.id_commande}`;
      write(rows);
      return o;
    },
  };
}
