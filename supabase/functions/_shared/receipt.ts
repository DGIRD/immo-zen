// Immo-Zen – lecture d'un justificatif de dépense (ticket de caisse, facture, avis d'échéance) pour créer une ligne de dépense.
// Partagé entre le navigateur (texte d'un PDF lu sur place, mode démonstration) et la fonction serveur « justificatif »
// (lecture assistée d'une photo ou d'un PDF par Claude). Aucune dépendance : fonctionne sous Deno et dans le navigateur.

/** Catégories de dépenses (mêmes codes que la table expenses ; « loyer » exclu : un justificatif est une dépense). */
export const RECEIPT_CATEGORIES = ['credit', 'assurance_credit', 'copropriete', 'assurance', 'taxe_fonciere', 'entretien_amortissable', 'entretien',
  'frais_bancaires', 'mobilier', 'frais_credit', 'gestion', 'interets', 'travaux', 'autre'] as const;
export type ReceiptCategory = typeof RECEIPT_CATEGORIES[number];

export interface ReceiptData {
  /** Date du document (AAAA-MM-JJ). */
  date: string | null;
  /** Montant total TTC payé ou à payer, en euros. */
  amount: number | null;
  /** Dont TVA, en euros. */
  vat: number | null;
  supplier: string | null;
  /** Objet de la dépense, en quelques mots. */
  label: string | null;
  category: ReceiptCategory | null;
  /** Adresse du bien concerné, si le document l'indique (adresse de livraison, d'intervention, du lot…). */
  address: string | null;
  /** true : déjà réglé (ticket, facture acquittée) ; false : à payer (avis, facture avec échéance). */
  paid: boolean | null;
  /** Date limite de paiement (AAAA-MM-JJ), pour une dépense à payer. */
  due_date: string | null;
}

export const emptyReceipt = (): ReceiptData => ({ date: null, amount: null, vat: null, supplier: null, label: null, category: null, address: null, paid: null, due_date: null });

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const clean = (s: unknown, max: number) => { const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''; return t ? t.slice(0, max) : null; };

/** « 1 234,56 », « 1.234,56 », « 1234.56 », « 12,5 € » → nombre (null si illisible). */
export function receiptAmount(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let t = s.replace(/[\s\u00a0\u202f€]/g, '').replace(/eur(os?)?$/i, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
  else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(t)) t = t.replace(/,/g, '');
  t = t.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const MONTHS: Record<string, number> = { janvier: 1, janv: 1, fevrier: 2, fevr: 2, fev: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6, juillet: 7, juil: 7,
  aout: 8, septembre: 9, sept: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, dec: 12 };
const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
};

/** Dates d'un texte, dans l'ordre : 12/03/2026, 12-03-26, 12.03.2026, 2026-03-12, 12 mars 2026. */
export function receiptDates(text: string): { date: string; index: number }[] {
  const out: { date: string; index: number }[] = [];
  const t = norm(text);
  for (const m of t.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) { const d = iso(Number(m[3]), Number(m[2]), Number(m[1])); if (d) out.push({ date: d, index: m.index! }); }
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) { const d = iso(Number(m[1]), Number(m[2]), Number(m[3])); if (d) out.push({ date: d, index: m.index! }); }
  for (const m of t.matchAll(/\b(\d{1,2})(?:er)?\s+([a-z]{3,9})\.?\s+(\d{4})\b/g)) {
    const mo = MONTHS[m[2]!];
    const d = mo ? iso(Number(m[3]), mo, Number(m[1])) : null;
    if (d) out.push({ date: d, index: m.index! });
  }
  return out.sort((a, b) => a.index - b.index);
}

const AMOUNT = String.raw`(\d{1,3}(?:[ \u00a0\u202f.]\d{3})*,\d{2}|\d+[.,]\d{2}|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)`;
/** Libellés du montant à retenir, du plus sûr au moins sûr. */
const TOTAL_LABELS: RegExp[] = [
  /net\s+a\s+payer|montant\s+a\s+payer|reste\s+a\s+payer|total\s+a\s+payer|somme\s+a\s+payer|montant\s+du\b/,
  /total\s+t\.?t\.?c\.?|montant\s+t\.?t\.?c\.?|total\s+facture|montant\s+total|total\s+general/,
  /\btotal\b(?!\s+h\.?t)|\bmontant\b(?!\s+h\.?t)|\ba\s+payer\b|\bcb\b|carte\s+bancaire|\bespeces\b/,
];

/** Fournisseurs et mots-clés courants → catégorie de dépense proposée. */
const CATEGORY_HINTS: [RegExp, ReceiptCategory][] = [
  [/taxe\s+fonciere|impots\.gouv|direction\s+generale\s+des\s+finances|avis\s+d.imposition/, 'taxe_fonciere'],
  [/syndic|copropriete|appel\s+de\s+fonds|appel\s+de\s+charges|foncia|nexity|citya|oralia|loiselet|sergic|casteele/, 'copropriete'],
  [/assurance\s+(de\s+)?pret|assurance\s+emprunteur|cardif|april\s+sante|metlife/, 'assurance_credit'],
  [/assurance|maif|macif|matmut|axa|allianz|groupama|generali|gmf|pacifica|\bmaaf\b|proprietaire\s+non\s+occupant|\bpno\b/, 'assurance'],
  [/gestion\s+locative|honoraires\s+de\s+gestion|frais\s+de\s+gestion|agence\s+immobiliere|administrateur\s+de\s+biens/, 'gestion'],
  [/frais\s+bancaires|commission|cotisation\s+carte|tenue\s+de\s+compte/, 'frais_bancaires'],
  [/frais\s+de\s+dossier|frais\s+de\s+garantie|credit\s+logement|caution\s+pret/, 'frais_credit'],
  [/ikea|conforama|\bbut\b|maisons?\s+du\s+monde|darty|\bboulanger\b|electro\s*depot|refrigerateur|lave[- ]linge|canape|matelas|literie|meuble/, 'mobilier'],
  [/renovation|devis\s+n|maconnerie|charpente|toiture|ravalement|isolation|menuiserie|travaux/, 'travaux'],
  [/leroy\s+merlin|castorama|brico|point\s+p|mr\.?\s*bricolage|weldom|plombier|plomberie|electricien|serrurier|peinture|entretien|depannage|ramonage|chaudiere/, 'entretien'],
];

export function guessReceiptCategory(text: string): ReceiptCategory | null {
  const t = norm(text);
  for (const [re, c] of CATEGORY_HINTS) if (re.test(t)) return c;
  return null;
}

const SKIP_SUPPLIER = /^(facture|ticket|recu|reçu|avis|devis|date|page|n[°o]|client|tel|t[eé]l[eé]phone|siret|tva|total|merci|bienvenue|adresse|www\.|http|caisse|\d)/i;

/**
 * Lecture sans IA du texte d'un justificatif (PDF avec texte, ticket recopié) : montant, date, fournisseur, catégorie.
 * Sert de repli ; la lecture assistée (photo, PDF scanné) passe par la fonction serveur « justificatif ».
 */
export function parseReceiptText(text: string): ReceiptData {
  const r = emptyReceipt();
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // montant : premier libellé sûr trouvé ; sur la ligne (ou la suivante), le dernier montant
  const amountOn = (i: number) => {
    for (const j of [i, i + 1]) {
      const l = lines[j];
      if (!l) continue;
      const found = [...l.matchAll(new RegExp(AMOUNT, 'g'))].map((m) => receiptAmount(m[1]!)).filter((n): n is number => n !== null && n > 0);
      if (found.length) return found.at(-1)!;
    }
    return null;
  };
  for (const re of TOTAL_LABELS) {
    const cands: number[] = [];
    lines.forEach((l, i) => { if (re.test(norm(l)) && !/\b(h\.?t\.?|hors\s+taxes?)\b/.test(norm(l))) { const a = amountOn(i); if (a !== null) cands.push(a); } });
    if (cands.length) { r.amount = Math.max(...cands); break; }
  }
  if (r.amount === null) {
    const all = [...text.matchAll(new RegExp(AMOUNT + String.raw`\s*(?:€|eur)`, 'gi'))].map((m) => receiptAmount(m[1]!)).filter((n): n is number => n !== null && n > 0);
    if (all.length) r.amount = Math.max(...all);
  }
  const vatLine = lines.find((l) => /\btva\b/i.test(l) && !/n[°o]\s*(de\s+)?tva|intracom|tva\s+(non\s+applicable|intra)/i.test(norm(l)));
  if (vatLine) {
    const n = [...vatLine.matchAll(new RegExp(AMOUNT, 'g'))].map((m) => receiptAmount(m[1]!)).filter((x): x is number => x !== null && x > 0);
    const v = n.at(-1) ?? null;
    if (v !== null && (r.amount === null || v < r.amount)) r.vat = v;
  }
  // date : celle qui suit « date », « facture du », « le » ; sinon la première du document
  const dates = receiptDates(text);
  const t = norm(text);
  const labelled = dates.find((d) => /(date|facture\s+du|emise?\s+le|du|le)\s*(de\s+(la\s+)?facture)?\s*:?\s*$/.test(t.slice(Math.max(0, d.index - 30), d.index)));
  r.date = (labelled ?? dates[0])?.date ?? null;
  const due = dates.find((d) => /(echeance|avant\s+le|a\s+regler\s+(avant\s+)?le|date\s+limite|exigible\s+le|payable\s+le)\s*:?\s*$/.test(t.slice(Math.max(0, d.index - 30), d.index)));
  if (due && due.date !== r.date) r.due_date = due.date;
  if (/acquitt|paye(e)?\s+le|regle(e)?\s+le|\bcb\b|carte\s+bancaire|ticket|merci\s+de\s+votre\s+visite|rendu\s+monnaie/.test(t)) r.paid = true;
  else if (r.due_date || /a\s+payer\s+avant|date\s+limite\s+de\s+paiement|appel\s+de\s+fonds|avis\s+d.(imposition|echeance)/.test(t)) r.paid = false;
  // fournisseur : première ligne qui ressemble à un nom (lettres, pas un intitulé de document)
  r.supplier = clean(lines.slice(0, 8).find((l) => /[a-z]{3}/i.test(l) && l.length <= 60 && !SKIP_SUPPLIER.test(l.trim()) && !/@|\d{5}/.test(l)), 120);
  r.category = guessReceiptCategory(text);
  return r;
}

/** Nombre d'informations utiles trouvées (montant et date comptent double). */
export function receiptScore(r: ReceiptData): number {
  return (r.amount !== null ? 2 : 0) + (r.date ? 2 : 0) + (r.supplier ? 1 : 0) + (r.category ? 1 : 0);
}

/** Valeurs renvoyées par la lecture assistée, vérifiées une à une (jamais reprises telles quelles). */
export function sanitizeReceipt(raw: unknown): ReceiptData {
  const r = emptyReceipt();
  if (!raw || typeof raw !== 'object') return r;
  const o = raw as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? iso(Number(v.slice(0, 4)), Number(v.slice(5, 7)), Number(v.slice(8, 10))) : null);
  const money = (v: unknown, max: number) => { const n = receiptAmount(typeof v === 'number' || typeof v === 'string' ? v : null); return n !== null && n > 0 && n <= max ? n : null; };
  r.date = day(o.date);
  r.due_date = day(o.due_date);
  r.amount = money(o.amount, 10_000_000);
  r.vat = money(o.vat, 10_000_000);
  if (r.vat !== null && r.amount !== null && r.vat >= r.amount) r.vat = null;
  r.supplier = clean(o.supplier, 120);
  r.label = clean(o.label, 200);
  r.address = clean(o.address, 200);
  r.category = RECEIPT_CATEGORIES.includes(o.category as ReceiptCategory) ? o.category as ReceiptCategory : null;
  r.paid = typeof o.paid === 'boolean' ? o.paid : null;
  return r;
}

/** Complète une lecture par une autre : les valeurs déjà trouvées sont gardées. */
export function mergeReceipt(base: ReceiptData, extra: ReceiptData): ReceiptData {
  const out = { ...base };
  for (const k of Object.keys(out) as (keyof ReceiptData)[]) if (out[k] === null && extra[k] !== null) (out as Record<string, unknown>)[k] = extra[k];
  return out;
}

export const RECEIPT_AI_PROMPT = `Tu lis un justificatif de dépense d'un propriétaire bailleur français (ticket de caisse, facture, avis d'échéance, appel de fonds de copropriété, avis de taxe foncière…).
Réponds par un objet JSON avec ces clés (null si le document ne le dit pas, n'invente rien) :
date (date du document, AAAA-MM-JJ), amount (montant total TTC payé ou à payer, en euros, nombre), vat (dont TVA, en euros),
supplier (nom du commerçant ou de l'émetteur), label (objet de la dépense en quelques mots, en français),
category (une seule valeur parmi : copropriete = charges et appels de fonds de copropriété ; assurance = assurance habitation ou PNO ; assurance_credit = assurance emprunteur ;
taxe_fonciere ; entretien = petites réparations, produits et fournitures d'entretien, dépannage ; entretien_amortissable = remplacement d'équipement durable (chaudière, chauffe-eau…) ;
travaux = rénovation, amélioration ; mobilier = meubles et électroménager ; gestion = honoraires d'agence ou de gestion locative ; frais_bancaires ; frais_credit = frais de dossier ou de garantie de prêt ;
credit = échéance de prêt ; interets = intérêts d'emprunt ; autre),
address (adresse du logement concerné si elle figure : adresse d'intervention, de livraison ou du lot ; jamais celle de l'émetteur),
paid (true si le document montre que c'est réglé : ticket de caisse, facture acquittée, paiement par carte ; false si c'est à payer),
due_date (date limite de paiement AAAA-MM-JJ si indiquée).
Si l'image n'est pas un justificatif de dépense, mets amount à null.`;

const nullable = (type: 'string' | 'number' | 'boolean') => ({ anyOf: [{ type }, { type: 'null' }] });
/** Format de réponse imposé à la lecture assistée (sorties structurées de l'API Claude). */
export const RECEIPT_AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['date', 'amount', 'vat', 'supplier', 'label', 'category', 'address', 'paid', 'due_date'],
  properties: {
    date: nullable('string'), amount: nullable('number'), vat: nullable('number'), supplier: nullable('string'), label: nullable('string'),
    category: { anyOf: [{ type: 'string', enum: [...RECEIPT_CATEGORIES] }, { type: 'null' }] },
    address: nullable('string'), paid: nullable('boolean'), due_date: nullable('string'),
  },
} as const;

/** Types de fichiers que la lecture assistée accepte. */
export const RECEIPT_MEDIA = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'] as const;
export type ReceiptMedia = typeof RECEIPT_MEDIA[number];
/** Taille maximale envoyée à la lecture assistée (fichier encodé en base 64 : 4/3 de la taille). */
export const RECEIPT_MAX_BYTES = 4_500_000;

/**
 * Bien concerné, d'après l'adresse lue sur le justificatif : rue (numéro + nom) ou ville reconnue sans ambiguïté.
 * Renvoie null s'il n'y a pas d'adresse, ou si plusieurs biens correspondent.
 */
export function matchProperty<T extends { id: string; address: string | null; city: string | null; zip: string | null }>(address: string | null, props: T[]): string | null {
  if (!address || !props.length) return null;
  const a = norm(address).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  const street = (p: T) => norm(p.address ?? '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').replace(/\b(rue|avenue|av|boulevard|bd|place|allee|chemin|impasse|quai|de|du|des|la|le|les|d|l)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const byStreet = props.filter((p) => {
    const s = street(p);
    if (!s) return false;
    const words = s.split(' ').filter((w) => w.length > 1 || /\d/.test(w));
    return words.length > 0 && words.every((w) => new RegExp(`\\b${w}\\b`).test(a));
  });
  if (byStreet.length === 1) return byStreet[0]!.id;
  if (byStreet.length > 1) return null;
  const byPlace = props.filter((p) => (p.zip && a.includes(p.zip)) || (p.city && new RegExp(`\\b${norm(p.city).replace(/[^a-z0-9 ]/g, ' ').trim()}\\b`).test(a)));
  return byPlace.length === 1 ? byPlace[0]!.id : null;
}
