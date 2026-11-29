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

/** Part des loyers retenue dans les revenus, pratique bancaire courante (modifiable : 60 à 100 % selon les banques). */
export const RENT_WEIGHT = 0.7;
/** Part des loyers retenue pour cet emprunteur (fraction), bornée entre 0 et 100 %. */
export const rentWeightOf = (b: Pick<Borrower, 'rentWeight'>) => {
  const w = b.rentWeight;
  return w != null && Number.isFinite(w) && w >= 0 && w <= 100 ? w / 100 : RENT_WEIGHT;
};
/** Taux d'effort maximal recommandé par le Haut Conseil de stabilité financière, assurance comprise. */
export const HCSF_MAX = 35;

export interface DebtRatio { before: number | null; after: number; incomeRetained: number; debt: number; remainingLiving: number }

/** Taux d'endettement avant et après le projet (loyers comptés à 70 % par défaut). */
export function debtRatio(b: Borrower, newPayment: number, newRent: number): DebtRatio | null {
  if (!(b.income && b.income > 0)) return null;
  const loans = b.currentLoans ?? 0, rents = b.currentRents ?? 0;
  const w = rentWeightOf(b);
  const incomeBefore = b.income + w * rents;
  const incomeRetained = b.income + w * (rents + newRent);
  const debt = loans + newPayment;
  return {
    before: incomeBefore > 0 ? round2((loans / incomeBefore) * 100) : null,
    after: round2((debt / incomeRetained) * 100),
    incomeRetained: round2(incomeRetained),
    debt: round2(debt),
    remainingLiving: round2(incomeRetained - debt),
  };
}

const pctW = (b: Pick<Borrower, 'rentWeight'>) => `${String(Math.round(rentWeightOf(b) * 1000) / 10).replace('.', ',')} %`;
const kv = (rows: [string, string][]): PdfBlock => ({ t: 'kv', rows: rows.filter(([, v]) => v && v !== '—') });
const TYPE: Record<string, string> = { appartement: 'Appartement', maison: 'Maison', immeuble: 'Immeuble', local: 'Local', parking: 'Parking', terrain: 'Terrain' };

export interface Kpi { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' }
export interface DossierCover {
  label: string; title: string; subtitle: string; pitch: string[]; kpis: Kpi[];
  financing: { equity: number; loan: number };
  debt: { before: number | null; after: number; max: number } | null;
}
export interface BankDossier extends PdfDoc { cover: DossierCover }

/** Société emprunteuse (mode professionnel : SCI à l'IS, la personne physique se portant caution). */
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
}

export function bankDossierDoc(o: { property: DossierProperty; inputs: SimulationInputs; result: SimulationResult; borrower?: Borrower; editedOn: string; withSchedule?: boolean; patrimony?: PatrimonyLine[];
  /** Mode professionnel : la société emprunte, la personne (borrower) se porte caution ; pas de taux d'endettement, priorité au cash-flow. */
  company?: CompanyInfo; isOptions?: Partial<IsOptions> }): BankDossier {
  const { property: p, inputs: i, result: r, borrower: b = {} } = o;
  const co = o.company?.name?.trim() ? o.company : null;
  const isOpts = { ...IS_DEFAULTS, ...o.isOptions };
  const proj = co ? sciIsProjection(i, r, isOpts, Math.min(10, Math.max(1, i.loanYears || 10))) : [];
  const dscr = debtServiceCoverage(r);
  const breakEven = breakEvenOccupancy(r);
  const where = [p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const fees = r.financingFees;
  const taeg = r.loanAmount > 0 ? estimateTaeg({ amount: r.loanAmount, rate: i.interestRate, years: i.loanYears, insuranceRate: i.insuranceRate, fees }) : null;
  const ratio = co ? null : debtRatio(b, r.monthlyPaymentWithInsurance, r.monthlyRent);
  const sections: PdfSection[] = [];

  // 1. page de garde : le projet en bref et les chiffres clés
  const pitch = [
    `Acquisition ${p.property_type ? `d’un ${(TYPE[p.property_type] ?? p.property_type).toLowerCase()}` : 'd’un bien'}${p.rooms ? ` de ${p.rooms} pièce${p.rooms > 1 ? 's' : ''}` : ''}${i.surface ? ` (${String(i.surface).replace('.', ',')} m2)` : ''}${p.city ? ` à ${p.city}` : ''}${p.furnished ? ', destiné à la location meublée' : p.furnished === false ? ', destiné à la location nue' : ', destiné à la location'}.`,
    `Coût total du projet ${money(r.totalCost)}, financé par ${r.equity > 0 ? `un apport de ${money(r.equity)} et ` : ''}un prêt de ${money(r.loanAmount)} sur ${i.loanYears} ans.`,
    ...(co ? [
      `Emprunteur : ${co.form?.trim() || 'SCI'} ${co.name.trim()}, soumise à l’impôt sur les sociétés${b.names ? ` ; ${b.names} se porte${/ et /.test(b.names) ? 'nt' : ''} caution personnelle` : ''}.`,
      `${r.cashflowMonthlySteady >= 0 ? `Le projet s’autofinance et dégage ${money2(r.cashflowMonthlySteady)} de cash-flow mensuel avant impôt` : `Le projet demande un effort de ${money2(-r.cashflowMonthlySteady)} par mois avant impôt`}${dscr ? `, avec un taux de couverture de la dette de ${String(dscr).replace('.', ',')}` : ''}${proj.length ? `. Cash-flow cumulé après impôt sur ${proj.length} ans : ${money(round2(proj.reduce((s2, y) => s2 + y.cashflowAfterTax, 0)))}` : ''}.`,
    ] : []),
    ...(o.patrimony?.length ? (() => { const t = patrimonyTotals(o.patrimony); return [`Patrimoine immobilier actuel : ${t.count} bien${t.count > 1 ? 's' : ''} estimé${t.count > 1 ? 's' : ''} ${money(t.value)}, dont ${money(t.remaining)} de capital restant dû, soit ${money(t.net)} de patrimoine net.`]; })() : []),
    ...(b.presentation?.trim() ? [b.presentation.trim()] : []),
  ];
  const cf = r.cashflowMonthlySteady;
  const kpis: Kpi[] = [
    { label: 'Coût total du projet', value: money(r.totalCost), sub: 'frais et travaux compris' },
    { label: 'Montant emprunté', value: money(r.loanAmount), sub: `sur ${i.loanYears} ans à ${pct(i.interestRate)}` },
    { label: 'Apport personnel', value: money(r.equity), sub: r.totalCost > 0 ? `${pct(round2((r.equity / r.totalCost) * 100))} du projet` : undefined },
    { label: 'Mensualité', value: money2(r.monthlyPaymentWithInsurance), sub: 'assurance comprise' },
    { label: 'Loyer mensuel', value: money2(r.monthlyRent), sub: 'hors charges' },
    { label: 'Cash-flow mensuel', value: money2(cf), sub: 'avant impôt', tone: cf >= 0 ? 'pos' : 'neg' },
    { label: 'Rendement brut', value: pct(r.grossYield) },
    { label: 'Rendement net de charges', value: pct(r.netYield) },
    co ? { label: 'Couverture de la dette', value: dscr == null ? '—' : String(dscr).replace('.', ','), sub: 'revenu net / annuité de crédit', tone: dscr != null && dscr >= 1 ? 'pos' : 'neg' }
    : ratio ? { label: 'Endettement après projet', value: pct(ratio.after), sub: `plafond recommandé ${HCSF_MAX} %`, tone: ratio.after > HCSF_MAX ? 'neg' : 'pos' }
      : { label: 'Coût total du crédit', value: money(r.financingCost), sub: 'intérêts, assurance, frais' },
  ];
  // mode société : le cash-flow après IS remplace le rendement net (9 chiffres clés, une page de garde)
  if (co && proj[0]) kpis.splice(kpis.findIndex((k) => k.label === 'Rendement net de charges'), 1, { label: 'Cash-flow après IS', value: money2(round2(proj[0].cashflowAfterTax / 12)), sub: 'par mois, année 1', tone: proj[0].cashflowAfterTax >= 0 ? 'pos' : 'neg' });
  const cover: DossierCover = {
    label: co ? `Dossier de financement · ${co.form?.trim() || 'SCI'} à l’IS` : 'Dossier de financement', title: p.title,
    subtitle: [where, co ? `Emprunteur : ${co.form?.trim() || 'SCI'} ${co.name.trim()}${b.names ? ` · caution : ${b.names}` : ''}` : '', `Projet d’investissement locatif · établi le ${date(o.editedOn)}`].filter(Boolean).join('\n'),
    pitch, kpis, financing: { equity: r.equity, loan: r.loanAmount },
    debt: ratio ? { before: ratio.before, after: ratio.after, max: HCSF_MAX } : null,
  };

  // 2 (mode société). cash-flow prévisionnel en tête, puis la société emprunteuse
  if (co) {
    const cum = (k: 'cashflowBeforeTax' | 'cashflowAfterTax') => money(round2(proj.reduce((s2, y) => s2 + y[k], 0)));
    sections.push({ title: 'Cash-flow prévisionnel de la société', blocks: [
      { t: 'p', text: `Le crédit est remboursé par les loyers encaissés par la société. Le tableau suit chaque année les loyers, les charges, le crédit et l’impôt sur les sociétés, jusqu’au cash-flow disponible.` },
      { t: 'table', head: ['Année', 'Loyers', 'Charges', 'Crédit', 'Cash-flow avant IS', 'IS', 'Cash-flow après IS'], widths: [0.7, 1.2, 1.1, 1.2, 1.4, 1, 1.4], align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'], total: true,
        rows: [...proj.map((y) => [String(y.year), money(y.rent), money(-y.charges), money(-(y.interest + y.principal + y.insurance)), money(y.cashflowBeforeTax), y.tax ? money(-y.tax) : money(0), money(y.cashflowAfterTax)]),
          [`Cumul ${proj.length} ans`, money(round2(proj.reduce((s2, y) => s2 + y.rent, 0))), money(-round2(proj.reduce((s2, y) => s2 + y.charges, 0))), money(-round2(proj.reduce((s2, y) => s2 + y.interest + y.principal + y.insurance, 0))), cum('cashflowBeforeTax'), money(proj.some((y) => y.tax) ? -round2(proj.reduce((s2, y) => s2 + y.tax, 0)) : 0), cum('cashflowAfterTax')]] } as PdfBlock,
      kv([
        ['Cash-flow mensuel avant impôt', money2(r.cashflowMonthlySteady)],
        ['Cash-flow mensuel après IS (année 1)', proj[0] ? money2(round2(proj[0].cashflowAfterTax / 12)) : ''],
        ['Taux de couverture de la dette', dscr == null ? '' : `${String(dscr).replace('.', ',')} (revenu net d’exploitation ${money(r.annualNetOperatingIncome)} / annuité ${money(round2(r.monthlyPaymentWithInsurance * 12))})`],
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
    ] });
    sections.push({ title: 'Société emprunteuse', blocks: [
      kv([
        ['Dénomination', `${co.form?.trim() || 'SCI'} ${co.name.trim()}`],
        ['Régime fiscal', 'Impôt sur les sociétés'],
        ['Capital social', co.capital ? money(co.capital) : ''],
        ['SIREN', co.siren?.trim() ?? ''],
        ['Siège social', co.address?.trim() ?? ''],
        ['Date de création', co.createdOn ? date(co.createdOn) : 'en cours de constitution'],
        ['Gérance', co.manager?.trim() ?? ''],
        ['Associés', co.partners?.trim() ?? ''],
        ['Objet', co.activity?.trim() || 'Acquisition, gestion et location de biens immobiliers'],
      ]),
    ] });
  }

  // 2. emprunteur (ou caution personnelle en mode société)
  if (b.names || b.situation || ratio || b.people?.length) {
    sections.push({ title: co ? 'Caution personnelle' : b.people && b.people.length > 1 ? 'Emprunteurs' : 'Emprunteur', blocks: [
      ...(co ? [{ t: 'p', text: `${b.names || 'La personne ci-dessous'} se porte${b.names && / et /.test(b.names) ? 'nt' : ''} caution personnelle et solidaire du prêt accordé à la société. Revenus, patrimoine et engagements en cours :` } as PdfBlock] : []),
      ...(b.people?.length ? [{ t: 'table', head: ['Emprunteur', 'Âge', 'Profession', 'Contrat, ancienneté', 'Revenus nets / mois'], widths: [1.8, 0.6, 2, 2, 1.3], align: ['l', 'r', 'l', 'l', 'r'],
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
      ...(ratio ? [
        { t: 'table', head: ['Endettement', 'Avant le projet', 'Après le projet'], widths: [3, 1.5, 1.5], align: ['l', 'r', 'r'], rows: [
          ['Mensualités de crédit', money(b.currentLoans ?? 0), money(ratio.debt)],
          [`Revenus retenus (loyers à ${pctW(b)})`, money((b.income ?? 0) + rentWeightOf(b) * (b.currentRents ?? 0)), money(ratio.incomeRetained)],
          ['Taux d’endettement', ratio.before == null ? '—' : pct(ratio.before), pct(ratio.after)],
          ['Reste à vivre mensuel', money((b.income ?? 0) + rentWeightOf(b) * (b.currentRents ?? 0) - (b.currentLoans ?? 0)), money(ratio.remainingLiving)],
        ] } as PdfBlock,
        { t: 'p', text: `Méthode des banques : loyers retenus à ${pctW(b)}${rentWeightOf(b) !== RENT_WEIGHT ? ` (pratique courante : ${RENT_WEIGHT * 100} %)` : ''}, mensualités assurance comprise. Plafond recommandé par le Haut Conseil de stabilité financière : ${HCSF_MAX} %${ratio.after > HCSF_MAX ? ' (dépassé : la banque peut accorder une dérogation, dans la limite de 20 % de sa production)' : ''}.` } as PdfBlock,
      ] : []),
    ] });
  }

  // 2 bis. bilan patrimonial immobilier : biens détenus, valeur estimée (médiane), capital restant dû, patrimoine net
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
    sections.push({ title: co ? 'Bilan patrimonial immobilier de la caution' : 'Bilan patrimonial immobilier', blocks: [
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
    ] });
  }

  // 3. le bien
  sections.push({ title: 'Le bien', blocks: [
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
  ] });

  // 4. plan de financement
  const uses: [string, number][] = [
    ['Prix net vendeur', r.netPrice], ['Frais d’agence', r.agencyFees], ['Frais de notaire', r.notaryFees],
    ['Travaux', i.works], ['Mobilier', i.furniture], ['Frais de garantie', i.guaranteeFees], ['Frais de dossier', i.dossierFees],
  ];
  const usesRows = uses.filter(([, v]) => v > 0);
  sections.push({ title: 'Plan de financement', blocks: [
    { t: 'table', head: ['Emplois', 'Montant'], widths: [4, 1.6], align: ['l', 'r'], total: true, rows: [...usesRows.map(([l, v]) => [l, money(v)]), ['Coût total du projet', money(r.totalCost)]] },
    { t: 'table', head: ['Ressources', 'Montant'], widths: [4, 1.6], align: ['l', 'r'], total: true, rows: [
      ['Apport personnel', money(r.equity)], ['Prêt immobilier demandé', money(r.loanAmount)], ['Total des ressources', money(round2(r.equity + r.loanAmount))],
    ] },
    ...(r.totalCost > 0 ? [{ t: 'p', text: `Apport : ${pct(round2((r.equity / r.totalCost) * 100))} du coût total${r.equity >= r.notaryFees + fees ? ', couvrant les frais de notaire et de garantie' : ''}.` } as PdfBlock] : []),
  ] });

  // 5. prêt demandé
  sections.push({ title: 'Prêt demandé', blocks: [
    kv([
      ['Montant', money(r.loanAmount)],
      ['Durée', `${i.loanYears} ans (${r.months} mois)`],
      ['Taux nominal', pct(i.interestRate)],
      ['Assurance emprunteur', `${pct(i.insuranceRate)} du capital par an, soit ${money2(r.monthlyInsurance)} par mois`],
      ...(i.deferralMonths > 0 && i.deferralType !== 'aucun' ? [['Différé', `${i.deferralMonths} mois, ${i.deferralType === 'total' ? 'total' : 'partiel'}`] as [string, string]] : []),
      ['Mensualité hors assurance', money2(r.monthlyPayment)],
      ['Mensualité assurance comprise', money2(r.monthlyPaymentWithInsurance)],
      ['Coût total du crédit (intérêts, assurance, frais)', money(r.financingCost)],
      ...(taeg != null ? [['TAEG estimé', `${pct(taeg)} (estimation, hors différé ; seul le TAEG de l’offre de prêt fait foi)`] as [string, string]] : []),
      ['Emprunteur', i.borrower === 'personne_morale' ? 'personne morale (société)' : 'particulier'],
    ]),
  ] });

  // 6. rentabilité
  sections.push({ title: 'Rentabilité locative (année pleine, avant impôt)', blocks: [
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
  ] });

  // 7. tableau d'amortissement
  if (o.withSchedule !== false && r.years.length) {
    sections.push({ title: 'Tableau d’amortissement annuel', newPage: true, blocks: [
      { t: 'table', head: ['Année', 'Échéances', 'Intérêts', 'Capital', 'Assurance', 'Capital restant dû'], widths: [0.8, 1.3, 1.3, 1.3, 1.1, 1.5], align: ['l', 'r', 'r', 'r', 'r', 'r'],
        rows: r.years.map((y) => [String(y.year), money(y.payments), money(y.interest), money(y.principal), money(y.insurance), money(y.balance)]) },
    ] });
  }

  sections.push({ title: 'Avertissement', blocks: [{ t: 'p', text: (co ? 'Simulation indicative établie avec Immo-Zen à partir des hypothèses saisies ; l’impôt sur les sociétés est une estimation simplifiée.' : 'Simulation indicative établie avec Immo-Zen à partir des hypothèses saisies par l’emprunteur, hors fiscalité.') + ' Ce document n’est ni une offre de prêt ni un conseil en financement : seules l’offre de prêt et la fiche d’information standardisée de la banque font foi.' }] });

  return {
    cover,
    title: `Dossier de financement${co ? ` — ${co.form?.trim() || 'SCI'} ${co.name.trim()}` : ''} — ${p.title}`,
    subtitle: `Projet d’investissement locatif${where ? ` · ${where}` : ''} · établi le ${date(o.editedOn)}`,
    sections,
    footer: co ? 'Simulation indicative Immo-Zen, IS estimé' : 'Simulation indicative Immo-Zen, hors fiscalité',
  };
}
