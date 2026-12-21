/**
 * Pappers Services : commande des annonces légales par API (création de SCI clé en main).
 *
 * Documentation : https://services.pappers.fr/api/documentation (fichier /documentation.yaml).
 *   - test       : https://test-api-services.pappers.fr/v1/annonces-legales/ (aucun débit, pas de justificatif)
 *   - production : https://api-services.pappers.fr/v1/annonces-legales/ (débit du solde prépayé du compte)
 * La clé est envoyée dans l'en-tête « Authorization: Bearer <clé> » (jamais dans l'URL : elle finirait dans les journaux).
 *
 * Routes utilisées : GET /journaux?departement, GET /types-annonces, POST /devis, POST /publication,
 * GET /annonces/:id_commande, GET /attestation?id_commande (PDF), GET /justificatif?id_commande (PDF, production).
 * Pas de webhook : le statut se lit à la demande (« Suivre l'annonce »).
 *
 * Module sans dépendance Deno : testé avec Node (tests/pappers.test.ts).
 */

export type PappersMode = 'test' | 'production';
export const PAPPERS_URLS: Record<PappersMode, string> = {
  test: 'https://test-api-services.pappers.fr/v1/annonces-legales',
  production: 'https://api-services.pappers.fr/v1/annonces-legales',
};

export interface PappersJournal { id: string; nom: string }
export interface PappersType { id: string; nom: string; categorie: string }
export interface PappersDevis { prix_total_ht: string; date_publication: string; date_bouclage: string; journal_publication: string }
export interface PappersAnnonce {
  id_commande: number; type_annonce: string; date_creation?: string; date_publication?: string; date_bouclage?: string;
  numero_annonce?: string; journal_publication?: string; statut: string; content?: string; prix_total_ht?: string; lien_paiement?: string;
}
export interface PappersOrder { id_journal: string; id_annonce: string; departement: string; contenu: string; date_publication?: string | null }

export class PappersError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

/** Mode et clé d'après les secrets : PAPPERS_SERVICES_MODE (test par défaut), PAPPERS_SERVICES_API_KEY_TEST, PAPPERS_SERVICES_API_KEY. */
export function pappersConfig(get: (k: string) => string | undefined): { mode: PappersMode; key: string } | { error: string } {
  const mode: PappersMode = (get('PAPPERS_SERVICES_MODE') ?? '').trim().toLowerCase() === 'production' ? 'production' : 'test';
  const key = (mode === 'production' ? get('PAPPERS_SERVICES_API_KEY') : get('PAPPERS_SERVICES_API_KEY_TEST'))?.trim() ?? '';
  if (!key) return { error: `Clé Pappers Services ${mode === 'production' ? 'de production (PAPPERS_SERVICES_API_KEY)' : 'de test (PAPPERS_SERVICES_API_KEY_TEST)'} absente des secrets des fonctions.` };
  return { mode, key };
}

const MESSAGES: Record<number, string> = {
  400: 'Pappers Services refuse la demande (paramètre manquant ou texte mal formé).',
  401: 'Clé Pappers Services refusée : vérifiez le secret et le mode (test ou production).',
  402: 'Solde Pappers Services insuffisant : rechargez le compte (Moyens de paiement et solde).',
  404: 'Introuvable chez Pappers Services.',
};

export function pappersClient(opts: { mode: PappersMode; key: string; fetch: Fetch }) {
  const base = PAPPERS_URLS[opts.mode];
  const headers = { Authorization: `Bearer ${opts.key}`, Accept: 'application/json' };

  async function call(method: 'GET' | 'POST', path: string, params: Record<string, string | undefined | null> = {}, binary = false) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') q.set(k, v);
    const qs = q.toString();
    // GET : paramètres dans l'URL. POST : corps JSON (l'API de production lit le corps : avec les seuls paramètres
    // d'URL déclarés « in: query » par la documentation, elle répond « Le paramètre departement est manquant »),
    // et les mêmes paramètres dans l'URL. La clé reste dans l'en-tête.
    const url = `${base}${path}${qs ? `?${qs}` : ''}`;
    const init = method === 'GET'
      ? { method, headers }
      : { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(q)) };
    let res;
    try { res = await opts.fetch(url, init); } catch { throw new PappersError('Pappers Services ne répond pas : réessayez dans quelques minutes.', 503); }
    if (!res.ok) {
      let detail = '';
      try { const t = await res.text(); const j = JSON.parse(t); detail = String(j?.message ?? j?.error ?? '').slice(0, 300); } catch { /* corps illisible */ }
      throw new PappersError([MESSAGES[res.status] ?? `Pappers Services : erreur ${res.status}.`, detail].filter(Boolean).join(' '), res.status === 401 ? 502 : res.status === 404 ? 404 : 502);
    }
    return binary ? new Uint8Array(await res.arrayBuffer()) : await res.json();
  }

  return {
    mode: opts.mode,
    journaux: async (departement: string) => (await call('GET', '/journaux', { departement })) as PappersJournal[],
    types: async () => (await call('GET', '/types-annonces')) as PappersType[],
    devis: async (o: PappersOrder) => (await call('POST', '/devis', orderParams(o))) as PappersDevis,
    publier: async (o: PappersOrder) => (await call('POST', '/publication', orderParams(o))) as PappersAnnonce,
    annonce: async (id: number | string) => (await call('GET', `/annonces/${encodeURIComponent(String(id))}`)) as PappersAnnonce,
    attestation: async (id: number | string) => (await call('GET', '/attestation', { id_commande: String(id) }, true)) as Uint8Array,
    justificatif: async (id: number | string) => (await call('GET', '/justificatif', { id_commande: String(id) }, true)) as Uint8Array,
  };
}
export type PappersClient = ReturnType<typeof pappersClient>;

function orderParams(o: PappersOrder): Record<string, string | null | undefined> {
  return { id_journal: o.id_journal, id_annonce: o.id_annonce, departement: o.departement, contenu: o.contenu, date_publication: o.date_publication ?? null };
}

/**
 * Département du siège d'après son code postal (dernier groupe de 5 chiffres de l'adresse).
 * Corse : 200xx-201xx → 2A, 202xx-206xx → 2B ; outre-mer : 971 à 976 ; Monaco (980) refusé.
 */
export function departementFromAddress(address: string): string | null {
  const all = address.match(/\b\d{5}\b/g);
  const cp = all?.[all.length - 1];
  if (!cp) return null;
  if (cp.startsWith('20')) return Number(cp) < 20200 ? '2A' : '2B';
  if (cp.startsWith('97')) return ['971', '972', '973', '974', '975', '976'].includes(cp.slice(0, 3)) ? cp.slice(0, 3) : null;
  if (cp.startsWith('98')) return null;
  return cp.slice(0, 2);
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Type « constitution de SCI » dans la liste Pappers (le plus précis d'abord, puis constitution de société civile). */
export function pickSciConstitution(types: PappersType[]): PappersType | null {
  const score = (t: PappersType) => {
    const n = plain(`${t.categorie} ${t.nom}`);
    if (!/constitution|creation/.test(n)) return 0;
    if (/\bsci\b|civile immobiliere/.test(n)) return 3;
    if (/societe civile|\bsc\b/.test(n)) return 2;
    return 0;
  };
  let best: PappersType | null = null; let bestScore = 0;
  for (const t of types) { const s = score(t); if (s > bestScore) { best = t; bestScore = s; } }
  return best;
}

/**
 * Texte de l'annonce au format accepté par Pappers : une ligne = un paragraphe <p>, intitulés « Xxx : » en gras,
 * seules les balises p et b, caractères spéciaux remplacés (apostrophes et guillemets typographiques, espaces insécables).
 */
export function noticeHtml(text: string): string {
  const clean = (s: string) => s
    .replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\u00ab[\s\u00a0\u202f]*/g, '"').replace(/[\s\u00a0\u202f]*\u00bb/g, '"').replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[ \t]+/g, ' ').trim();
  return text.split(/\r?\n/).map(clean).filter(Boolean).map((line) => {
    const m = line.match(/^([^:.]{2,40}) : (.*)$/);
    return m ? `<p><b>${m[1]} :</b> ${m[2]}</p>` : `<p>${line}</p>`;
  }).join('');
}

/** Statut Pappers → libellé court et étape du dossier. */
export function isPublished(a: Pick<PappersAnnonce, 'statut'>): boolean { return plain(a.statut ?? '') === 'publiee'; }
export function isCancelled(a: Pick<PappersAnnonce, 'statut'>): boolean { return plain(a.statut ?? '') === 'annulee'; }

/** Prix HT renvoyé en texte (« 191,00 », « 191.00 », « 191 € ») → centimes. */
export function priceCents(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^\d,.-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
