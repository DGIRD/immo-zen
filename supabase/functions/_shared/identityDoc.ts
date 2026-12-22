// Immo-Zen – lecture d'une pièce du dossier de création de SCI (pièce d'identité, justificatif de domicile, extrait Kbis)
// pour préremplir le questionnaire. Partagé entre la fonction serveur « justificatif » (lecture par Claude, type « piece »)
// et le navigateur (type de réponse, remise en forme). Aucune dépendance : fonctionne sous Deno et dans le navigateur.

export const PIECE_TYPES = ['carte_identite', 'passeport', 'titre_sejour', 'justificatif_domicile', 'kbis', 'autre'] as const;
export type PieceType = typeof PIECE_TYPES[number];

export interface PieceCompany {
  name: string | null;
  form: string | null;
  capital: number | null;
  seat: string | null;
  rcsCity: string | null;
  siren: string | null;
  /** Représentant légal, ex. « M. Jean MARTIN ». */
  representative: string | null;
  representativeRole: string | null;
}

export interface PieceData {
  type: PieceType;
  civility: 'M.' | 'Mme' | null;
  /** Tous les prénoms, séparés par des espaces. */
  firstName: string | null;
  /** Nom d'usage. */
  lastName: string | null;
  /** Nom de naissance s'il diffère du nom d'usage. */
  birthName: string | null;
  /** AAAA-MM-JJ. */
  birthDate: string | null;
  /** « Commune (département) », ou « ville (pays) » à l'étranger. */
  birthPlace: string | null;
  /** En toutes lettres, au féminin : « française ». */
  nationality: string | null;
  address: string | null;
  company: PieceCompany | null;
  /** Fin de validité d'une pièce d'identité (AAAA-MM-JJ). */
  expiryDate?: string | null;
  /** Date du document : facture ou avis (justificatif de domicile), date de l'extrait (Kbis). */
  documentDate?: string | null;
}

export const emptyPiece = (): PieceData => ({
  type: 'autre', civility: null, firstName: null, lastName: null, birthName: null, birthDate: null, birthPlace: null, nationality: null, address: null, company: null,
  expiryDate: null, documentDate: null,
});

const clean = (s: unknown, max: number) => { const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''; return t ? t.slice(0, max) : null; };

/** « JEAN-PIERRE, MARIE » → « Jean-Pierre Marie » ; « SAINT MAUR DES FOSSES » → « Saint Maur des Fosses ». */
export function titleCase(s: string): string {
  return s.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(^|[\s'’-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase())
    .replace(/([\s-])(De|Du|Des|Sur|En|Lès|Les)(?=[\s-])/gu, (_m, sep: string, w: string) => sep + w.toLowerCase());
}

/** Codes pays des pièces (ISO 3166 alpha-3) les plus courants → nationalité en toutes lettres. */
const NATIONALITIES: Record<string, string> = {
  FRA: 'française', BEL: 'belge', CHE: 'suisse', LUX: 'luxembourgeoise', DEU: 'allemande', D: 'allemande', ITA: 'italienne', ESP: 'espagnole', PRT: 'portugaise',
  GBR: 'britannique', IRL: 'irlandaise', NLD: 'néerlandaise', POL: 'polonaise', ROU: 'roumaine', USA: 'américaine', CAN: 'canadienne',
  MAR: 'marocaine', DZA: 'algérienne', TUN: 'tunisienne', SEN: 'sénégalaise', CIV: 'ivoirienne', CMR: 'camerounaise', MLI: 'malienne',
  TUR: 'turque', CHN: 'chinoise', VNM: 'vietnamienne', IND: 'indienne', BRA: 'brésilienne',
};

export function nationalityOf(v: unknown): string | null {
  const t = clean(v, 60);
  if (!t) return null;
  const code = NATIONALITIES[t.toUpperCase()];
  if (code) return code;
  const l = t.toLowerCase();
  return l === 'francaise' || l === 'français' || l === 'francais' || l === 'france' ? 'française' : l;
}

const day = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y <= 2100 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? v : null;
};

/** « PARIS 12E ARRONDISSEMENT (75) » → « Paris 12e Arrondissement (75) » ; garde les parenthèses (département ou pays). */
function placeOf(v: unknown): string | null {
  const t = clean(v, 120);
  if (!t) return null;
  const m = t.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const city = titleCase(m ? m[1]! : t).replace(/\b(\d+)(Er|E|Eme|Ème)\b/g, (_x, n: string, s: string) => n + s.toLowerCase());
  if (!m) return city;
  const inner = /^\d{2,3}$|^2[AB]$/i.test(m[2]!.trim()) ? m[2]!.trim().toUpperCase() : titleCase(m[2]!);
  return `${city} (${inner})`;
}

/** Valeurs renvoyées par la lecture assistée, vérifiées une à une (jamais reprises telles quelles). */
export function sanitizePiece(raw: unknown): PieceData {
  const r = emptyPiece();
  if (!raw || typeof raw !== 'object') return r;
  const o = raw as Record<string, unknown>;
  r.type = PIECE_TYPES.includes(o.type as PieceType) ? o.type as PieceType : 'autre';
  r.civility = o.sex === 'M' ? 'M.' : o.sex === 'F' ? 'Mme' : null;
  const first = clean(o.first_names, 120);
  const last = clean(o.last_name, 80);
  const birth = clean(o.birth_name, 80);
  r.firstName = first ? titleCase(first) : null;
  r.lastName = last ? titleCase(last) : null;
  r.birthName = birth && birth.toLowerCase() !== last?.toLowerCase() ? titleCase(birth) : null;
  r.birthDate = day(o.birth_date);
  r.birthPlace = placeOf(o.birth_place);
  r.nationality = nationalityOf(o.nationality);
  r.address = clean(o.address, 240);
  r.expiryDate = ['carte_identite', 'passeport', 'titre_sejour'].includes(r.type) ? day(o.expiry_date) : null;
  r.documentDate = ['justificatif_domicile', 'kbis'].includes(r.type) ? day(o.document_date) : null;
  if (r.type === 'kbis' && o.company && typeof o.company === 'object') {
    const c = o.company as Record<string, unknown>;
    const siren = typeof c.siren === 'string' ? c.siren.replace(/\D/g, '') : '';
    const capText = typeof c.capital === 'number' ? String(c.capital) : typeof c.capital === 'string' ? c.capital.replace(/[\s\u00a0\u202f€]/g, '').replace(/eur(os?)?$/i, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') : '';
    const capNum = /^\d+(\.\d+)?$/.test(capText) ? Number(capText) : NaN;
    const capital = Number.isFinite(capNum) && capNum < 1e10 ? Math.round(capNum * 100) / 100 : null;
    r.company = {
      name: clean(c.name, 120), form: clean(c.form, 60), capital, seat: clean(c.seat, 240),
      rcsCity: (() => { const x = clean(c.rcs_city, 80); return x ? titleCase(x.replace(/^(rcs|greffe)\s+(de\s+)?/i, '')) : null; })(),
      siren: siren.length === 9 ? siren : null,
      representative: clean(c.representative, 120), representativeRole: (() => { const x = clean(c.representative_role, 60); return x ? x.toLowerCase() : null; })(),
    };
  }
  // un Kbis ou un justificatif de domicile ne dit rien de la personne : on n'en garde que ce qui le concerne
  if (r.type === 'justificatif_domicile') { r.civility = null; r.birthDate = null; r.birthPlace = null; r.nationality = null; r.birthName = null; }
  if (r.type === 'kbis') return { ...emptyPiece(), type: 'kbis', company: r.company, documentDate: r.documentDate };
  return r;
}

/** Champs trouvés, pour le message affiché après la lecture. */
export function pieceFound(p: PieceData): string[] {
  const out: string[] = [];
  if (p.firstName || p.lastName) out.push('nom');
  if (p.birthDate) out.push('date de naissance');
  if (p.birthPlace) out.push('lieu de naissance');
  if (p.nationality) out.push('nationalité');
  if (p.address) out.push('adresse');
  const c = p.company;
  if (c?.name) out.push('dénomination');
  if (c?.siren) out.push('SIREN');
  if (c?.capital !== null && c?.capital !== undefined) out.push('capital');
  if (c?.seat) out.push('siège');
  if (c?.rcsCity) out.push('greffe');
  if (c?.representative) out.push('représentant');
  return out;
}

export const PIECE_AI_PROMPT = `Tu lis une pièce du dossier de création d'une SCI en France : pièce d'identité (carte nationale d'identité, passeport, titre de séjour), justificatif de domicile (facture d'énergie, d'eau, de téléphone, avis d'imposition, quittance) ou extrait Kbis.
Recopie ce qui est écrit, sans rien inventer ni deviner (null si l'information n'y figure pas ou est illisible). Réponds par un objet JSON :
type (carte_identite, passeport, titre_sejour, justificatif_domicile, kbis ou autre),
sex (M ou F, d'après la mention « Sexe »), first_names (tous les prénoms, dans l'ordre, séparés par des espaces), last_name (nom d'usage),
birth_name (nom de naissance s'il est distinct, sinon null), birth_date (AAAA-MM-JJ),
birth_place (commune de naissance, suivie du département entre parenthèses s'il est indiqué ; à l'étranger : « ville (pays) »),
nationality (code à trois lettres ou nationalité en toutes lettres, tel qu'écrit),
expiry_date (date de fin de validité d'une pièce d'identité, AAAA-MM-JJ, sinon null),
document_date (justificatif de domicile : date de la facture ou de l'avis ; Kbis : date de l'extrait, « à jour au » ; AAAA-MM-JJ, sinon null),
address (adresse postale complète de la personne en une ligne : numéro, voie, code postal, commune ; pour un justificatif de domicile : l'adresse du titulaire ou du lieu de consommation, jamais celle de l'émetteur),
company (pour un Kbis seulement, sinon null ; chaque valeur en texte, chaîne vide si absente) : name (dénomination), form (forme juridique abrégée : SARL, SAS, SCI…), capital (capital social en euros, chiffres seuls),
seat (adresse du siège), rcs_city (ville du greffe, sans « RCS »), siren (9 chiffres), representative (premier gérant ou président : « M. » ou « Mme », prénom, NOM), representative_role (gérant, président…).
Pour une carte d'identité, lis aussi le verso s'il est présent (adresse sur l'ancien modèle). Ignore la bande de lecture automatique (lignes de chevrons) sauf pour confirmer une valeur.`;

const nullable = (type: 'string' | 'number') => ({ anyOf: [{ type }, { type: 'null' }] });
/** Format de réponse imposé à la lecture assistée (sorties structurées de l'API Claude). */
export const PIECE_AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'sex', 'first_names', 'last_name', 'birth_name', 'birth_date', 'birth_place', 'nationality', 'address', 'expiry_date', 'document_date', 'company'],
  properties: {
    type: { type: 'string', enum: [...PIECE_TYPES] },
    sex: { anyOf: [{ type: 'string', enum: ['M', 'F'] }, { type: 'null' }] },
    first_names: nullable('string'), last_name: nullable('string'), birth_name: nullable('string'), birth_date: nullable('string'),
    birth_place: nullable('string'), nationality: nullable('string'), address: nullable('string'),
    expiry_date: nullable('string'), document_date: nullable('string'),
    company: {
      anyOf: [{
        type: 'object', additionalProperties: false,
        required: ['name', 'form', 'capital', 'seat', 'rcs_city', 'siren', 'representative', 'representative_role'],
        // chaînes simples (vides si absentes) : l'API limite le nombre de champs « ou null » d'un format imposé
        properties: {
          name: { type: 'string' }, form: { type: 'string' }, capital: { type: 'string' }, seat: { type: 'string' },
          rcs_city: { type: 'string' }, siren: { type: 'string' }, representative: { type: 'string' }, representative_role: { type: 'string' },
        },
      }, { type: 'null' }],
    },
  },
} as const;

type IdentityPatch = Partial<{ civility: 'M.' | 'Mme'; firstName: string; lastName: string; birthName: string; birthDate: string; birthPlace: string; nationality: string; address: string }>;
/** Champs d'identité à remplir d'après la pièce lue : seules les valeurs trouvées (les autres champs ne sont pas touchés). */
export function identityPatch(p: PieceData): IdentityPatch {
  const out: IdentityPatch = {};
  for (const k of ['civility', 'firstName', 'lastName', 'birthName', 'birthDate', 'birthPlace', 'nationality', 'address'] as const) {
    const v = p[k];
    if (v) (out as Record<string, string>)[k] = v;
  }
  return out;
}

/** Champs de la société associée à remplir d'après un Kbis (valeurs trouvées seulement). */
export function companyPatch(p: PieceData): Partial<{ name: string; form: string; capital: number; seat: string; rcsCity: string; siren: string; representative: string; representativeRole: string }> {
  const c = p.company;
  if (!c) return {};
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(c)) if (v !== null && v !== '') out[k] = v;
  return out;
}
