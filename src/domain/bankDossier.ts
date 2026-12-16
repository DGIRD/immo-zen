/**
 * Dossier de financement d'un projet locatif, à remettre à une banque ou à un courtier :
 * le bien, le plan de financement (emplois / ressources), le prêt demandé, la rentabilité locative,
 * l'endettement de l'emprunteur (s'il le renseigne) et le tableau d'amortissement annuel.
 * Simulation indicative, hors fiscalité : ce n'est ni une offre de prêt ni un conseil.
 */
import type { PdfBlock, PdfDoc, PdfSection } from './docPdf.ts';
import { money, money2, pct, date } from './format.ts';
import { estimateTaeg } from './loanRates.ts';
import { round2, type SimulationInputs, type SimulationResult } from './simulator.ts';
import { patrimonyTotals, type PatrimonyLine } from './patrimony.ts';
import { breakEvenOccupancy, debtServiceCoverage, IS_DEFAULTS, IS_REDUCED_CEILING, IS_REDUCED_RATE, IS_NORMAL_RATE, sciIsProjection, type IsOptions } from './sciIs.ts';

const USAGE_SHORT: Record<PatrimonyLine['usage'], string> = { locatif: 'Locatif', residence_principale: 'Résidence principale', residence_secondaire: 'Résidence secondaire' };

export interface DossierProperty {
  title: string; address?: string | null; zip?: string | null; city?: string | null; property_type?: string | null;
  rooms?: number | null; dpe?: string | null; construction_year?: number | null; furnished?: boolean | null;
  estimate_low?: number | null; estimate_high?: number | null; estimate_median?: number | null; estimate_on?: string | null;
  market_rent?: { low?: number | null; high?: number | null; vintage?: number | null } | null;
}

/** Situation de l'emprunteur : facultative, saisie au moment de l'export, jamais enregistrée. */
export interface Borrower {
  names?: string;
  situation?: string;
  /** Revenus nets mensuels du foyer, avant impôt. */
  income?: number | null;
  /** Mensualités des crédits en cours (assurance comprise). */
  currentLoans?: number | null;
  /** Loyers déjà perçus, par mois. */
  currentRents?: number | null;
  /** Épargne restant disponible après l'apport. */
  savingsAfter?: number | null;
  /** Épargne disponible avant l'apport du projet. */
  savings?: number | null;
  presentation?: string;
  /** Part des loyers retenue dans les revenus, en % (70 par défaut ; variable selon les banques). */
  rentWeight?: number | null;
  /** Prise en compte des loyers : pas de taux d'endettement, loyers pondérés, ou méthode différentielle (défaut : pondérés). */
  rentMode?: RentMode;
  /** Mensualités des crédits des biens loués (méthode différentielle), comprises dans currentLoans. */
  rentalLoans?: number | null;
  /** Détail par emprunteur (Mon compte > Informations personnelles). */
  people?: BorrowerPerson[];
  address?: string;
  contact?: string;
  housing?: string;
  otherIncome?: { amount: number; label: string };
  /** Crédits en cours : biens détenus (total) et autres crédits. */
  loans?: BorrowerLoan[];
}
export interface BorrowerPerson { name: string; age: number | null; job: string; contract: string; income: number | null }
export interface BorrowerLoan { label: string; monthly: number; remaining: number | null; end: string | null }

/**
 * Prise en compte des loyers dans le calcul d'endettement :
 * - aucun : pas de taux d'endettement dans le dossier, loyers présentés bruts ;
 * - ponderation : loyers ajoutés aux revenus, retenus à un pourcentage (70 % le plus souvent) ;
 * - differentiel : pour les biens loués, loyer moins mensualité ; le solde positif s'ajoute aux revenus, le solde négatif aux charges.
 */
export type RentMode = 'aucun' | 'ponderation' | 'differentiel';
export const RENT_MODE_LABELS: Record<RentMode, string> = {
  aucun: 'Ne pas calculer de taux d’endettement',
  ponderation: 'Loyers pondérés (pourcentage retenu par la banque)',
  differentiel: 'Méthode différentielle (loyers moins mensualités des biens loués)',
};
export const rentModeOf = (b: Pick<Borrower, 'rentMode'>): RentMode => b.rentMode ?? 'ponderation';

/** Part des loyers retenue dans les revenus, pratique bancaire courante (modifiable : 60 à 100 % selon les banques). */
export const RENT_WEIGHT = 0.7;
/** Part des loyers retenue pour cet emprunteur (fraction), bornée entre 0 et 100 %. */
export const rentWeightOf = (b: Pick<Borrower, 'rentWeight'>) => {
  const w = b.rentWeight;
  return w != null && Number.isFinite(w) && w >= 0 && w <= 100 ? w / 100 : RENT_WEIGHT;
};
/** Taux d'effort maximal recommandé par le Haut Conseil de stabilité financière, assurance comprise. */
export const HCSF_MAX = 35;

export interface DebtRatio {
  mode: 'ponderation' | 'differentiel';
  before: number | null; after: number;
  incomeBefore: number; incomeRetained: number;
  debtBefore: number; debt: number;
  remainingLivingBefore: number; remainingLiving: number;
  /** Méthode différentielle : solde loyers − mensualités des biens loués, avant et après le projet, et autres crédits. */
  diffBefore?: number; diffAfter?: number; otherLoans?: number;
}

/** Taux d'endettement avant et après le projet, selon la méthode choisie ; null sans revenus ou si le calcul est désactivé. */
export function debtRatio(b: Borrower, newPayment: number, newRent: number): DebtRatio | null {
  const mode = rentModeOf(b);
  if (mode === 'aucun' || !(b.income && b.income > 0)) return null;
  const loans = b.currentLoans ?? 0, rents = b.currentRents ?? 0;
  const out = (incomeBefore: number, debtBefore: number, incomeRetained: number, debt: number, extra: Partial<DebtRatio> = {}): DebtRatio => ({
    mode, incomeBefore: round2(incomeBefore), debtBefore: round2(debtBefore), incomeRetained: round2(incomeRetained), debt: round2(debt),
    before: incomeBefore > 0 ? round2((debtBefore / incomeBefore) * 100) : null,
    after: round2((debt / incomeRetained) * 100),
    remainingLivingBefore: round2(incomeBefore - debtBefore), remainingLiving: round2(incomeRetained - debt), ...extra,
  });
  if (mode === 'differentiel') {
    const rental = Math.min(loans, Math.max(0, b.rentalLoans ?? 0));
    const others = round2(loans - rental);
    const d0 = round2(rents - rental), d1 = round2(rents + newRent - rental - newPayment);
    return out(b.income + Math.max(0, d0), others + Math.max(0, -d0), b.income + Math.max(0, d1), others + Math.max(0, -d1), { diffBefore: d0, diffAfter: d1, otherLoans: others });
  }
  const w = rentWeightOf(b);
  return out(b.income + w * rents, loans, b.income + w * (rents + newRent), loans + newPayment);
}

const pctW = (b: Pick<Borrower, 'rentWeight'>) => `${String(Math.round(rentWeightOf(b) * 1000) / 10).replace('.', ',')} %`;
const kv = (rows: [string, string][]): PdfBlock => ({ t: 'kv', rows: rows.filter(([, v]) => v && v !== '—') });
const TYPE: Record<string, string> = { appartement: 'Appartement', maison: 'Maison', immeuble: 'Immeuble', local: 'Local', parking: 'Parking', terrain: 'Terrain' };
/** Types de bien au féminin (accord de l'article et du participe dans la présentation du projet). */
const FEMININE = new Set(['maison']);
/** Met en minuscule la première lettre, sauf pour un sigle (« CDI, 12 ans » reste tel quel). */
const lowerFirst = (s: string) => (/^[A-ZÀ-Ý]{2}/.test(s) ? s : `${s.charAt(0).toLowerCase()}${s.slice(1)}`);

export interface Kpi { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }
export interface DossierCover {
  label: string; title: string; subtitle: string; pitch: string[]; kpis: Kpi[];
  financing: { equity: number; loan: number };
  debt: { before: number | null; after: number; max: number } | null;
}
export interface BankDossier extends PdfDoc { cover: DossierCover }

/** Société emprunteuse (dossier SCI à l'IS : la personne physique se porte caution). */
export interface CompanyInfo {
  name: string;
  form?: string;
  capital?: number | null;
  siren?: string;
  address?: string;
  createdOn?: string | null;
  manager?: string;
  partners?: string;
  activity?: string;
  /** Situation des associés personnes morales (holding : trésorerie, comptes courants, bilans). */
  partnersDetail?: string;
  /** L'apport passe en compte courant d'associé, bloqué pendant la durée du prêt. */
  blockedAccount?: boolean;
  /** Garanties proposées à la banque, en plus de la caution personnelle. */
  guarantees?: Guarantee[];
}
export type Guarantee = 'hypotheque' | 'ppd' | 'credit_logement' | 'nantissement';
export const GUARANTEE_LABELS: Record<Guarantee, string> = {
  hypotheque: 'Hypothèque conventionnelle sur le bien',
  ppd: 'Privilège de prêteur de deniers (hypothèque légale spéciale) sur le bien',
  credit_logement: 'Cautionnement d’un organisme (Crédit Logement ou équivalent)',
  nantissement: 'Nantissement des parts sociales de la société',
};

/** Pièces habituellement demandées par la banque, selon le dossier. */
export function requiredDocuments(kind: 'particulier' | 'societe', o: { patrimony?: boolean; works?: boolean; couple?: boolean } = {}): { title: string; items: string[] }[] {
  const person = (who: string) => [
    `Pièce d’identité ${who}`,
    o.couple ? 'Livret de famille, contrat de mariage ou convention de PACS' : 'Livret de famille ou convention de PACS, le cas échéant',
    'Justificatif de domicile de moins de trois mois',
    'Trois derniers bulletins de salaire et bulletin de décembre de l’an dernier (ou deux derniers bilans pour un indépendant)',
    'Contrat de travail ou attestation de l’employeur (ancienneté, période d’essai terminée)',
    'Deux derniers avis d’imposition',
    'Trois derniers relevés de tous les comptes bancaires',
    'Relevés d’épargne (livrets, assurance-vie, PEA, épargne salariale)',
    'Tableaux d’amortissement et offres des crédits en cours',
  ];
  const property = [
    ...(o.patrimony ? ['Biens loués : baux, trois dernières quittances ou relevés de loyers, dernière déclaration de revenus fonciers ou LMNP', 'Titres de propriété ou attestations notariées des biens détenus, taxe foncière'] : []),
    'Compromis ou promesse de vente signé (ou offre d’achat acceptée), descriptif et photos du bien',
    'Diagnostics du bien (DPE notamment) et, en copropriété, derniers procès-verbaux d’assemblée générale et charges',
    'Estimation du loyer par une agence ou annonces comparables',
    ...(o.works ? ['Devis détaillés des travaux'] : []),
  ];
  if (kind === 'particulier') return [{ title: 'Emprunteur', items: person('de chaque emprunteur') }, { title: 'Projet', items: property }];
  return [
    { title: 'Société emprunteuse', items: [
      'Statuts à jour signés (ou projet de statuts si la société est en cours de constitution)',
      'Extrait Kbis de moins de trois mois',
      'Procès-verbal d’assemblée générale autorisant l’emprunt et les garanties',
      'Trois derniers bilans et liasses fiscales (ou budget prévisionnel pour une société nouvelle)',
      'Relevés bancaires de la société des trois derniers mois',
      'Associés personnes morales : Kbis, derniers bilans, relevés de comptes et situation des comptes courants',
    ] },
    { title: 'Caution personnelle', items: person('de la caution') },
    { title: 'Projet', items: property },
  ];
}

const num1 = (v: number) => String(v).replace('.', ',');
const STABLE = /Fonctionnaire|statutaire|CDI|Retraité/;

/** Points forts relevés automatiquement, à mettre en avant devant la banque (seulement ceux qui sont vrais). */
export function dossierStrengths(o: { property: DossierProperty; inputs: SimulationInputs; result: SimulationResult; borrower: Borrower; patrimony?: PatrimonyLine[]; company?: CompanyInfo | null; isOptions?: Partial<IsOptions> }): string[] {
  const { result: r, borrower: b, property: p, inputs: i } = o;
  const co = o.company?.name?.trim() ? o.company : null;
  const out: string[] = [];
  const stable = (b.people ?? []).filter((x) => STABLE.test(x.contract));
  const jobs = stable.length ? `${stable.map((x) => `${lowerFirst(x.contract)}${x.name && (b.people?.length ?? 0) > 1 ? ` (${x.name})` : ''}`).join(' ; ')}` : '';
  if (co) {
    const proj = sciIsProjection(i, r, { ...IS_DEFAULTS, ...o.isOptions }, Math.min(10, Math.max(1, i.loanYears || 10)));
    const dscr = debtServiceCoverage(r), be = breakEvenOccupancy(r);
    if (dscr != null && dscr >= 1.2) out.push(`Taux de couverture de la dette de ${num1(dscr)} : les loyers nets couvrent l’annuité avec une marge (seuil bancaire usuel : 1,2).`);
    else if (dscr != null && dscr >= 1) out.push(`Les loyers nets couvrent l’annuité de crédit (taux de couverture ${num1(dscr)}).`);
    if (r.cashflowMonthlySteady >= 0 && proj[0] && proj[0].cashflowAfterTax >= 0) out.push(`Projet autofinancé : ${money2(r.cashflowMonthlySteady)} de cash-flow mensuel avant impôt, ${money2(round2(proj[0].cashflowAfterTax / 12))} après impôt sur les sociétés la première année.`);
    if (be != null && be <= 90) out.push(`Point mort locatif à ${pct(be)} d’occupation : le bien peut rester vide plus d’un mois par an sans mettre la société en difficulté.`);
    const free = proj.findIndex((y) => y.tax > 0);
    const noTax = free === -1 ? proj.length : free;
    if (noTax >= 2) out.push(`Grâce aux amortissements, pas d’impôt sur les sociétés ${noTax === proj.length ? `sur les ${noTax} années projetées` : `les ${noTax} premières années`} : la trésorerie reste dans la société.`);
    if (r.equity > 0) out.push(`Apport de ${money(r.equity)} (${pct(round2((r.equity / Math.max(1, r.totalCost)) * 100))} du projet)${co.blockedAccount ? ', en compte courant d’associé bloqué pendant toute la durée du prêt' : ''}.`);
    const g = co.guarantees?.length ? ` et ${co.guarantees.length > 1 ? 'des garanties réelles' : 'une garantie réelle'} (${co.guarantees.map((x) => GUARANTEE_LABELS[x].split(' (')[0]!.toLowerCase()).join(', ')})` : '';
    if (b.names) out.push(`Caution personnelle et solidaire de ${b.names}${g}${jobs ? `, aux revenus stables (${jobs})` : ''}.`);
  } else {
    if (jobs) out.push(`Revenus stables : ${jobs}.`);
    const ratio = debtRatio(b, r.monthlyPaymentWithInsurance, r.monthlyRent);
    if (ratio && ratio.after <= HCSF_MAX) out.push(`Taux d’endettement après le projet de ${pct(ratio.after)}, sous le plafond de ${HCSF_MAX} % recommandé, avec ${money(ratio.remainingLiving)} de reste à vivre par mois.`);
    if (r.equity > 0 && r.equity >= r.notaryFees + r.financingFees) out.push(`Apport de ${money(r.equity)} couvrant les frais de notaire et de garantie.`);
    if (r.cashflowMonthlySteady >= 0) out.push(`Projet autofinancé : les loyers couvrent les charges et le crédit (${money2(r.cashflowMonthlySteady)} de cash-flow mensuel avant impôt).`);
  }
  const est = p.estimate_median != null && p.estimate_median > 0 ? p.estimate_median : p.estimate_low != null && p.estimate_high != null ? (p.estimate_low + p.estimate_high) / 2 : null;
  if (est && r.offerFai > 0 && r.offerFai < est) out.push(`Achat sous le prix du marché : ${pct(round2(((est - r.offerFai) / est) * 100))} de moins que l’estimation médiane (${money(est)}).`);
  if (b.savingsAfter != null && b.savingsAfter > 0 && r.monthlyPaymentWithInsurance > 0) {
    const months = Math.floor(b.savingsAfter / r.monthlyPaymentWithInsurance);
    if (months >= 6) out.push(`Épargne de précaution après l’apport : ${money(b.savingsAfter)}, soit ${months} mois de mensualités du nouveau prêt.`);
  }
  if (o.patrimony?.length) {
    const t = patrimonyTotals(o.patrimony);
    const rented = o.patrimony.filter((l) => l.usage === 'locatif').length;
    if (t.net > 0) out.push(`Patrimoine immobilier net de ${money(t.net)}${rented ? ` et expérience de bailleur (${rented} bien${rented > 1 ? 's' : ''} loué${rented > 1 ? 's' : ''}${t.monthlyRent ? `, ${money(t.monthlyRent)} de loyers par mois` : ''})` : ''}.`);
  }
  return out;
}

/** Dossier pour un emprunt en nom propre. */
export const personalDossierDoc = (o: Omit<Parameters<typeof bankDossierDoc>[0], 'company' | 'isOptions'>) => bankDossierDoc(o);
/** Dossier pour un emprunt par une SCI (ou autre société) à l'IS, la personne se portant caution. */
export const companyDossierDoc = (o: Parameters<typeof bankDossierDoc>[0] & { company: CompanyInfo }) => bankDossierDoc(o);

/**
 * Deux dossiers distincts selon l'emprunteur :
 * - particulier : emprunteurs et budget (endettement selon la méthode choisie), patrimoine, projet ;
 * - société à l'IS : cash-flow et impôt de la société, société et associés, garanties, caution (situation complète), patrimoine.
 */
export function bankDossierDoc(o: { property: DossierProperty; inputs: SimulationInputs; result: SimulationResult; borrower?: Borrower; editedOn: string; withSchedule?: boolean; patrimony?: PatrimonyLine[];
  /** Dossier société : la société emprunte, la personne (borrower) se porte caution ; priorité au cash-flow. */
  company?: CompanyInfo; isOptions?: Partial<IsOptions>;
  /** Joindre la liste des pièces à fournir (oui par défaut). */
  withDocuments?: boolean }): BankDossier {
  const { property: p, inputs: i, result: r, borrower: b = {} } = o;
  const co = o.company?.name?.trim() ? o.company : null;
  const coName = co ? `${co.form?.trim() || 'SCI'} ${co.name.trim()}` : '';
  const isOpts = { ...IS_DEFAULTS, ...o.isOptions };
  const proj = co ? sciIsProjection(i, r, isOpts, Math.min(10, Math.max(1, i.loanYears || 10))) : [];
  const dscr = debtServiceCoverage(r);
  const breakEven = breakEvenOccupancy(r);
  const where = [p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const fees = r.financingFees;
  const taeg = r.loanAmount > 0 ? estimateTaeg({ amount: r.loanAmount, rate: i.interestRate, years: i.loanYears, insuranceRate: i.insuranceRate, fees }) : null;
  // dossier société : taux d'endettement de la caution seulement si une méthode est choisie explicitement
  const ratio = co && !b.rentMode ? null : debtRatio(b, co ? 0 : r.monthlyPaymentWithInsurance, co ? 0 : r.monthlyRent);

  // 1. page de garde : le projet en bref et les chiffres clés
  const pitch = [
    `Acquisition ${p.property_type ? `${FEMININE.has(p.property_type) ? 'd’une' : 'd’un'} ${(TYPE[p.property_type] ?? p.property_type).toLowerCase()}` : 'd’un bien'}${p.rooms ? ` de ${p.rooms} pièce${p.rooms > 1 ? 's' : ''}` : ''}${i.surface ? ` (${String(i.surface).replace('.', ',')} m2)` : ''}${p.city ? ` à ${p.city}` : ''}, destiné${p.property_type && FEMININE.has(p.property_type) ? 'e' : ''} à la location${p.furnished ? ' meublée' : p.furnished === false ? ' nue' : ''}.`,
    `Coût total du projet ${money(r.totalCost)}, financé par ${r.equity > 0 ? `un apport de ${money(r.equity)}${co?.blockedAccount ? ' en compte courant d’associé' : ''} et ` : ''}un prêt de ${money(r.loanAmount)} sur ${i.loanYears} ans.`,
    ...(co ? [
      `Emprunteur : ${coName}, soumise à l’impôt sur les sociétés${b.names ? ` ; ${b.names} se porte${/ et /.test(b.names) ? 'nt' : ''} caution personnelle et solidaire` : ''}.`,
      `${r.cashflowMonthlySteady >= 0 ? `Le projet s’autofinance et dégage ${money2(r.cashflowMonthlySteady)} de cash-flow mensuel avant impôt` : `Le projet demande un effort de ${money2(-r.cashflowMonthlySteady)} par mois avant impôt`}${dscr ? `, avec un taux de couverture de la dette de ${num1(dscr)}` : ''}${proj.length ? `. Cash-flow cumulé après impôt sur ${proj.length} ans : ${money(round2(proj.reduce((s2, y) => s2 + y.cashflowAfterTax, 0)))}` : ''}.`,
    ] : []),
    ...(o.patrimony?.length ? (() => { const t = patrimonyTotals(o.patrimony); return [`Patrimoine immobilier ${co ? 'de la caution' : 'actuel'} : ${t.count} bien${t.count > 1 ? 's' : ''} estimé${t.count > 1 ? 's' : ''} ${money(t.value)}, dont ${money(t.remaining)} de capital restant dû, soit ${money(t.net)} de patrimoine net.`]; })() : []),
    ...(b.presentation?.trim() ? [b.presentation.trim()] : []),
  ];
  const cf = r.cashflowMonthlySteady;
  const kpis: Kpi[] = [
    { label: 'Coût total du projet', value: money(r.totalCost), sub: 'frais et travaux compris' },
    { label: 'Montant emprunté', value: money(r.loanAmount), sub: `sur ${i.loanYears} ans à ${pct(i.interestRate)}` },
    { label: co ? 'Apport des associés' : 'Apport personnel', value: money(r.equity), sub: r.totalCost > 0 ? `${pct(round2((r.equity / r.totalCost) * 100))} du projet` : undefined },
    { label: 'Mensualité', value: money2(r.monthlyPaymentWithInsurance), sub: 'assurance comprise' },
    { label: 'Loyer mensuel', value: money2(r.monthlyRent), sub: 'hors charges' },
    { label: 'Cash-flow mensuel', value: money2(cf), sub: 'avant impôt', tone: cf >= 0 ? 'pos' : 'neg' },
    { label: 'Rendement brut', value: pct(r.grossYield) },
    { label: 'Rendement net de charges', value: pct(r.netYield) },
    co ? { label: 'Couverture de la dette', value: dscr == null ? '—' : num1(dscr), sub: 'revenu net / annuité de crédit', tone: dscr != null && dscr >= 1 ? 'pos' : 'neg' }
    : ratio ? { label: 'Endettement après projet', value: pct(ratio.after), sub: `plafond recommandé ${HCSF_MAX} %`, tone: ratio.after > HCSF_MAX ? 'neg' : 'pos' }
      : { label: 'Coût total du crédit', value: money(r.financingCost), sub: 'intérêts, assurance, frais' },
  ];
  // dossier société : le cash-flow après IS remplace le rendement net (9 chiffres clés, une page de garde)
  if (co && proj[0]) kpis.splice(kpis.findIndex((k) => k.label === 'Rendement net de charges'), 1, { label: 'Cash-flow après IS', value: money2(round2(proj[0].cashflowAfterTax / 12)), sub: 'par mois, année 1', tone: proj[0].cashflowAfterTax >= 0 ? 'pos' : 'neg' });
  const cover: DossierCover = {
    label: co ? `Dossier de financement · ${co.form?.trim() || 'SCI'} à l’IS` : 'Dossier de financement · particulier', title: p.title,
    subtitle: [where, co ? `Emprunteur : ${coName}${b.names ? ` · caution : ${b.names}` : ''}` : b.names ? `Emprunteur${/ et /.test(b.names) ? 's' : ''} : ${b.names}` : '', `Projet d’investissement locatif · établi le ${date(o.editedOn)}`].filter(Boolean).join('\n'),
    pitch, kpis, financing: { equity: r.equity, loan: r.loanAmount },
    debt: ratio && !co ? { before: ratio.before, after: ratio.after, max: HCSF_MAX } : null,
  };

  // ---------------------------------------------------------------- sections communes
  const strengths = dossierStrengths({ ...o, borrower: b, company: co });
  const strengthsSection: PdfSection | null = strengths.length ? { title: 'Points forts du dossier', blocks: [{ t: 'list', items: strengths } as PdfBlock] } : null;

  // situation de la personne : emprunteur (particulier) ou caution (société)
  const ratioBlocks: PdfBlock[] = !ratio ? [] : ratio.mode === 'differentiel' ? [
    { t: 'table', head: ['Endettement (méthode différentielle)', 'Avant le projet', 'Après le projet'], widths: [3, 1.5, 1.5], align: ['l', 'r', 'r'], rows: [
      ['Revenus du foyer hors loyers', money(b.income ?? 0), money(b.income ?? 0)],
      ['Différentiel locatif (loyers − mensualités des biens loués)', money(ratio.diffBefore ?? 0), money(ratio.diffAfter ?? 0)],
      ['Autres crédits (mensualités)', money(ratio.otherLoans ?? 0), money(ratio.otherLoans ?? 0)],
      ['Revenus retenus', money(ratio.incomeBefore), money(ratio.incomeRetained)],
      ['Charges retenues', money(ratio.debtBefore), money(ratio.debt)],
      ['Taux d’endettement', ratio.before == null ? '—' : pct(ratio.before), pct(ratio.after)],
      ['Reste à vivre mensuel', money(ratio.remainingLivingBefore), money(ratio.remainingLiving)],
    ] } as PdfBlock,
    { t: 'p', text: `Méthode différentielle : pour les biens loués${co ? '' : ' et le bien financé'}, le loyer diminué de la mensualité du crédit s’ajoute aux revenus s’il est positif, aux charges s’il est négatif. Les autres crédits restent des charges. Plafond recommandé par le Haut Conseil de stabilité financière : ${HCSF_MAX} %${ratio.after > HCSF_MAX ? ' (dépassé : la banque peut accorder une dérogation, dans la limite de 20 % de sa production)' : ''}.` } as PdfBlock,
  ] : [
    { t: 'table', head: ['Endettement', 'Avant le projet', 'Après le projet'], widths: [3, 1.5, 1.5], align: ['l', 'r', 'r'], rows: [
      ['Mensualités de crédit', money(ratio.debtBefore), money(ratio.debt)],
      [`Revenus retenus (loyers à ${pctW(b)})`, money(ratio.incomeBefore), money(ratio.incomeRetained)],
      ['Taux d’endettement', ratio.before == null ? '—' : pct(ratio.before), pct(ratio.after)],
      ['Reste à vivre mensuel', money(ratio.remainingLivingBefore), money(ratio.remainingLiving)],
    ] } as PdfBlock,
    { t: 'p', text: `Méthode des banques : loyers retenus à ${pctW(b)}${rentWeightOf(b) !== RENT_WEIGHT ? ` (pratique courante : ${RENT_WEIGHT * 100} %)` : ''}, mensualités assurance comprise. Plafond recommandé par le Haut Conseil de stabilité financière : ${HCSF_MAX} %${ratio.after > HCSF_MAX ? ' (dépassé : la banque peut accorder une dérogation, dans la limite de 20 % de sa production)' : ''}.` } as PdfBlock,
  ];
  // caution : situation actuelle seulement (le nouveau prêt est porté par la société)
  const ratioShown: PdfBlock[] = co ? ratioBlocks.map((x) => x.t === 'table' ? { ...x, head: [x.head[0]!.replace('Endettement', 'Endettement de la caution'), 'Aujourd’hui'], widths: [3, 1.5], align: ['l', 'r'], rows: x.rows.map((row) => row.slice(0, 2)) } as PdfBlock : x) : ratioBlocks;
  const personSection: PdfSection | null = (b.names || b.situation || b.income || b.people?.length) ? {
    title: co ? 'Caution personnelle' : b.people && b.people.length > 1 ? 'Emprunteurs' : 'Emprunteur',
    blocks: [
      ...(co ? [{ t: 'p', text: `${b.names || 'La personne ci-dessous'} se porte${b.names && / et /.test(b.names) ? 'nt' : ''} caution personnelle et solidaire du prêt accordé à ${coName}. Situation professionnelle, revenus, engagements en cours et patrimoine :` } as PdfBlock] : []),
      ...(b.people?.length ? [{ t: 'table', head: [co ? 'Caution' : 'Emprunteur', 'Âge', 'Profession', 'Contrat, ancienneté', 'Revenus nets / mois'], widths: [1.8, 0.6, 2, 2, 1.3], align: ['l', 'r', 'l', 'l', 'r'],
        rows: b.people.map((x) => [x.name || '—', x.age != null ? `${x.age} ans` : '', x.job, x.contract, x.income ? money(x.income) : '']) } as PdfBlock] : []),
      kv([
        [co ? 'Caution(s)' : 'Emprunteur(s)', b.people?.length ? '' : b.names?.trim() ?? ''],
        ['Situation', b.situation?.trim() ?? ''],
        ['Adresse', b.address ?? ''],
        ['Contact', b.contact ?? ''],
        ['Logement actuel', b.housing ?? ''],
        [b.otherIncome?.label ?? '', b.otherIncome ? `${money(b.otherIncome.amount)} par mois` : ''],
        ['Revenus nets mensuels du foyer', b.income ? money(b.income) : ''],
        ['Crédits en cours (mensualités)', b.currentLoans ? money(b.currentLoans) : ''],
        ['Loyers déjà perçus (par mois)', b.currentRents ? money(b.currentRents) : ''],
        ['Épargne disponible', b.savings ? money(b.savings) : ''],
        ['Épargne disponible après l’apport', b.savingsAfter != null && (b.savings || b.savingsAfter) ? money(b.savingsAfter) : ''],
      ]),
      ...(b.loans?.length ? [{ t: 'table', head: ['Crédits en cours', 'Mensualité', 'Capital restant dû', 'Fin'], widths: [3.4, 1.2, 1.4, 1], align: ['l', 'r', 'r', 'r'], total: b.loans.length > 1,
        rows: [...b.loans.map((l) => [l.label, money(l.monthly), l.remaining != null ? money(l.remaining) : '', l.end ? date(l.end) : '']),
          ...(b.loans.length > 1 ? [['Total', money(round2(b.loans.reduce((s, l) => s + l.monthly, 0))), money(round2(b.loans.reduce((s, l) => s + (l.remaining ?? 0), 0))), '']] : [])] } as PdfBlock] : []),
      ...ratioShown,
    ],
  } : null;

  // bilan patrimonial immobilier : biens détenus, valeur estimée (médiane), capital restant dû, patrimoine net
  let patrimonySection: PdfSection | null = null;
  if (o.patrimony?.length) {
    const lines = o.patrimony;
    const t = patrimonyTotals(lines);
    // valeur du bien visé : prix médian de son estimation (on suppose une négociation réussie), à défaut le prix d'achat
    const est = p.estimate_median != null && p.estimate_median > 0 ? p.estimate_median
      : p.estimate_low != null && p.estimate_high != null ? Math.round((p.estimate_low + p.estimate_high) / 2) : null;
    const projectValue = est ?? r.offerFai, projectDebt = r.loanAmount;
    const afterValue = round2(t.value + projectValue), afterDebt = round2(t.remaining + projectDebt);
    const src = (l: PatrimonyLine) => l.valueSource === 'achat' ? ' (1)' : l.valueSource === 'fourchette' ? ' (2)' : '';
    const notes = [
      lines.some((l) => l.valueSource === 'achat') ? '(1) Faute d’estimation, valeur retenue au coût d’acquisition.' : '',
      lines.some((l) => l.valueSource === 'fourchette') ? '(2) Milieu de la fourchette d’estimation.' : '',
      lines.some((l) => l.remainingSource === 'initial') ? '(3) Date de début du crédit inconnue : montant emprunté à l’origine.' : '',
      t.missingValue ? `${t.missingValue} bien${t.missingValue > 1 ? 's' : ''} sans valeur connue, non compté${t.missingValue > 1 ? 's' : ''} dans le total.` : '',
    ].filter(Boolean);
    patrimonySection = { title: co ? 'Bilan patrimonial immobilier de la caution' : 'Bilan patrimonial immobilier', blocks: [
      { t: 'table', head: ['Bien', 'Usage', 'Valeur estimée', 'Capital restant dû', 'Patrimoine net'], widths: [3, 1.6, 1.4, 1.4, 1.4], align: ['l', 'l', 'r', 'r', 'r'], total: true, rows: [
        ...lines.map((l) => [
          `${l.title}${l.city && !l.title.includes(l.city) ? ` (${l.city})` : ''}`, USAGE_SHORT[l.usage],
          l.value != null ? money(l.value) + src(l) : 'non estimée',
          l.remaining ? money(l.remaining) + (l.remainingSource === 'initial' ? ' (3)' : '') : 'aucun',
          l.value != null ? money(round2(l.value - l.remaining)) : '—',
        ]),
        ['Total du patrimoine actuel', '', money(t.value), money(t.remaining), money(t.net)],
      ] },
      { t: 'table', head: ['Synthèse', 'Aujourd’hui', 'Après le projet'], widths: [3, 1.5, 1.5], align: ['l', 'r', 'r'], rows: [
        ['Valeur estimée des biens', money(t.value), money(afterValue)],
        ['Capital restant dû', money(t.remaining), money(afterDebt)],
        ['Patrimoine immobilier net', money(t.net), money(round2(afterValue - afterDebt))],
        ['Part financée par la dette', t.ltv == null ? '—' : pct(t.ltv), afterValue > 0 ? pct(round2((afterDebt / afterValue) * 100)) : '—'],
        ['Mensualités de crédit en cours', money(t.monthlyLoan), money(round2(t.monthlyLoan + r.monthlyPaymentWithInsurance))],
        ...(b.savings != null && b.savings > 0 ? [
          ['Épargne disponible', money(b.savings), money(b.savingsAfter ?? Math.max(0, round2(b.savings - r.equity)))],
          ['Patrimoine total (immobilier net + épargne)', money(round2(t.net + b.savings)), money(round2(afterValue - afterDebt + (b.savingsAfter ?? Math.max(0, round2(b.savings - r.equity)))))],
        ] : []),
      ] },
      { t: 'p', text: [`Valeurs : prix médian de l’estimation de chaque bien (ventes DVF comparables ou saisie du propriétaire). Capital restant dû calculé au ${date(o.editedOn)} d’après les caractéristiques des crédits. « Après le projet » ajoute${co ? ', pour une vue d’ensemble avec la société,' : ''} ${est != null ? `la valeur médiane estimée du bien visé (${money(projectValue)})` : `le prix d’acquisition du bien visé (${money(projectValue)}), faute d’estimation`} et le prêt demandé (${money(projectDebt)}).`, ...notes].join(' ') },
    ] };
  }

  const propertySection: PdfSection = { title: 'Le bien', blocks: [
    kv([
      ['Désignation', p.title],
      ['Adresse', where],
      ['Type', p.property_type ? TYPE[p.property_type] ?? p.property_type : ''],
      ['Surface habitable', i.surface ? `${String(i.surface).replace('.', ',')} m2` : ''],
      ['Pièces', p.rooms ? String(p.rooms) : ''],
      ['Année de construction', p.construction_year ? String(p.construction_year) : ''],
      ['Diagnostic de performance énergétique', p.dpe ? `classe ${p.dpe}` : ''],
      ['Location', p.furnished ? 'meublée' : p.furnished === false ? 'nue' : ''],
      ['Prix affiché (frais d’agence inclus)', i.askingPrice ? money(i.askingPrice) : ''],
      ['Prix négocié (frais d’agence inclus)', money(r.offerFai)],
      ...(r.negotiationAmount && r.negotiationAmount > 0 ? [['Négociation obtenue', `${money(r.negotiationAmount)} (${pct(r.negotiationPct)})`] as [string, string]] : []),
      ['Prix au m2', r.pricePerM2 ? money(r.pricePerM2) : ''],
      ...(p.estimate_low && p.estimate_high ? [['Estimation de marché (ventes DVF)', `${money(p.estimate_low)} à ${money(p.estimate_high)}${p.estimate_on ? `, au ${date(p.estimate_on)}` : ''}`] as [string, string]] : []),
      ...(p.market_rent?.low && p.market_rent?.high ? [['Loyer de marché (charges comprises)', `${money(p.market_rent.low)} à ${money(p.market_rent.high)} par mois (Carte des loyers ANIL${p.market_rent.vintage ? ` ${p.market_rent.vintage}` : ''})`] as [string, string]] : []),
    ]),
  ] };

  const uses: [string, number][] = [
    ['Prix net vendeur', r.netPrice], ['Frais d’agence', r.agencyFees], ['Frais de notaire', r.notaryFees],
    ['Travaux', i.works], ['Mobilier', i.furniture], ['Frais de garantie', i.guaranteeFees], ['Frais de dossier', i.dossierFees],
  ];
  const usesRows = uses.filter(([, v]) => v > 0);
  const equityLabel = co ? (co.blockedAccount ? 'Apport des associés en compte courant (bloqué)' : 'Apport des associés (capital, compte courant)') : 'Apport personnel';
  const financingSection: PdfSection = { title: 'Plan de financement', blocks: [
    { t: 'table', head: ['Emplois', 'Montant'], widths: [4, 1.6], align: ['l', 'r'], total: true, rows: [...usesRows.map(([l, v]) => [l, money(v)]), ['Coût total du projet', money(r.totalCost)]] },
    { t: 'table', head: ['Ressources', 'Montant'], widths: [4, 1.6], align: ['l', 'r'], total: true, rows: [
      [equityLabel, money(r.equity)], ['Prêt immobilier demandé', money(r.loanAmount)], ['Total des ressources', money(round2(r.equity + r.loanAmount))],
    ] },
    ...(r.totalCost > 0 ? [{ t: 'p', text: `Apport : ${pct(round2((r.equity / r.totalCost) * 100))} du coût total${r.equity >= r.notaryFees + fees ? ', couvrant les frais de notaire et de garantie' : ''}.${co?.blockedAccount ? ' Les associés s’engagent à laisser leur apport en compte courant, bloqué pendant toute la durée du prêt.' : ''}` } as PdfBlock] : []),
  ] };

  const loanSection: PdfSection = { title: 'Prêt demandé', blocks: [
    kv([
      ['Emprunteur', co ? coName : b.names?.trim() || 'particulier'],
      ['Montant', money(r.loanAmount)],
      ['Durée', `${i.loanYears} ans (${r.months} mois)`],
      ['Taux nominal', pct(i.interestRate)],
      ['Assurance emprunteur', `${pct(i.insuranceRate)} du capital par an, soit ${money2(r.monthlyInsurance)} par mois`],
      ...(i.deferralMonths > 0 && i.deferralType !== 'aucun' ? [['Différé', `${i.deferralMonths} mois, ${i.deferralType === 'total' ? 'total' : 'partiel'}`] as [string, string]] : []),
      ['Mensualité hors assurance', money2(r.monthlyPayment)],
      ['Mensualité assurance comprise', money2(r.monthlyPaymentWithInsurance)],
      ['Coût total du crédit (intérêts, assurance, frais)', money(r.financingCost)],
      ...(taeg != null ? [['TAEG estimé', `${pct(taeg)} (estimation, hors différé ; seul le TAEG de l’offre de prêt fait foi)`] as [string, string]] : []),
    ]),
  ] };

  const yieldSection: PdfSection = { title: 'Rentabilité locative (année pleine, avant impôt)', blocks: [
    { t: 'table', head: ['Poste', 'Par an'], widths: [4, 1.6], align: ['l', 'r'], rows: [
      ['Loyers hors charges', money(r.annualRent)],
      ...(r.annualVacancy ? [['Vacance locative', money(-r.annualVacancy)]] : []),
      ...r.ownerChargesDetail.filter((c) => c.amount).map((c) => [c.label, money(-c.amount)]),
      ['Revenu net d’exploitation', money(r.annualNetOperatingIncome)],
      ['Remboursement du crédit (assurance comprise)', money(-r.monthlyPaymentWithInsurance * 12)],
      ['Cash-flow annuel avant impôt', money(round2(r.cashflowMonthlySteady * 12))],
    ], total: true },
    kv([
      ['Rendement brut', pct(r.grossYield)],
      ['Rendement net de charges', pct(r.netYield)],
      ['Cash-flow mensuel avant impôt', money2(r.cashflowMonthlySteady)],
      ...(r.cashflowMonthlySteady < 0 ? [['Effort d’épargne mensuel', money2(-r.cashflowMonthlySteady)] as [string, string]] : []),
    ]),
  ] };

  const couple = (b.people?.length ?? 0) > 1;
  const docsSection: PdfSection | null = o.withDocuments === false ? null : { title: 'Pièces justificatives', blocks: [
    { t: 'p', text: 'Pièces habituellement demandées par la banque, à joindre à ce dossier (la liste exacte dépend de l’établissement).' } as PdfBlock,
    ...requiredDocuments(co ? 'societe' : 'particulier', { patrimony: !!o.patrimony?.some((l) => l.usage === 'locatif'), works: i.works > 0, couple })
      .flatMap((g) => [{ t: 'p', text: g.title } as PdfBlock, { t: 'list', items: g.items } as PdfBlock]),
  ] };

  const scheduleSection: PdfSection | null = o.withSchedule !== false && r.years.length ? { title: 'Tableau d’amortissement annuel', newPage: true, blocks: [
    { t: 'table', head: ['Année', 'Échéances', 'Intérêts', 'Capital', 'Assurance', 'Capital restant dû'], widths: [0.8, 1.3, 1.3, 1.3, 1.1, 1.5], align: ['l', 'r', 'r', 'r', 'r', 'r'],
      rows: r.years.map((y) => [String(y.year), money(y.payments), money(y.interest), money(y.principal), money(y.insurance), money(y.balance)]) },
  ] } : null;

  const warning: PdfSection = { title: 'Avertissement', blocks: [{ t: 'p', text: (co ? 'Simulation indicative établie avec Immo-Zen à partir des hypothèses saisies ; l’impôt sur les sociétés est une estimation simplifiée, à faire valider par l’expert-comptable.' : 'Simulation indicative établie avec Immo-Zen à partir des hypothèses saisies par l’emprunteur, hors fiscalité.') + ' Ce document n’est ni une offre de prêt ni un conseil en financement : seules l’offre de prêt et la fiche d’information standardisée de la banque font foi.' }] };

  let sections: (PdfSection | null)[];
  if (co) {
    const cum = (k: 'cashflowBeforeTax' | 'cashflowAfterTax') => money(round2(proj.reduce((s2, y) => s2 + y[k], 0)));
    const cashflowSection: PdfSection = { title: 'Cash-flow prévisionnel de la société', blocks: [
      { t: 'p', text: `Le crédit est remboursé par les loyers encaissés par la société. Le tableau suit chaque année les loyers, les charges, le crédit et l’impôt sur les sociétés, jusqu’au cash-flow disponible.` },
      { t: 'table', head: ['Année', 'Loyers', 'Charges', 'Crédit', 'Cash-flow avant IS', 'IS', 'Cash-flow après IS'], widths: [0.7, 1.2, 1.1, 1.2, 1.4, 1, 1.4], align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'], total: true,
        rows: [...proj.map((y) => [String(y.year), money(y.rent), money(-y.charges), money(-(y.interest + y.principal + y.insurance)), money(y.cashflowBeforeTax), y.tax ? money(-y.tax) : money(0), money(y.cashflowAfterTax)]),
          [`Cumul ${proj.length} ans`, money(round2(proj.reduce((s2, y) => s2 + y.rent, 0))), money(-round2(proj.reduce((s2, y) => s2 + y.charges, 0))), money(-round2(proj.reduce((s2, y) => s2 + y.interest + y.principal + y.insurance, 0))), cum('cashflowBeforeTax'), money(proj.some((y) => y.tax) ? -round2(proj.reduce((s2, y) => s2 + y.tax, 0)) : 0), cum('cashflowAfterTax')]] } as PdfBlock,
      kv([
        ['Cash-flow mensuel avant impôt', money2(r.cashflowMonthlySteady)],
        ['Cash-flow mensuel après IS (année 1)', proj[0] ? money2(round2(proj[0].cashflowAfterTax / 12)) : ''],
        ['Taux de couverture de la dette', dscr == null ? '' : `${num1(dscr)} (revenu net d’exploitation ${money(r.annualNetOperatingIncome)} / annuité ${money(round2(r.monthlyPaymentWithInsurance * 12))})`],
        ['Point mort locatif', breakEven == null ? '' : `${pct(breakEven)} d’occupation suffit à payer charges et crédit`],
        ['Capital remboursé sur la période', money(round2(proj.reduce((s2, y) => s2 + y.principal, 0)))],
      ]),
      { t: 'table', head: ['Résultat fiscal (IS)', ...proj.slice(0, 5).map((y) => `Année ${y.year}`)], widths: [2.4, ...proj.slice(0, 5).map(() => 1)], align: ['l', ...proj.slice(0, 5).map(() => 'r' as const)],
        rows: [
          ['Loyers nets de charges', ...proj.slice(0, 5).map((y) => money(round2(y.rent - y.charges)))],
          ['Intérêts et assurance', ...proj.slice(0, 5).map((y) => money(-round2(y.interest + y.insurance)))],
          ['Amortissements', ...proj.slice(0, 5).map((y) => money(-y.depreciation))],
          ['Frais d’acquisition et de crédit', ...proj.slice(0, 5).map((y) => (y.fees ? money(-y.fees) : '—'))],
          ['Résultat de l’année', ...proj.slice(0, 5).map((y) => money(y.result))],
          ['Déficit reporté', ...proj.slice(0, 5).map((y) => (y.carryForward ? money(y.carryForward) : '—'))],
          ['Impôt sur les sociétés', ...proj.slice(0, 5).map((y) => money(y.tax))],
        ] } as PdfBlock,
      { t: 'p', text: `Hypothèses : terrain ${pct(isOpts.landShare)} du prix (non amortissable), bâti amorti sur ${isOpts.buildingYears} ans, travaux sur ${isOpts.worksYears} ans${i.furniture ? `, mobilier sur ${isOpts.furnitureYears} ans` : ''} ; frais de notaire, d’agence et de crédit en charge la première année ; déficits reportés. IS à ${IS_REDUCED_RATE} % jusqu’à ${money(IS_REDUCED_CEILING)} de bénéfice, ${IS_NORMAL_RATE} % au-delà. Loyers et charges constants. Estimation à faire valider par l’expert-comptable de la société.` },
    ] };
    const companySection: PdfSection = { title: 'Société emprunteuse et associés', blocks: [
      kv([
        ['Dénomination', coName],
        ['Régime fiscal', 'Impôt sur les sociétés'],
        ['Capital social', co.capital ? money(co.capital) : ''],
        ['SIREN', co.siren?.trim() ?? ''],
        ['Siège social', co.address?.trim() ?? ''],
        ['Date de création', co.createdOn ? date(co.createdOn) : 'en cours de constitution'],
        ['Gérance', co.manager?.trim() ?? ''],
        ['Associés', co.partners?.trim() ?? ''],
        ['Objet', co.activity?.trim() || 'Acquisition, gestion et location de biens immobiliers'],
      ]),
      ...(co.partnersDetail?.trim() ? [{ t: 'p', text: `Situation des associés : ${co.partnersDetail.trim()}` } as PdfBlock] : []),
      { t: 'p', text: 'Dans une société civile, chaque associé répond des dettes sociales sur ses biens personnels, à proportion de sa part du capital (article 1857 du Code civil). La caution personnelle ci-après engage en outre la caution sur la totalité du prêt.' } as PdfBlock,
    ] };
    const guaranteeSection: PdfSection = { title: 'Garanties proposées', blocks: [
      { t: 'list', items: [
        `Caution personnelle et solidaire${b.names ? ` de ${b.names}` : ' du ou des associés'}, à hauteur du prêt${couple ? ' (avec l’accord du conjoint)' : ''}.`,
        ...(co.guarantees ?? []).map((g) => `${GUARANTEE_LABELS[g]}.`),
        ...(co.blockedAccount ? ['Blocage des comptes courants d’associés pendant toute la durée du prêt.'] : []),
      ] } as PdfBlock,
    ] };
    sections = [strengthsSection, cashflowSection, companySection, propertySection, financingSection, loanSection, guaranteeSection, personSection, patrimonySection, yieldSection, docsSection, scheduleSection, warning];
  } else {
    sections = [strengthsSection, personSection, patrimonySection, propertySection, financingSection, loanSection, yieldSection, docsSection, scheduleSection, warning];
  }

  return {
    cover,
    title: `Dossier de financement${co ? ` — ${coName}` : ''} — ${p.title}`,
    subtitle: `Projet d’investissement locatif${where ? ` · ${where}` : ''} · établi le ${date(o.editedOn)}`,
    sections: sections.filter((x): x is PdfSection => !!x),
    footer: co ? `Dossier SCI à l’IS · simulation indicative Immo-Zen, IS estimé` : 'Dossier particulier · simulation indicative Immo-Zen, hors fiscalité',
  };
}
