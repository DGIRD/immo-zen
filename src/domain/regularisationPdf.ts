/** Dossier de régularisation d'une année déclarée : dépenses oubliées, effet chiffré, démarche et modèle de lettre. */
import type { Expense, Property } from '../data/types.ts';
import type { PdfDoc } from './docPdf.ts';
import { date, money2 } from './format.ts';
import { EXPENSE_CATEGORY_LABELS } from './rental.ts';
import type { LateYear } from './regularisation.ts';

const total = (l: Expense[]) => Math.round(l.reduce((a, e) => a + e.amount, 0) * 100) / 100;
const what = (e: Expense) => [e.supplier, e.label].filter(Boolean).join(' - ') || EXPENSE_CATEGORY_LABELS[e.category];
const amount = (v: number) => money2(v).replace(/[  ]/g, ' ');
const day = (iso: string | null) => (iso ? date(iso) : '');

export const OUTCOME_TEXT: Record<LateYear['outcome'], string> = {
  impot: 'Le revenu imposable de l’année baisse : la rectification peut donner lieu à un remboursement d’impôt.',
  deficit: 'L’impôt de l’année ne change pas, mais le déficit reportable augmente : il réduira les revenus de même nature des années suivantes.',
  stock: 'L’impôt de l’année ne change pas, mais le stock d’amortissements reportables augmente : il réduira les bénéfices de location meublée des années suivantes.',
  aucun: 'Ces dépenses ne changent pas le résultat calculé : vérifiez leur catégorie avant toute démarche.',
};

/** Étapes de la rectification, selon les déclarations concernées. */
export function rectificationSteps(y: LateYear): string[] {
  const n = y.year;
  const out: string[] = [];
  if (y.corrected.reelBic) out.push(`Déposez une liasse 2031 et 2033 rectificative pour ${n} : depuis votre espace professionnel, ou par le service ou l’expert-comptable qui a télétransmis la première.`);
  if (y.corrected.sciIr.length) out.push(`Pour une SCI à l’impôt sur le revenu, déposez une déclaration 2072 rectificative ; chaque associé corrige ensuite sa part.`);
  out.push(`Si une case de votre déclaration de revenus ${n} change, corrigez-la en ligne sur impots.gouv.fr tant que le service de correction est ouvert ; sinon, envoyez une réclamation par la messagerie sécurisée de votre espace particulier, avant le ${day(y.deadline)} en principe (date à vérifier sur votre avis d’impôt).`);
  out.push('Joignez les factures et les preuves de paiement, puis conservez l’accusé de réception.');
  out.push(`Revenez dans Immo-Zen et cliquez sur « Rectification déposée » : les dépenses entrent alors dans l’année${y.corrected.reelBic ? ' et le stock d’amortissements reportables est mis à jour' : ''}.`);
  return out;
}

export interface LetterInput { y: LateYear; name: string; address?: string; siren?: string | null; today: string; properties: Property[] }

/** Modèle de lettre (réclamation, ou simple demande de prise en compte si l'impôt ne change pas). */
export function claimLetter({ y, name, address, siren, today, properties }: LetterInput): string {
  const title = (id: string) => properties.find((p) => p.id === id)?.title ?? 'bien';
  const lmnp = !!y.corrected.reelBic;
  const lines = y.lines.filter((l) => l.before !== l.after).map((l) => `- ${l.label} : ${amount(l.before)} avant correction, ${amount(l.after)} après`);
  const ask = y.outcome === 'impot'
    ? `Je vous demande de bien vouloir prendre en compte ces charges et de prononcer le dégrèvement correspondant.`
    : `Je vous demande de bien vouloir prendre en compte ces charges et les montants reportables corrigés qui en résultent.`;
  return [
    [name || '[Nom et prénom]', address || '[Adresse]', ...(lmnp ? [`SIREN : ${siren || '[à compléter]'}`] : []), 'Numéro fiscal : [à compléter]'].join('\n'),
    'Service des impôts : [nom et adresse figurant sur votre avis d’impôt]',
    `Le ${day(today)}`,
    `Objet : ${y.outcome === 'impot' ? 'réclamation' : 'demande de rectification'} - revenus ${y.year}${lmnp ? ', location meublée non professionnelle au régime réel' : ', revenus fonciers au régime réel'}`,
    'Madame, Monsieur,',
    `En préparant ma comptabilité, j’ai constaté que ma déclaration des revenus ${y.year} omet, par erreur matérielle, les dépenses suivantes, payées en ${y.year} pour mes biens loués :`,
    y.pending.map((e) => `- ${day(e.paid_on ?? e.expense_date)}, ${title(e.property_id)}, ${what(e)} : ${amount(e.amount)}`).join('\n'),
    `Cette omission est involontaire et ne résulte pas d’un choix de gestion.${lines.length ? ' La correction entraîne les changements suivants :' : ''}`,
    ...(lines.length ? [lines.join('\n')] : []),
    ask,
    `Vous trouverez ci-joint ${lmnp ? 'la liasse rectificative, ' : ''}les factures et les justificatifs de paiement.`,
    'Je vous prie d’agréer, Madame, Monsieur, l’expression de mes salutations distinguées.',
    name || '[Signature]',
  ].join('\n\n');
}

export function regularisationDoc(i: LetterInput): PdfDoc {
  const { y, properties } = i;
  const title = (id: string) => properties.find((p) => p.id === id)?.title ?? 'Bien';
  return {
    title: `Dossier de régularisation - revenus ${y.year}`,
    subtitle: `Préparé par Immo-Zen le ${day(i.today)}. Document de travail à vérifier : il ne vaut ni attestation ni conseil fiscal.`,
    sections: [
      { title: 'Dépenses oubliées', blocks: [{ t: 'table', head: ['Payée le', 'Bien', 'Dépense', 'Catégorie', 'Montant'], widths: [1.1, 1.6, 2.6, 1.7, 1.2], align: ['l', 'l', 'l', 'l', 'r'], total: true,
        rows: [...y.pending.map((e) => [day(e.paid_on ?? e.expense_date), title(e.property_id), what(e), EXPENSE_CATEGORY_LABELS[e.category], amount(e.amount)]), ['Total', '', '', '', amount(total(y.pending))]] }] },
      { title: `Effet sur la déclaration ${y.year}`, blocks: [
        { t: 'table', head: ['Poste', 'Avant', 'Après', 'Écart'], widths: [4, 1.3, 1.3, 1.3], align: ['l', 'r', 'r', 'r'], rows: y.lines.map((l) => [l.label, amount(l.before), amount(l.after), amount(Math.round((l.after - l.before) * 100) / 100)]) },
        { t: 'p', text: OUTCOME_TEXT[y.outcome] },
        { t: 'p', text: 'Les montants « avant » sont ceux calculés par Immo-Zen : comparez-les à la déclaration réellement déposée.' },
        ...(y.depreciable ? [{ t: 'p' as const, text: DEPRECIABLE_TEXT }] : []),
      ] },
      { title: 'Démarche', blocks: [{ t: 'list', items: rectificationSteps(y) }] },
      { title: 'Modèle de lettre', newPage: true, blocks: claimLetter(i).split('\n\n').map((text) => ({ t: 'p' as const, text })) },
    ],
    footer: `Immo-Zen - régularisation des revenus ${y.year}`,
  };
}

export const DEPRECIABLE_TEXT = 'Meubles ou travaux amortissables : le rattrapage des amortissements non pratiqués est encadré (article 39 B du CGI) et peut être refusé. Faites valider ce point par un expert-comptable.';
