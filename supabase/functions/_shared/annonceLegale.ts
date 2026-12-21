/**
 * Commande de l'annonce légale de constitution d'un dossier SCI clé en main (administrateur seul).
 *
 *   prepare(dossier)  → département du siège, journaux habilités, type « constitution de SCI », commandes passées
 *   quote(input)      → devis Pappers (prix HT, date de parution, bouclage)
 *   order(input)      → verrou, publication (débit du solde Pappers en production), attestation rangée dans les
 *                       documents du client et dans les pièces du dossier ; en production, dossier passé à « annonce »
 *                       (en essai, l'attestation va dans les documents de l'administrateur et le client n'est pas prévenu)
 *   refresh(dossier)  → statut Pappers relu ; une fois publiée, justificatif de parution rangé (production)
 *
 * Le stockage et l'étape du dossier sont injectés (Store) : le module est testé sans Supabase.
 */
import {
  departementFromAddress, isCancelled, isPublished, noticeHtml, pickSciConstitution, PappersError, priceCents,
  type PappersAnnonce, type PappersClient, type PappersJournal, type PappersType,
} from './pappers.ts';

export interface DossierRow { id: string; user_id: string; name: string; status: string; data: { seat?: string } & Record<string, unknown> }
export interface OrderRow {
  id: string; dossier_id: string; user_id: string; mode: 'test' | 'production'; status: string; id_commande: number | null;
  departement: string; journal_id: string; journal: string | null; type_id: string; type_label: string | null; content: string;
  price_cents: number | null; publication_date: string | null; closing_date: string | null; notice_number: string | null;
  attestation_doc: string | null; justificatif_doc: string | null; error: string | null; created_at: string;
}
export interface SavedDoc { doc: string; path: string; title: string }
export interface Store {
  dossier(id: string): Promise<DossierRow | null>;
  orders(dossierId: string): Promise<OrderRow[]>;
  /** Insère la commande ; renvoie null si une commande active existe déjà (index unique). */
  lock(row: Omit<OrderRow, 'id' | 'status' | 'id_commande' | 'journal' | 'type_label' | 'price_cents' | 'publication_date' | 'closing_date' | 'notice_number' | 'attestation_doc' | 'justificatif_doc' | 'error' | 'created_at'> & { journal: string | null; type_label: string | null; ordered_by: string }): Promise<OrderRow | null>;
  update(id: string, patch: Partial<OrderRow>): Promise<OrderRow>;
  /** Range un PDF dans les documents du client (stockage + ligne documents). */
  saveDocument(userId: string, path: string, bytes: Uint8Array, title: string, notes: string): Promise<SavedDoc>;
  /** Ajoute une pièce au dossier (clé « annonce », « justificatif_annonce »). */
  setPiece(dossierId: string, key: string, piece: SavedDoc): Promise<void>;
  /** Passe le dossier à l'étape « annonce » (e-mail au client avec la note). */
  markAnnonce(dossierId: string, note: string): Promise<void>;
}

export class AnnonceError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

const ORDERABLE = ['envoye', 'annonce'];
const frDate = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : iso ?? '');

export function annonceEngine(deps: { client: PappersClient; store: Store; adminId: string; now?: () => Date }) {
  const { client, store } = deps;
  const mode = client.mode;

  async function dossierOf(id: string): Promise<DossierRow> {
    const d = await store.dossier(id);
    if (!d) throw new AnnonceError('Dossier introuvable.', 404);
    if (d.status === 'brouillon') throw new AnnonceError('Ce dossier n’a pas encore été envoyé par le client.');
    return d;
  }
  function departementOf(d: DossierRow): string {
    const dep = departementFromAddress(String(d.data.seat ?? ''));
    if (!dep) throw new AnnonceError('Code postal du siège introuvable dans le dossier : complétez l’adresse du siège avec le client.');
    return dep;
  }

  async function attach(o: OrderRow, d: DossierRow, kind: 'attestation' | 'justificatif'): Promise<OrderRow> {
    if (!o.id_commande) return o;
    const bytes = kind === 'attestation' ? await client.attestation(o.id_commande) : await client.justificatif(o.id_commande);
    if (!bytes.length || String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') throw new AnnonceError(`Le ${kind === 'attestation' ? 'attestation' : 'justificatif'} renvoyé par Pappers n’est pas un PDF.`, 502);
    const label = kind === 'attestation' ? 'Attestation de parution' : 'Justificatif de parution';
    const title = `${label} – annonce légale ${d.name}${mode === 'test' ? ' (essai)' : ''}`.slice(0, 200);
    // essai (préproduction) : rangé chez l'administrateur, jamais dans les documents du client
    const owner = mode === 'production' ? d.user_id : deps.adminId;
    const path = `${owner}/sci/${d.id}/${kind}-annonce-${mode}-${o.id_commande}.pdf`;
    const notes = `Annonce n° ${o.id_commande}${o.journal ? `, ${o.journal}` : ''}${o.publication_date ? `, parution du ${frDate(o.publication_date)}` : ''}. Commandée par Immo-Zen via Pappers Services.`;
    const saved = await store.saveDocument(owner, path, bytes, title, notes);
    if (mode === 'production') await store.setPiece(d.id, kind === 'attestation' ? 'annonce' : 'justificatif_annonce', saved);
    return store.update(o.id, kind === 'attestation' ? { attestation_doc: saved.doc } : { justificatif_doc: saved.doc });
  }

  function fromPappers(a: PappersAnnonce): Partial<OrderRow> {
    return {
      status: (a.statut || 'En cours').slice(0, 60), id_commande: Number(a.id_commande) || null, journal: a.journal_publication ?? null,
      price_cents: priceCents(a.prix_total_ht), notice_number: a.numero_annonce || null, closing_date: a.date_bouclage || null,
      publication_date: a.date_publication && /^\d{4}-\d{2}-\d{2}/.test(a.date_publication) ? a.date_publication.slice(0, 10) : null,
    };
  }

  return {
    mode,
    async prepare(dossierId: string): Promise<{ mode: string; departement: string; journaux: PappersJournal[]; types: PappersType[]; type: PappersType | null; orders: OrderRow[] }> {
      const d = await dossierOf(dossierId);
      const departement = departementOf(d);
      const [journaux, all, orders] = await Promise.all([client.journaux(departement).catch((e) => {
        if (e instanceof PappersError && e.status === 404) return [] as PappersJournal[];
        throw e;
      }), client.types(), store.orders(dossierId)]);
      const types = all.filter((t) => /constitution|creation|création/i.test(`${t.categorie} ${t.nom}`));
      return { mode, departement, journaux, types, type: pickSciConstitution(all), orders };
    },

    async quote(input: { dossier: string; id_journal: string; id_annonce: string; contenu: string }) {
      const d = await dossierOf(input.dossier);
      const contenu = noticeHtml(input.contenu);
      if (contenu.length < 40) throw new AnnonceError('Texte de l’annonce trop court.');
      return client.devis({ id_journal: input.id_journal, id_annonce: input.id_annonce, departement: departementOf(d), contenu });
    },

    async order(input: { dossier: string; id_journal: string; journal?: string | null; id_annonce: string; type_label?: string | null; contenu: string; date_publication?: string | null }): Promise<OrderRow> {
      const d = await dossierOf(input.dossier);
      if (mode === 'production' && !ORDERABLE.includes(d.status)) throw new AnnonceError('L’annonce se commande quand le dossier est reçu (statut « Reçu, en relecture »).');
      const contenu = noticeHtml(input.contenu);
      if (contenu.length < 40) throw new AnnonceError('Texte de l’annonce trop court.');
      if (!input.id_journal || !input.id_annonce) throw new AnnonceError('Choisissez le journal et le type d’annonce.');
      if (input.date_publication && !/^\d{4}-\d{2}-\d{2}$/.test(input.date_publication)) throw new AnnonceError('Date de parution invalide.');
      const departement = departementOf(d);
      const locked = await store.lock({
        dossier_id: d.id, user_id: d.user_id, mode, departement, journal_id: input.id_journal, journal: input.journal ?? null,
        type_id: input.id_annonce, type_label: input.type_label ?? null, content: contenu, ordered_by: deps.adminId,
      });
      if (!locked) throw new AnnonceError(`Une annonce ${mode === 'test' ? 'd’essai ' : ''}est déjà commandée pour ce dossier : suivez-la ou annulez-la chez Pappers.`, 409);

      let o: OrderRow;
      try {
        const a = await client.publier({ id_journal: input.id_journal, id_annonce: input.id_annonce, departement, contenu, date_publication: input.date_publication ?? null });
        o = await store.update(locked.id, fromPappers(a));
      } catch (e) {
        await store.update(locked.id, { status: 'Échec', error: String((e as Error).message).slice(0, 1000) });
        throw e;
      }
      // l'attestation est délivrée tout de suite ; si elle manque, « Suivre l'annonce » la récupère
      try { o = await attach(o, d, 'attestation'); } catch (e) { o = await store.update(o.id, { error: `Attestation non récupérée : ${(e as Error).message}`.slice(0, 1000) }); }
      if (mode === 'production' && d.status === 'envoye') {
        const note = `Annonce commandée${o.journal ? ` dans ${o.journal}` : ''}${o.publication_date ? `, parution prévue le ${frDate(o.publication_date)}` : ''}. L’attestation de parution est dans vos documents.`;
        await store.markAnnonce(d.id, note);
      }
      return o;
    },

    async refresh(dossierId: string): Promise<OrderRow | null> {
      const d = await dossierOf(dossierId);
      const o = (await store.orders(dossierId)).find((x) => x.mode === mode && x.id_commande && x.status !== 'Échec');
      if (!o?.id_commande) return null;
      const a = await client.annonce(o.id_commande);
      // GET /annonces renvoie « En attente de publication » au lieu de la date prévue : on garde celle de la commande
      const fresh = fromPappers(a);
      if (!fresh.publication_date) delete fresh.publication_date;
      if (!fresh.closing_date) delete fresh.closing_date;
      let row = await store.update(o.id, { ...fresh, error: null });
      if (isCancelled(a)) return row;
      if (!row.attestation_doc) { try { row = await attach(row, d, 'attestation'); } catch { /* réessayé au prochain suivi */ } }
      // le justificatif n'existe pas en mode test (documentation Pappers)
      if (isPublished(a) && mode === 'production' && !row.justificatif_doc) { try { row = await attach(row, d, 'justificatif'); } catch { /* le journal ne l'a pas encore fourni */ } }
      return row;
    },
  };
}
