/**
 * Barre unique : ce que l'utilisateur tape peut désigner quelque chose à ajouter, un écran, une fiche du compte,
 * ou une demande à l'assistant. Tout est proposé dans une seule liste ; le premier choix est le plus probable.
 */
export interface AddAction { label: string; to: string; hint: string; words: string }
/** Ce qui s'ajoute depuis n'importe quel écran (`words` : autres mots reconnus). */
export const ADD_ACTIONS: AddAction[] = [
  { label: 'Paiement de loyer', to: '/loyers?ajout=paiement', hint: 'Loyer reçu d’un locataire', words: 'encaissement recu virement' },
  { label: 'Dépense', to: '/depenses?ajout=depense', hint: 'Facture, taxe, travaux…', words: 'depenses frais charge taxe travaux' },
  { label: 'Ticket ou facture à scanner', to: '/depenses?ajout=justificatif', hint: 'Photo ou PDF lus automatiquement, plusieurs à la fois', words: 'factures tickets justificatif photo joindre recu' },
  { label: 'Relevé bancaire', to: '/depenses?ajout=releve', hint: 'Dépenses et loyers du relevé, en une fois', words: 'banque import importer excel csv' },
  { label: 'Bien détenu', to: '/bien/nouveau?mode=owned', hint: 'Un logement que vous possédez', words: 'logement appartement maison' },
  { label: 'Projet d’achat', to: '/bien/nouveau', hint: 'Une annonce à étudier', words: 'annonce prospection visite bien' },
  { label: 'Bail et locataire', to: '/baux/nouveau', hint: 'Nouveau locataire dans un bien', words: 'baux location contrat' },
  { label: 'Document', to: '/documents?ajout=document', hint: 'Justificatif, diagnostic, contrat…', words: 'fichier diagnostic pdf' },
  { label: 'Contact', to: '/contacts/nouveau', hint: 'Agence, artisan, notaire…', words: 'agence artisan notaire agent' },
];

export interface Hit { kind: string; label: string; detail?: string; to: string }
export type CommandItem =
  | { type: 'ajout'; label: string; detail: string; to: string }
  | { type: 'fiche'; kind: string; label: string; detail?: string; to: string }
  | { type: 'demande'; label: string; question: string };
export interface CommandGroup { title: string; items: CommandItem[] }

export const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’]/g, "'").toLowerCase().trim();
const wordsOf = (q: string) => norm(q).split(/[\s']+/).filter(Boolean);

/** Mots qui expriment l'ajout ou relient les autres : ignorés pour reconnaître ce qui est à ajouter. */
const FILLER = new Set(['ajoute', 'ajouter', 'ajout', 'nouveau', 'nouvel', 'nouvelle', 'creer', 'cree', 'saisir', 'enregistrer', 'enregistre', 'scanner', 'un', 'une', 'le', 'la', 'les', 'l', 'mon', 'ma', 'mes', 'de', 'du', 'des', 'd', 'ou', 'et', 'a']);

/** « ajouter une dépense », « facture » : actions dont le libellé ou les mots proches contiennent tout ce qui est tapé. */
export function matchAdd(q: string): AddAction[] {
  const all = wordsOf(q);
  const words = all.filter((w) => !FILLER.has(w));
  if (!words.length) return all.some((w) => /^(ajout|nouve|cree)/.test(w)) ? ADD_ACTIONS : [];
  const starts = (text: string, w: string) => wordsOf(text).some((x) => x.startsWith(w));
  if (words.some((w) => w.length < 3)) return [];
  return ADD_ACTIONS
    .filter((a) => words.every((w) => starts(`${a.label} ${a.words}`, w)))
    .sort((a, b) => Number(!starts(a.label, words[0]!)) - Number(!starts(b.label, words[0]!)));
}

export function searchHits(index: Hit[], q: string, limit = 12): Hit[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return index
    .map((h) => ({ h, text: norm(`${h.label} ${h.detail ?? ''} ${h.kind}`), label: norm(h.label) }))
    .filter((x) => words.every((w) => x.text.includes(w)))
    .sort((a, b) => Number(!a.label.startsWith(words[0]!)) - Number(!b.label.startsWith(words[0]!)))
    .slice(0, limit)
    .map((x) => x.h);
}

const REQUEST = /^(j'|je |peux|pourr|combien|comment|quel|quand|pourquoi|ou |ou en|qui |que |qu'|est-ce|puis-je|dois-je|faut-il|vaut-il|montre|donne|explique|resume|compare|calcule|prepare|fais|fait |aide|ajoute|enregistre|envoie|relance|emets|redige|trouve|dis)/;
/** Phrase adressée à l'assistant (question, consigne, « j'ai reçu… ») plutôt que mots à chercher. */
export const looksLikeRequest = (q: string) => {
  const s = norm(q);
  return s.includes('?') || (REQUEST.test(s) && s.split(/\s+/).length >= 2);
};

const fiche = (h: Hit): CommandItem => ({ type: 'fiche', ...h });
const ajout = (a: AddAction): CommandItem => ({ type: 'ajout', label: a.label, detail: a.hint, to: a.to });

/** Liste affichée sous la barre ; sans saisie : tout ce qui s'ajoute, puis des demandes toutes prêtes. */
export function commandGroups(q: string, index: Hit[], requests: string[]): CommandGroup[] {
  const text = q.trim();
  if (!text) {
    return [
      { title: 'Ajouter', items: ADD_ACTIONS.map(ajout) },
      { title: 'Demander à l’assistant', items: requests.map((r) => ({ type: 'demande', label: r, question: r })) },
    ];
  }
  const add = matchAdd(text);
  const hits = searchHits(index, text, 8);
  const ask: CommandGroup = { title: 'Demander à l’assistant', items: [{ type: 'demande', label: text, question: text }] };
  const found: CommandGroup[] = [
    { title: 'Ajouter', items: add.slice(0, 4).map(ajout) },
    { title: 'Ouvrir', items: hits.map(fiche) },
  ].filter((g) => g.items.length) as CommandGroup[];
  return !add.length && looksLikeRequest(text) ? [ask, ...found] : [...found, ask];
}
