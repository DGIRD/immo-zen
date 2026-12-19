/**
 * Reprise de la liasse LMNP de l'année précédente (2031 et 2033, PDF déposé par un service en ligne ou un
 * expert-comptable) : lecture des montants utiles à la déclaration suivante, vérifiés par l'utilisateur avant
 * d'être enregistrés.
 *
 * - liasses decla.fr : récapitulatif du résultat par bien, suivi des amortissements excédentaires reportables par
 *   bien (stock de début et de fin d'année), détail des immobilisations bien par bien ;
 * - autres liasses (imprimés officiels seuls) : totaux du compte de résultat 2033-B (lignes 232, 254, 264, 294,
 *   310, 352/354), déficits restant à reporter (2033-D, ligne 870) et stock d'amortissements reportables quand une
 *   ligne de texte l'indique. La répartition par bien se saisit alors dans l'écran de vérification.
 *
 * Fonctions pures, testées dans tests/liasseImport.test.ts. Le PDF est lu sur l'appareil (pdf.js), seuls les
 * montants validés sont enregistrés.
 */
import type { AcquisitionBreakdown, Property, TaxInputs, TaxPropertyInputs } from '../data/types.ts';
import type { Token } from './loanSchedule.ts';
import { round2 } from './simulator.ts';

export type LiasseAssetKind = 'terrain' | 'bati' | 'frais' | 'meuble' | 'travaux' | 'autre';

export interface LiasseAsset {
  label: string;
  kind: LiasseAssetKind;
  /** Début de l'amortissement (AAAA-MM-JJ), lu dans le libellé « Construction (31/03/23) ». */
  start: string | null;
  gross: number;
  /** Dotation de l'exercice. */
  dotation: number | null;
  /** Amortissement annuel en année pleine. */
  annual: number | null;
  /** Amortissements cumulés en fin d'exercice. */
  cumulated: number | null;
}

export interface LiasseProperty {
  /** Libellé du bien dans la liasse (en général son adresse). */
  label: string;
  receipts: number | null;
  charges: number | null;
  interest: number | null;
  depreciation: number | null;
  result: number | null;
  /** Amortissements excédentaires reportables (art. 39 C) : stock au 1er janvier, utilisé, ajouté, au 31 décembre. */
  deferredStart: number | null;
  deferredUsed: number | null;
  deferredAdded: number | null;
  deferredEnd: number | null;
  assets: LiasseAsset[];
}

export interface LiasseTotals {
  receipts: number | null;
  /** Charges hors intérêts et hors amortissements. */
  charges: number | null;
  /** Intérêts, assurance et frais d'emprunt (charges financières). */
  interest: number | null;
  depreciation: number | null;
  /** Résultat comptable, avant imputation des amortissements reportés. */
  result: number | null;
  /** Résultat fiscal (positif : bénéfice 5NA, négatif : déficit 5NY). */
  fiscalResult: number | null;
  /** Stock d'amortissements reportables au 31 décembre. */
  deferredEnd: number | null;
  /** Déficits restant à reporter au 31 décembre. */
  deficitEnd: number | null;
}

export interface ImportedLiasse {
  year: number | null;
  source: 'decla.fr' | 'liasse';
  totals: LiasseTotals;
  properties: LiasseProperty[];
  warnings: string[];
}

// ---------------------------------------------------------------- lecture des montants

const SPACES = /[\s\u00a0\u202f]/g;

/** Montant d'une case : « 11 968 € », « -3 089 € », « 1 664.12 € », « 0€ », « 1 234,56 ». Null si ce n'en est pas un. */
export function parseAmount(s: string): number | null {
  const t = s.replace(SPACES, '').replace(/€$/, '').replace(/^\((.*)\)$/, '-$1');
  if (!/^[-+−]?\d+(?:[.,]\d{1,2})?$/.test(t)) return null;
  return round2(Number(t.replace('−', '-').replace(',', '.')));
}

const isAmount = (s: string) => parseAmount(s) !== null || /^-$/.test(s.trim());
const cells = (l: Token[]) => l.map((t) => t.text.trim()).filter(Boolean);
const lineText = (l: Token[]) => cells(l).join(' ');
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/** Colonne la plus proche (bord droit des morceaux, comme pdfItemsToLines). */
function nearest<K extends string>(x: number | undefined, cols: [K, number][]): K | null {
  if (x === undefined || !cols.length) return null;
  let best: [K, number] | null = null;
  for (const c of cols) if (!best || Math.abs(c[1] - x) < Math.abs(best[1] - x)) best = c;
  return best && Math.abs(best[1] - x) <= 45 ? best[0] : null;
}

/** Lignes du tableau : libellé (morceaux de texte) et montants rangés dans la colonne la plus proche. */
function splitRow<K extends string>(l: Token[], cols: [K, number][]): { label: string; values: Partial<Record<K, number | null>> } {
  const label: string[] = [];
  const values: Partial<Record<K, number | null>> = {};
  for (const t of l) {
    const s = t.text.trim();
    if (!s) continue;
    if (isAmount(s) && (label.length > 0 || cols.length > 0) && nearest(t.x, cols)) {
      const k = nearest(t.x, cols)!;
      values[k] = s === '-' ? null : parseAmount(s);
    } else label.push(s);
  }
  return { label: label.join(' '), values };
}

function findLine(lines: Token[][], re: RegExp, from = 0): number {
  for (let i = from; i < lines.length; i++) if (re.test(norm(lineText(lines[i]!)))) return i;
  return -1;
}

/** Colonnes d'un en-tête : position du morceau qui contient chaque motif. */
function headerCols<K extends string>(header: Token[][], patterns: [K, RegExp][]): [K, number][] {
  const out: [K, number][] = [];
  for (const [k, re] of patterns) {
    for (const l of header) {
      const t = l.find((x) => re.test(norm(x.text)));
      if (t?.x !== undefined) { out.push([k, t.x]); break; }
    }
  }
  return out;
}

/** Année de l'exercice : « 01/01/2025 au 31/12/2025 », « Année fiscale 2025 », « clos le 31/12/2025 ». */
export function liasseYear(lines: Token[][]): number | null {
  const text = lines.slice(0, 400).map(lineText).join('\n');
  const m = /au\s+\d{2}\/\d{2}\/(\d{4})/.exec(text) ?? /ann[ée]e\s+fiscale\s+(\d{4})/i.exec(text) ?? /clos\s+le\s+\d{2}\/\d{2}\/(\d{4})/i.exec(text)
    ?? /r[ée]sultat\s+fiscal\s+(\d{4})/i.exec(text);
  return m ? Number(m[1]) : null;
}

const assetKind = (label: string): LiasseAssetKind => {
  const s = norm(label);
  if (/terrain/.test(s)) return 'terrain';
  if (/construction|b[aâ]ti|immeuble|appartement|logement/.test(s)) return 'bati';
  if (/notaire|agence|frais d'acq|frais d'acquisition|droits de mutation|enregistrement/.test(s)) return 'frais';
  if (/travaux|renovation|amenagement|agencement|installation/.test(s)) return 'travaux';
  if (/meuble|mobilier|cuisine|electromenager|literie|equipement/.test(s)) return 'meuble';
  return 'autre';
};

const DATE_IN_LABEL = /\((\d{2})\/(\d{2})\/(\d{2}|\d{4})\)/;
function labelDate(label: string): string | null {
  const m = DATE_IN_LABEL.exec(label);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  return `${y}-${m[2]}-${m[1]}`;
}

// ---------------------------------------------------------------- liasses decla.fr (annexes par bien)

type RecapKey = 'receipts' | 'charges' | 'interest' | 'depreciation' | 'result';
type StockKey = 'deferredStart' | 'deferredUsed' | 'deferredAdded' | 'deferredEnd';
type AssetKey = 'gross' | 'dotation' | 'annual' | 'startLeft' | 'endLeft' | 'cumulated';

const emptyProperty = (label: string): LiasseProperty => ({
  label, receipts: null, charges: null, interest: null, depreciation: null, result: null,
  deferredStart: null, deferredUsed: null, deferredAdded: null, deferredEnd: null, assets: [],
});
const abs = (v: number | null | undefined) => (v == null ? null : Math.abs(v));

/** Tableau « Adresse du bien | … » jusqu'à sa ligne de total : lignes par bien et ligne de total. */
function readTable<K extends string>(lines: Token[][], titleRe: RegExp, patterns: [K, RegExp][], totalRe: RegExp) {
  const start = findLine(lines, titleRe);
  if (start < 0) return null;
  const head = findLine(lines, /adresse du bien|^bien\b/, start);
  if (head < 0 || head > start + 3) return null;
  const cols = headerCols([lines[head]!], patterns);
  const rows: { label: string; values: Partial<Record<K, number | null>> }[] = [];
  let total: Partial<Record<K, number | null>> | null = null;
  for (let i = head + 1; i < lines.length && i < head + 60; i++) {
    const r = splitRow(lines[i]!, cols);
    if (totalRe.test(norm(r.label))) { total = r.values; break; }
    if (!Object.keys(r.values).length) break;
    rows.push(r);
  }
  return { rows, total };
}

function propertyFor(list: LiasseProperty[], label: string): LiasseProperty {
  const key = norm(label);
  let p = list.find((x) => norm(x.label) === key);
  if (!p) { p = emptyProperty(label); list.push(p); }
  return p;
}

/** Bien d'un bloc d'immobilisations (« 8 pas Ruelle ») : bien du récapitulatif dont l'adresse commence pareil. */
function propertyForHeading(list: LiasseProperty[], heading: string): LiasseProperty {
  const h = norm(heading);
  return list.find((x) => norm(x.label).startsWith(h)) ?? list.find((x) => h.startsWith(norm(x.label))) ?? propertyFor(list, heading);
}

function readAssets(lines: Token[][], list: LiasseProperty[], warnings: string[]) {
  const start = findLine(lines, /^details? des immobilisations/);
  if (start < 0) return;
  const patterns: [AssetKey, RegExp][] = [
    ['gross', /valeur brute/], ['dotation', /^dotation/], ['annual', /amort\.? annuel/], ['startLeft', /restants en debut/], ['endLeft', /restants en fin/], ['cumulated', /cumules en fin/],
  ];
  let current: LiasseProperty | null = null;
  let cols: [AssetKey, number][] = [];
  let pending: string[] = [];
  let last: LiasseAsset | null = null;
  const isHeaderLine = (l: Token[]) => /amortissement|valeur brute|dotation de|l'exercice|d'exercice|restants en|cumules en/.test(norm(lineText(l)));
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!;
    const text = norm(lineText(l));
    // fin des annexes : début des imprimés officiels
    if (/^n° ?20(31|33)|cerfa|impot sur le revenu|formulaire obligatoire|art 53 a/.test(text)) break;
    if (isHeaderLine(l)) {
      const hc = headerCols([l], patterns);
      for (const c of hc) cols = [...cols.filter(([k]) => k !== c[0]), c];
      continue;
    }
    const allText = cells(l).every((c) => !isAmount(c));
    if (allText) {
      // titre d'un bien : suivi de l'en-tête du tableau
      const next = lines[i + 1];
      if (next && isHeaderLine(next)) {
        current = propertyForHeading(list, lineText(l));
        cols = []; pending = []; last = null;
        continue;
      }
      // suite du libellé d'une immobilisation (« (10/05/23) ») ou début d'un libellé sur deux lignes
      const s = lineText(l);
      if (last && DATE_IN_LABEL.test(s) && !pending.length) {
        last.label = `${last.label} ${s}`.trim();
        last.start = last.start ?? labelDate(s);
        last.kind = last.kind === 'autre' ? assetKind(last.label) : last.kind;
      } else pending.push(s);
      continue;
    }
    if (!current) continue;
    const r = splitRow(l, cols);
    const label = [...pending, r.label].join(' ').trim();
    pending = [];
    if (/^total\b/.test(norm(label))) { last = null; continue; }
    if (r.values.gross == null) { warnings.push(`Immobilisation « ${label} » : valeur brute illisible.`); continue; }
    last = { label, kind: assetKind(label), start: labelDate(label), gross: r.values.gross, dotation: r.values.dotation ?? null, annual: r.values.annual ?? null, cumulated: r.values.cumulated ?? null };
    current.assets.push(last);
  }
}

function readDecla(lines: Token[][], totals: LiasseTotals, warnings: string[]): LiasseProperty[] {
  const list: LiasseProperty[] = [];
  const recap = readTable<RecapKey>(lines, /^recapitulatif du resultat comptable/,
    [['receipts', /^recettes/], ['charges', /^charges/], ['interest', /^interets/], ['depreciation', /^amortissement/], ['result', /^resultat/]], /^total/);
  if (recap) {
    for (const r of recap.rows) {
      const p = propertyFor(list, r.label);
      p.receipts = r.values.receipts ?? null; p.charges = abs(r.values.charges); p.interest = abs(r.values.interest);
      p.depreciation = abs(r.values.depreciation); p.result = r.values.result ?? null;
    }
    if (recap.total) {
      totals.receipts = recap.total.receipts ?? totals.receipts; totals.charges = abs(recap.total.charges) ?? totals.charges;
      totals.interest = abs(recap.total.interest) ?? totals.interest; totals.depreciation = abs(recap.total.depreciation) ?? totals.depreciation;
      totals.result = recap.total.result ?? totals.result;
    }
  }
  const stock = readTable<StockKey>(lines, /^suivi des amortissements excedentaires/,
    [['deferredStart', /^stock en debut|^stock au 1/], ['deferredUsed', /^stock utilise/], ['deferredAdded', /^report stocke/], ['deferredEnd', /^stock de fin|^stock au 31/]], /^total/);
  if (stock) {
    for (const r of stock.rows) {
      const p = propertyFor(list, r.label);
      p.deferredStart = r.values.deferredStart ?? 0; p.deferredUsed = r.values.deferredUsed ?? 0;
      p.deferredAdded = r.values.deferredAdded ?? 0; p.deferredEnd = r.values.deferredEnd ?? null;
    }
    if (stock.total?.deferredEnd != null) totals.deferredEnd = stock.total.deferredEnd;
  }
  readAssets(lines, list, warnings);
  return list;
}

// ---------------------------------------------------------------- montants par ligne des imprimés (2033-B, 2033-D)

/**
 * Montant inscrit après le numéro de ligne `code` : morceaux de chiffres collés (« 35 » « 003 » → 35 003),
 * à partir de la ligne `from`. Null si la case est vide.
 */
function codeAmount(lines: Token[][], code: string, from: number, to = lines.length): number | null {
  for (let i = Math.max(0, from); i < Math.min(to, lines.length); i++) {
    const l = lines[i]!;
    const k = l.findIndex((t) => t.text.trim() === code);
    if (k < 0) continue;
    let acc = '';
    let prevX: number | undefined;
    for (let j = k + 1; j < l.length; j++) {
      const s = l[j]!.text.trim().replace(/€$/, '');
      if (!acc) {
        if (!/^[-+−]?\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?$/.test(s)) break;
        acc = s; prevX = l[j]!.x; continue;
      }
      const near = prevX !== undefined && l[j]!.x !== undefined && l[j]!.x! - prevX <= 25;
      if (near && /^\d{3}(?:[.,]\d{1,2})?$/.test(s) && !/^[-+−]?0$/.test(acc)) { acc += s; prevX = l[j]!.x; } else break;
    }
    if (acc) return parseAmount(acc);
    return null;
  }
  return null;
}

/** Montant écrit sur une ligne de texte (« Amortissements restants à reporter (1) - (2) + (3) : 28 939€ »). */
function textAmount(lines: Token[][], re: RegExp): number | null {
  let found: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = norm(lineText(lines[i]!));
    if (!re.test(text)) continue;
    // morceaux de chiffres en fin de ligne (« 28 » « 939€ »)
    const parts: string[] = [];
    for (const c of [...cells(lines[i]!)].reverse()) {
      if (/^[-+−]?\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?\s*€?$/.test(c)) parts.unshift(c); else break;
    }
    let v = parts.length ? parseAmount(parts.join('')) : null;
    // montant seul sur la ligne voisine (libellé et montant à des hauteurs légèrement différentes)
    if (v === null) {
      for (const j of [i - 1, i + 1]) {
        const cs = lines[j] ? cells(lines[j]!) : [];
        if (cs.length === 1 && parseAmount(cs[0]!) !== null) { v = parseAmount(cs[0]!); break; }
      }
    }
    if (v !== null) found = v;
  }
  return found;
}

function readForms(lines: Token[][], totals: LiasseTotals) {
  const b = findLine(lines, /2033-b/);
  if (b >= 0) {
    const end = findLine(lines, /2033-c/, b + 1);
    const to = end > 0 ? end : lines.length;
    const get = (c: string) => codeAmount(lines, c, b, to);
    const receipts = get('232') ?? get('218');
    const dep = get('254');
    const opCharges = get('264');
    totals.receipts ??= receipts;
    totals.depreciation ??= dep;
    if (totals.charges == null && opCharges != null) totals.charges = round2(opCharges - (dep ?? 0));
    totals.interest ??= get('294');
    totals.result ??= get('310');
    if (totals.fiscalResult == null) {
      const profit = get('352'), loss = get('354');
      if (profit || loss) totals.fiscalResult = round2((profit ?? 0) - Math.abs(loss ?? 0));
      else if (profit === 0 || loss === 0) totals.fiscalResult = 0;
    }
  }
  const d = findLine(lines, /2033-d/);
  if (d >= 0 && totals.deficitEnd == null) totals.deficitEnd = codeAmount(lines, '870', d);
}

// ---------------------------------------------------------------- lecture complète

/** Lit une liasse LMNP (lignes de texte d'un PDF, voir readPdfLines). */
export function parseLiasse(lines: Token[][]): ImportedLiasse {
  const warnings: string[] = [];
  const all = lines.map(lineText).join('\n');
  const totals: LiasseTotals = { receipts: null, charges: null, interest: null, depreciation: null, result: null, fiscalResult: null, deferredEnd: null, deficitEnd: null };
  const decla = /decla\.fr/i.test(all);
  const properties = readDecla(lines, totals, warnings);
  readForms(lines, totals);
  // résultat fiscal et stocks indiqués en toutes lettres (récapitulatif, annexe des amortissements non déduits)
  totals.fiscalResult ??= textAmount(lines, /^resultat fiscal( \d{4})?\s*:/);
  totals.deferredEnd ??= textAmount(lines, /amortissements restants a reporter|^amortissements reportables|stock d'amortissements reportables/);
  totals.deficitEnd ??= textAmount(lines, /^deficit fiscal reportable/);
  // une seule ligne de bien sans stock détaillé : le total est le sien
  if (properties.length === 1 && properties[0]!.deferredEnd == null && totals.deferredEnd != null) properties[0]!.deferredEnd = totals.deferredEnd;
  const year = liasseYear(lines);
  if (!year) warnings.push('Année de l’exercice introuvable : choisissez-la ci-dessous.');
  const sumEnd = round2(properties.reduce((s, p) => s + (p.deferredEnd ?? 0), 0));
  if (properties.length > 1 && totals.deferredEnd != null && Math.abs(sumEnd - totals.deferredEnd) > 1) {
    warnings.push(`Le stock par bien (${sumEnd} €) diffère du total de la liasse (${totals.deferredEnd} €) : vérifiez la répartition.`);
  }
  if (!properties.length && totals.deferredEnd != null) warnings.push('Liasse sans détail par bien : répartissez le stock d’amortissements reportables entre vos biens.');
  return { year, source: decla ? 'decla.fr' : 'liasse', totals, properties, warnings };
}

/** Rien d'utile n'a été lu (PDF scanné, autre document). */
export const liasseEmpty = (l: ImportedLiasse) => !l.properties.length && Object.values(l.totals).every((v) => v == null);

// ---------------------------------------------------------------- rapprochement avec les biens

const ABBR: [RegExp, string][] = [[/\bpas\b/g, 'passage'], [/\bav\b/g, 'avenue'], [/\bbd\b/g, 'boulevard'], [/\bbld\b/g, 'boulevard'], [/\bimp\b/g, 'impasse'],
  [/\bpl\b/g, 'place'], [/\bche?m\b/g, 'chemin'], [/\brte\b/g, 'route'], [/\bst\b/g, 'saint'], [/\bste\b/g, 'sainte'], [/\bfg\b/g, 'faubourg']];
const words = (s: string) => {
  let t = norm(s).replace(/[^a-z0-9 ]/g, ' ');
  for (const [re, w] of ABBR) t = t.replace(re, w);
  return t.split(' ').filter((w) => w.length > 1 || /\d/.test(w));
};

const GENERIC = new Set(['rue', 'avenue', 'passage', 'boulevard', 'impasse', 'place', 'chemin', 'route', 'allee', 'quai', 'cours', 'square', 'villa', 'cite', 'residence',
  'de', 'la', 'le', 'les', 'des', 'du', 'et', 'bis', 'ter', 'france', 'cedex']);

/**
 * Ressemblance entre le libellé d'un bien de la liasse et un bien de l'application (0 : aucune). Il faut au moins
 * deux indices concordants parmi le code postal, le numéro et un mot propre de la voie (« Lilas », « Crimée »).
 */
export function matchScore(label: string, p: Pick<Property, 'title' | 'address' | 'zip' | 'city'>): number {
  const all = words(label);
  const a = new Set(all);
  // voie du bien de la liasse : ce qui précède le code postal (« 12 pas des Lilas » dans « 12 pas des Lilas 75018 Paris 18 »)
  const zipAt = all.findIndex((w) => /^\d{5}$/.test(w));
  const aStreet = new Set(zipAt > 0 ? all.slice(0, zipAt) : all);
  const street = words(p.address ?? '');
  const city = new Set(words(p.city ?? ''));
  const zip = !!p.zip && a.has(p.zip.trim());
  const num = street.some((w) => /^\d+$/.test(w) && aStreet.has(w));
  const names = street.filter((w) => !/^\d+$/.test(w) && !GENERIC.has(w) && !city.has(w) && aStreet.has(w)).length;
  if ([zip, num, names > 0].filter(Boolean).length < 2) return 0;
  return (zip ? 3 : 0) + (num ? 2 : 0) + names;
}

/** Bien de l'application proposé pour chaque bien de la liasse (au plus un bien de la liasse par bien). */
export function suggestMapping(list: LiasseProperty[], properties: Property[]): (string | null)[] {
  const pairs: { i: number; id: string; s: number }[] = [];
  list.forEach((lp, i) => properties.forEach((p) => { const s = matchScore(lp.label, p); if (s >= 2) pairs.push({ i, id: p.id, s }); }));
  pairs.sort((a, b) => b.s - a.s);
  const out: (string | null)[] = list.map(() => null);
  const used = new Set<string>();
  for (const { i, id } of pairs) if (out[i] === null && !used.has(id)) { out[i] = id; used.add(id); }
  // un seul bien de chaque côté : rapprochement évident
  if (list.length === 1 && properties.length === 1 && out[0] === null) out[0] = properties[0]!.id;
  return out;
}

// ---------------------------------------------------------------- décomposition du coût d'acquisition

/**
 * Décomposition du coût d'acquisition (Mes biens) déduite des immobilisations de la liasse : terrain et construction
 * (prix), frais de notaire et d'agence, durée de la construction (valeur brute ÷ amortissement annuel), début de
 * l'amortissement. Null si la liasse ne détaille pas le terrain et la construction.
 */
export function breakdownFromAssets(assets: LiasseAsset[]): AcquisitionBreakdown | null {
  const of = (k: LiasseAssetKind) => assets.filter((a) => a.kind === k);
  const land = round2(of('terrain').reduce((s, a) => s + a.gross, 0));
  const built = of('bati');
  const building = round2(built.reduce((s, a) => s + a.gross, 0));
  if (!land || !building) return null;
  const fee = (re: RegExp) => round2(of('frais').filter((a) => re.test(norm(a.label))).reduce((s, a) => s + a.gross, 0));
  const notary = fee(/notaire|droits|enregistrement|frais d'acq/);
  const agency = fee(/agence/);
  const annual = built[0]!.annual ?? null;
  const years = annual ? Math.round(built[0]!.gross / annual) : null;
  const out: AcquisitionBreakdown = { price: round2(land + building), land_pct: round2(land / (land + building) * 100) };
  if (notary) out.notary = notary;
  if (agency) out.agency = agency;
  if (years && years > 0 && years <= 100) out.building_years = years;
  if (built[0]!.start) out.start = built[0]!.start;
  return out;
}

// ---------------------------------------------------------------- enregistrement

export interface LiasseApplyChoice {
  /** Année de l'exercice de la liasse (N) : le stock de fin devient le stock d'ouverture de N + 1. */
  year: number;
  /** Bien de l'application pour chaque bien de la liasse (null : ignoré). */
  mapping: (string | null)[];
  /** Stock de fin d'année retenu par bien de la liasse (modifiable à la vérification). */
  stockEnd: (number | null)[];
  /** Saisie libre du stock par bien quand la liasse ne le détaille pas : id du bien → stock au 31/12/N. */
  manualStock?: Record<string, number | null>;
  /** Reprendre aussi le stock d'ouverture de N (comparaison de N avec la liasse). */
  openingN: boolean;
  /** Enregistrer les totaux déclarés de N (contrôle « Comparer avec la déclaration déposée »). */
  filed: boolean;
  totals: LiasseTotals;
}

const FOYER = 'foyer';

function setIn(out: TaxInputs, scope: string, key: string, patch: Partial<TaxPropertyInputs>) {
  const cur: Record<string, unknown> = { ...(out[scope]?.[key] ?? {}) };
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete cur[k]; else cur[k] = v; }
  out[scope] = { ...(out[scope] ?? {}), [key]: cur as TaxPropertyInputs };
}

/**
 * Saisies fiscales après reprise de la liasse : stock d'ouverture de N + 1 par bien (fait foi sur le calcul),
 * stock d'ouverture de N si demandé, montants déclarés de N pour comparaison. Les autres saisies sont conservées.
 */
export function applyLiasse(current: TaxInputs, liasse: ImportedLiasse, c: LiasseApplyChoice): TaxInputs {
  const out = structuredClone(current);
  const next = String(c.year + 1), cur = String(c.year);
  liasse.properties.forEach((lp, i) => {
    const pid = c.mapping[i];
    if (!pid) return;
    const end = c.stockEnd[i] ?? lp.deferredEnd;
    if (end != null) setIn(out, next, pid, { deferred_opening: round2(end) });
    if (c.openingN && lp.deferredStart != null) setIn(out, cur, pid, { deferred_opening: round2(lp.deferredStart) });
  });
  for (const [pid, v] of Object.entries(c.manualStock ?? {})) if (v != null) setIn(out, next, pid, { deferred_opening: round2(v) });
  if (c.filed) {
    const t = c.totals;
    setIn(out, cur, FOYER, {
      filed_receipts: t.receipts, filed_charges: t.charges, filed_interest: t.interest, filed_depreciation: t.depreciation,
      filed_result: t.result, filed_deferred_end: t.deferredEnd, filed_deficit_end: t.deficitEnd,
    });
  }
  setIn(out, next, FOYER, { liasse_imported_from: c.year });
  return out;
}
