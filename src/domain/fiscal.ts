/**
 * Déclaration fiscale annuelle (revenus de l'année N déclarés en N+1), par régime renseigné sur chaque bien.
 *
 * Sources : formulaire 2044 (édition 2026, revenus 2025), 2042 cases 4BA à 4BE, 2042-C-PRO (édition 2026 : cases 5NI, 5NG, 5NH
 * au micro-BIC, 5NA et 5NY au réel ; édition 2025 : 5ND et 5NG), liasse 2031 et 2033-B (lignes 218 à 354).
 * Principe de caisse : recettes encaissées et dépenses payées pendant l'année civile.
 * Aide au remplissage : ne vaut ni attestation ni conseil fiscal. Les montants sont à vérifier avec les notices.
 */
import type { Allocation, Entity, EntityMember, Expense, ExpenseCategory, Lease, MeubleKind, Payment, Property, RentCharge, TaxPropertyInputs, TaxRegime } from '../data/types.ts';
import { isIncome } from './rental.ts';
import { isCoveredIncome, leaseIncomeIndex } from './incomeOverlap.ts';
import { amortize, round2 } from './simulator.ts';
import { loanInfo } from './property.ts';
import { scheduleRemaining, scheduleYear } from './loanSchedule.ts';

export const MICRO_FONCIER_LIMIT = 15000;
export const MICRO_BIC_LIMIT = 77700;

export const MEUBLE_KIND_LABELS: Record<MeubleKind, string> = {
  longue_duree: 'Location meublée classique (longue durée, étudiant, bail mobilité)',
  tourisme_classe: 'Meublé de tourisme classé',
  chambre_hotes: 'Chambre d’hôtes',
  tourisme_non_classe: 'Meublé de tourisme non classé',
};
export interface MicroBicRule { box: string; label: string; rate: number; limit: number }
/**
 * Case de la 2042-C-PRO, abattement et plafond du micro-BIC selon la nature de la location et l'année des revenus.
 * Revenus 2025 et suivants (loi n° 2024-1039 du 19 novembre 2024) : 50 % jusqu'à 77 700 € (5NI longue durée, 5NG classé
 * ou chambre d'hôtes), 30 % jusqu'à 15 000 € (5NH non classé). Revenus 2024 : 5ND (50 %, 77 700 €) et 5NG (71 %, 188 700 €).
 */
export function microBicRule(kind: MeubleKind, year: number): MicroBicRule {
  const classe = kind === 'tourisme_classe' || kind === 'chambre_hotes';
  if (year >= 2025) {
    if (classe) return { box: '5NG', label: 'Meublés de tourisme classés et chambres d’hôtes', rate: 0.5, limit: 77700 };
    if (kind === 'tourisme_non_classe') return { box: '5NH', label: 'Meublés de tourisme non classés', rate: 0.3, limit: 15000 };
    return { box: '5NI', label: 'Autres locations meublées non professionnelles', rate: 0.5, limit: 77700 };
  }
  if (classe) return { box: '5NG', label: 'Meublés de tourisme classés et chambres d’hôtes', rate: 0.71, limit: 188700 };
  return { box: '5ND', label: 'Locations meublées non professionnelles', rate: 0.5, limit: 77700 };
}
export interface MicroBicLine extends MicroBicRule { amount: number; taxable: number; properties: string[] }
export const FONCIER_DEFICIT_LIMIT = 10700;
export const FORFAIT_222 = 20;
export const DEFAULT_TAX_INPUTS: Required<Pick<TaxPropertyInputs, 'land_pct' | 'building_years' | 'furniture_years' | 'works_years'>> = {
  // valeurs usuelles des liasses LMNP (decla.fr) : terrain 20 %, construction et frais 25 ans, meubles et travaux 10 ans
  land_pct: 20, building_years: 25, furniture_years: 10, works_years: 10,
};

export interface FiscalData {
  properties: Property[];
  leases: Lease[];
  charges: RentCharge[];
  payments: Payment[];
  allocations: Allocation[];
  expenses: Expense[];
  /** Structures de détention : les biens d'une SCI à l'IR sortent de la déclaration du foyer (2072 de la société). */
  entities?: Entity[];
}

/** Montants de l'année pour un bien (avant application d'un régime). */
export interface YearAmounts {
  /** Loyers hors charges encaissés (paiements des baux, au prorata loyer / charges de chaque échéance). */
  rentsHC: number;
  /** Provisions et forfaits de charges encaissés. */
  chargesCollected: number;
  /** Paiements non affectés à une échéance (avances), comptés en loyers. */
  advances: number;
  /** Recettes importées (catégorie Loyer), déjà comprises dans rentsHC / chargesCollected. */
  importedIncome: number;
  otherIncome: number;
  byCategory: Partial<Record<ExpenseCategory, number>>;
  /** Mêmes montants hors dépenses amortissables (LMNP réel : elles sont amorties, pas déduites). */
  byCategoryCurrent: Partial<Record<ExpenseCategory, number>>;
  /** Part récupérable de la taxe foncière (ordures ménagères), non déductible au foncier. */
  teom: number;
  /** Intérêts et assurance du crédit retenus : saisie de l'année, sinon dépenses « Intérêts » / « Assurance de prêt », sinon tableau importé, sinon échéancier calculé. */
  interest: number;
  interestSource: LoanSource;
  loanInsurance: number;
  loanInsuranceSource: LoanSource;
  /** Montants pré-calculés, avant la saisie de l'année (proposés dans la déclaration). */
  interestComputed: number;
  interestComputedSource: LoanSource;
  loanInsuranceComputed: number;
  loanInsuranceComputedSource: LoanSource;
  /** Mensualités saisies en catégorie « Crédit » (trésorerie, non déductibles en tant que telles). */
  repayments: number;
  warnings: string[];
}

export type LoanSource = 'saisie' | 'depenses' | 'tableau' | 'credit' | 'aucun';
export const LOAN_SOURCE_LABELS: Record<LoanSource, string> = {
  saisie: 'montant saisi', depenses: 'dépenses de l’année', tableau: 'tableau d’amortissement importé', credit: 'échéancier calculé d’après le crédit du bien', aucun: 'aucun crédit renseigné',
};

const inYear = (d: string | null | undefined, y: number) => !!d && d.startsWith(String(y));
const sum = (xs: number[]) => round2(xs.reduce((a, b) => a + b, 0));

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Mouvements réels de l'année (loyers encaissés ou dépenses payées), hors échéancier de crédit. */
const hasMovements = (a: YearAmounts) => a.rentsHC + a.chargesCollected > 0 || Object.keys(a.byCategory).length > 0;

/** Le bien n'est pas encore détenu cette année-là (année antérieure à son acquisition). */
export const beforeAcquisition = (p: Property, year: number) => !!p.acquired_at && Number(p.acquired_at.slice(0, 4)) > year;

/**
 * Intérêts et assurance d'emprunt échus dans l'année : tableau d'amortissement importé s'il couvre l'année,
 * sinon échéancier calculé d'après le crédit saisi sur le bien. Rien avant l'année d'acquisition.
 */
export function loanYear(p: Property, year: number): { interest: number; insurance: number; principal: number; months: number; source: 'tableau' | 'credit' } | null {
  if (beforeAcquisition(p, year)) return null;
  const imported = scheduleYear(p.loan_schedule, year);
  if (imported) return { interest: imported.interest, insurance: imported.insurance, principal: imported.principal, months: imported.count, source: 'tableau' };
  if (p.loan_schedule?.rows.length) {
    // tableau importé ne couvrant pas l'année : avant la première échéance ou après la dernière, rien n'est dû
    const first = p.loan_schedule.rows[0]!.date.slice(0, 4), last = p.loan_schedule.rows.at(-1)!.date.slice(0, 4);
    if (String(year) < first || String(year) > last) return null;
  }
  const amount = p.loan_amount ?? 0;
  const months = Math.round((p.loan_years ?? 0) * 12);
  if (amount <= 0 || months <= 0 || !p.loan_start_date) return null;
  const rows = amortize(amount, p.loan_rate ?? 0, months, 0);
  let interest = 0, principal = 0, n = 0;
  rows.forEach((r, i) => {
    if (inYear(addMonths(p.loan_start_date!, i), year)) { interest += r.interest; principal += r.principal; n++; }
  });
  if (!n) return null;
  return { interest: round2(interest), principal: round2(principal), insurance: round2((p.loan_insurance_monthly ?? 0) * n), months: n, source: 'credit' };
}

export function yearAmounts(p: Property, year: number, d: FiscalData, inputs: TaxPropertyInputs = {}): YearAmounts {
  const warnings: string[] = [];
  const leaseIds = new Set(d.leases.filter((l) => l.property_id === p.id).map((l) => l.id));
  const charges = new Map(d.charges.filter((c) => leaseIds.has(c.lease_id)).map((c) => [c.id, c]));
  let rentsHC = 0, chargesCollected = 0, advances = 0;
  for (const pay of d.payments.filter((x) => leaseIds.has(x.lease_id) && inYear(x.paid_on, year))) {
    const allocs = d.allocations.filter((a) => a.payment_id === pay.id);
    for (const a of allocs) {
      const c = charges.get(a.charge_id);
      const total = c ? c.rent_amount + c.charges_amount : 0;
      // reste dû reporté d'un mois précédent : réparti comme le loyer et les charges du bail
      const l = c?.kind === 'report' ? d.leases.find((x) => x.id === c.lease_id) : undefined;
      const share = l && l.rent_hc + l.charges_amount > 0 ? l.rent_hc / (l.rent_hc + l.charges_amount) : c && total > 0 ? c.rent_amount / total : 1;
      rentsHC += a.amount * share;
      chargesCollected += a.amount * (1 - share);
    }
    advances += pay.amount - allocs.reduce((s, a) => s + a.amount, 0);
  }
  if (advances > 0.005) warnings.push(`Paiements non affectés à une échéance (${round2(advances)} €) comptés en loyers de l'année.`);
  rentsHC += Math.max(0, advances);

  const exp = d.expenses.filter((e) => e.property_id === p.id && e.payment_status === 'paye' && inYear(e.paid_on ?? e.expense_date, year));
  // recettes de relevé déjà saisies en paiements sur le bail : comptées une seule fois (ANO-013)
  const incomeIdx = leaseIncomeIndex(d.leases.filter((l) => l.property_id === p.id), d.payments);
  const allIncome = exp.filter(isIncome);
  const income = allIncome.filter((e) => !isCoveredIncome(e, incomeIdx));
  const coveredIncome = sum(allIncome.filter((e) => !income.includes(e)).map((e) => e.amount));
  if (coveredIncome > 0) warnings.push(`Recettes importées d’un relevé déjà saisies en paiements sur le bail (${coveredIncome} €) : comptées une seule fois, depuis Loyers et paiements.`);
  const importedIncome = sum(income.map((e) => e.amount));
  if (importedIncome > 0) {
    // une recette de relevé est un loyer charges comprises : répartition selon le loyer et la provision du bien
    const rent = p.estimated_rent ?? 0, prov = p.charges_provision ?? 0;
    const share = rent > 0 && prov > 0 ? rent / (rent + prov) : 1;
    rentsHC += importedIncome * share;
    chargesCollected += importedIncome * (1 - share);
    if (share === 1 && prov === 0 && !(rent > 0)) warnings.push('Loyers importés comptés en totalité hors charges : renseignez le loyer et la provision du bien pour en séparer les charges.');
  }

  const byCategory: Partial<Record<ExpenseCategory, number>> = {};
  const byCategoryCurrent: Partial<Record<ExpenseCategory, number>> = {};
  let teom = 0;
  for (const e of exp.filter((x) => !isIncome(x))) {
    byCategory[e.category] = round2((byCategory[e.category] ?? 0) + e.amount);
    if (!isDepreciable(e)) byCategoryCurrent[e.category] = round2((byCategoryCurrent[e.category] ?? 0) + e.amount);
    if (e.category === 'taxe_fonciere') teom += e.recoverable_amount;
  }

  const loan = loanYear(p, year);
  const interestExp = (byCategory.interets ?? 0);
  const insuranceExp = (byCategory.assurance_credit ?? 0);
  const interestComputed = interestExp > 0 ? interestExp : loan?.interest ?? 0;
  const interestComputedSource: LoanSource = interestExp > 0 ? 'depenses' : loan ? loan.source : 'aucun';
  const loanInsuranceComputed = insuranceExp > 0 ? insuranceExp : loan?.insurance ?? 0;
  const loanInsuranceComputedSource: LoanSource = insuranceExp > 0 ? 'depenses' : loan && loan.insurance > 0 ? loan.source : 'aucun';
  const typedInterest = inputs.loan_interest, typedInsurance = inputs.loan_insurance;
  const interest = typedInterest != null ? typedInterest : interestComputed;
  const loanInsurance = typedInsurance != null ? typedInsurance : loanInsuranceComputed;
  const repayments = byCategory.credit ?? 0;
  if (repayments > 0 && !loan && interestExp === 0 && typedInterest == null) warnings.push('Mensualités de crédit importées sans crédit renseigné sur le bien : les intérêts déductibles ne peuvent pas être isolés (Mes biens → Modifier → Crédit).');
  if (loan?.source === 'credit' && repayments > 0 && Math.abs(repayments - (loan.interest + loan.principal + loan.insurance)) > Math.max(50, repayments * 0.05))
    warnings.push(`Mensualités du relevé (${round2(repayments)} €) différentes du crédit renseigné (${round2(loan.interest + loan.principal + loan.insurance)} €) : vérifiez le crédit du bien, ou importez le tableau d’amortissement de la banque.`);

  return {
    rentsHC: round2(rentsHC), chargesCollected: round2(chargesCollected), advances: round2(Math.max(0, advances)), importedIncome,
    otherIncome: round2(inputs.other_income ?? 0), byCategory, byCategoryCurrent, teom: round2(teom),
    interest: round2(interest), interestSource: typedInterest != null ? 'saisie' : interestComputedSource,
    loanInsurance: round2(loanInsurance), loanInsuranceSource: typedInsurance != null ? 'saisie' : loanInsuranceComputedSource,
    interestComputed: round2(interestComputed), interestComputedSource, loanInsuranceComputed: round2(loanInsuranceComputed), loanInsuranceComputedSource,
    repayments, warnings,
  };
}

const cat = (a: YearAmounts, ...cs: ExpenseCategory[]) => sum(cs.map((c) => a.byCategory[c] ?? 0));
const catCur = (a: YearAmounts, ...cs: ExpenseCategory[]) => sum(cs.map((c) => a.byCategoryCurrent[c] ?? 0));

// ---------------------------------------------------------------- location nue au réel (2044)

export interface Line2044 { code: string; label: string; amount: number }
export interface Foncier2044 {
  propertyId: string;
  lines: Line2044[];
  r215: number; r240: number; r250: number; r263: number;
  notDeductible: { label: string; amount: number }[];
}

export function foncier2044(p: Property, a: YearAmounts, inputs: TaxPropertyInputs = {}): Foncier2044 {
  const l211 = a.rentsHC;
  const l213 = a.otherIncome;
  const l215 = round2(l211 + l213);
  const l221 = cat(a, 'gestion');
  const l222 = l211 > 0 ? FORFAIT_222 : 0;
  const l223 = cat(a, 'assurance');
  const l224 = cat(a, 'entretien', 'entretien_amortissable', 'travaux');
  const l227 = round2(Math.max(0, cat(a, 'taxe_fonciere') - a.teom));
  const l229 = cat(a, 'copropriete');
  const l230 = round2(inputs.regularisation ?? 0);
  const l240 = round2(l221 + l222 + l223 + l224 + l227 + l229 - l230);
  const l250 = round2(a.interest + a.loanInsurance + cat(a, 'frais_credit'));
  const l263 = round2(l215 - l240 - l250);
  return {
    propertyId: p.id,
    lines: [
      { code: '211', label: 'Loyers bruts encaissés (hors charges)', amount: l211 },
      { code: '213', label: 'Recettes brutes diverses', amount: l213 },
      { code: '215', label: 'Total des recettes', amount: l215 },
      { code: '221', label: 'Frais d’administration et de gestion', amount: l221 },
      { code: '222', label: 'Autres frais de gestion (20 € par local)', amount: l222 },
      { code: '223', label: 'Primes d’assurance', amount: l223 },
      { code: '224', label: 'Dépenses de réparation, d’entretien et d’amélioration', amount: l224 },
      { code: '227', label: 'Taxes foncières (hors ordures ménagères)', amount: l227 },
      { code: '229', label: 'Provisions pour charges de copropriété payées', amount: l229 },
      { code: '230', label: 'Régularisation des provisions déduites l’an dernier (à déduire)', amount: l230 },
      { code: '240', label: 'Total des frais et charges', amount: l240 },
      { code: '250', label: 'Intérêts d’emprunt, assurance et frais d’emprunt', amount: l250 },
      { code: '263', label: 'Bénéfice (+) ou déficit (−)', amount: l263 },
    ],
    r215: l215, r240: l240, r250: l250, r263: l263,
    notDeductible: [
      { label: 'Meubles (location nue)', amount: cat(a, 'mobilier') },
      { label: 'Frais bancaires (couverts par le forfait de la ligne 222)', amount: cat(a, 'frais_bancaires') },
      { label: 'Remboursement de capital et mensualités', amount: round2(cat(a, 'credit')) },
      { label: 'Autres dépenses non classées', amount: cat(a, 'autre') },
    ].filter((x) => x.amount > 0),
  };
}

/** Répartition du résultat foncier entre les cases 4BA, 4BB et 4BC (2044, lignes 420 à 442). */
export function foncierBoxes(list: Foncier2044[]) {
  const A = sum(list.map((x) => x.r215));
  const B = sum(list.map((x) => x.r240));
  const C = sum(list.map((x) => x.r250));
  const l420 = round2(A - B - C);
  if (l420 >= 0) return { l420, box4BA: l420, box4BB: 0, box4BC: 0, detail: [] as [string, number][] };
  if (C > A) {
    const l436 = round2(Math.min(B, FONCIER_DEFICIT_LIMIT));
    const l437 = round2(B - l436);
    const l438 = round2(C - A);
    return { l420, box4BA: 0, box4BB: round2(l437 + l438), box4BC: l436, detail: [['436', l436], ['437', l437], ['438', l438], ['439', round2(l437 + l438)]] as [string, number][] };
  }
  const deficit = -l420;
  const l441 = round2(Math.min(deficit, FONCIER_DEFICIT_LIMIT));
  return { l420, box4BA: 0, box4BB: round2(deficit - l441), box4BC: l441, detail: [['441', l441], ['442', round2(deficit - l441)]] as [string, number][] };
}

// ---------------------------------------------------------------- meublé au réel (LMNP)

export interface DepreciationItem { label: string; kind: 'bati' | 'frais' | 'meuble' | 'travaux'; expenseId?: string; base: number; years: number; start: string; amount: number; cumulated: number; remaining: number }
export interface ReelBic {
  propertyId: string;
  receipts: number;
  charges: { label: string; amount: number }[];
  chargesTotal: number;
  /** Charges financières (ligne 294) : intérêts d'emprunt, assurance emprunteur, frais de dossier et de garantie. */
  financial: { label: string; amount: number }[];
  interest: number;
  resultBeforeDepreciation: number;
  depreciation: DepreciationItem[];
  depreciationYear: number;
  deferredBefore: number;
  depreciationDeducted: number;
  deferredAfter: number;
  /** Suivi des amortissements excédentaires du bien : stock utilisé dans l'année, excédent de l'année ajouté au stock. */
  deferredUsed: number;
  deferredAdded: number;
  /** Part du bien dans le résultat fiscal de l'activité (5NA si positif, 5NY si négatif ; seule la somme se déclare). */
  box5NA: number;
  box5NY: number;
  warnings: string[];
}

function yearFraction(start: string, years: number, year: number): number {
  // part de l'année civile comprise dans [début, début + durée), au jour près (base : nombre de jours de l'année, 366 les années bissextiles, comme les liasses)
  const s = Date.parse(start + 'T00:00:00Z');
  const e = Date.parse(addMonths(start, Math.round(years * 12)) + 'T00:00:00Z');
  const ys = Date.UTC(year, 0, 1), ye = Date.UTC(year + 1, 0, 1);
  const days = Math.max(0, Math.min(e, ye) - Math.max(s, ys)) / 86400000;
  return Math.min(1, days / ((ye - ys) / 86400000));
}

/** Dépense amortissable : durée saisie sur la dépense, ou catégorie/nature d'immobilisation. */
export function isDepreciable(e: Expense): boolean {
  return (e.amortization_years ?? 0) > 0 || e.category === 'mobilier' || e.category === 'entretien_amortissable' || e.nature === 'immobilisation';
}
export function expenseYears(e: Expense, inputs: TaxPropertyInputs = {}): number {
  const prm = { ...DEFAULT_TAX_INPUTS, ...inputs };
  return e.amortization_years && e.amortization_years > 0 ? e.amortization_years : e.category === 'mobilier' ? prm.furniture_years : prm.works_years;
}

/** Dotation d'une année, cumul à la fin de l'année (plafonné à la base) et reste à amortir. */
function slice(base: number, years: number, start: string, year: number) {
  let cum = 0;
  for (let y = Number(start.slice(0, 4)); y <= year; y++) cum += base / years * yearFraction(start, years, y);
  const cumulated = round2(Math.min(base, cum));
  const before = round2(Math.min(base, cum - base / years * yearFraction(start, years, year)));
  return { amount: round2(cumulated - before), cumulated, remaining: round2(base - cumulated) };
}

/** Élément de la décomposition du coût d'acquisition (Mes biens). */
export interface AcquisitionComponent { label: string; kind: 'terrain' | 'bati' | 'frais' | 'meuble'; base: number; years: number | null }

/**
 * Composants amortissables du coût d'acquisition, d'après la décomposition saisie dans Mes biens :
 * terrain (non amortissable), construction, frais de notaire et d'agence (durée propre, sinon celle de la
 * construction, amortis en totalité), mobilier compris dans la vente. Null sans décomposition (prix absent).
 */
export function acquisitionComponents(p: Pick<Property, 'acquisition_breakdown'>, inputs: TaxPropertyInputs = {}): AcquisitionComponent[] | null {
  const b = p.acquisition_breakdown;
  if (!b?.price || b.price <= 0) return null;
  const prm = { ...DEFAULT_TAX_INPUTS, ...inputs };
  const furniture = round2(Math.min(b.furniture ?? 0, b.price));
  const realty = round2(b.price - furniture);
  const landPct = b.land_pct ?? prm.land_pct;
  const land = round2(realty * landPct / 100);
  const buildingYears = b.building_years || prm.building_years;
  const feesYears = b.fees_years || buildingYears;
  const out: AcquisitionComponent[] = [
    { label: 'Terrain', kind: 'terrain', base: land, years: null },
    { label: 'Construction', kind: 'bati', base: round2(realty - land), years: buildingYears },
  ];
  if (b.notary) out.push({ label: 'Frais de notaire', kind: 'frais', base: round2(b.notary), years: feesYears });
  if (b.agency) out.push({ label: 'Frais d’agence', kind: 'frais', base: round2(b.agency), years: feesYears });
  if (furniture) out.push({ label: 'Mobilier compris dans la vente', kind: 'meuble', base: furniture, years: b.furniture_years || prm.furniture_years });
  return out.filter((c) => c.base > 0);
}

/** Total de la décomposition (prix + frais), à comparer au coût d'acquisition. */
export const breakdownTotal = (p: Pick<Property, 'acquisition_breakdown'>) => {
  const b = p.acquisition_breakdown;
  return b?.price ? round2(b.price + (b.notary ?? 0) + (b.agency ?? 0)) : null;
};

/**
 * Amortissements d'un bien pour l'année : bâti (si demandé), meubles et travaux amortissables.
 * Durée de chaque dépense : celle saisie sur la dépense, sinon la durée par défaut de sa catégorie.
 */
export function depreciationItems(p: Property, year: number, d: FiscalData, inputs: TaxPropertyInputs, withBuilding = true): { items: DepreciationItem[]; warnings: string[] } {
  const prm = { ...DEFAULT_TAX_INPUTS, ...inputs };
  const items: DepreciationItem[] = [];
  const warnings: string[] = [];
  const components = withBuilding ? acquisitionComponents(p, inputs) : null;
  if (components) {
    // l'amortissement court à partir de la mise en location si elle est indiquée, sinon de l'acquisition
    const from = p.acquisition_breakdown?.start || p.acquired_at;
    if (!from) warnings.push('Date d’acquisition inconnue : amortissement du bien non calculé.');
    else for (const c of components) {
      if (c.kind === 'terrain' || !c.years) continue;
      items.push({ label: c.label, kind: c.kind, base: c.base, years: c.years, start: from, ...slice(c.base, c.years, from, year) });
    }
  } else if (withBuilding) {
    const base = inputs.depreciable_base ?? p.acquisition_cost ?? p.acquisition_snapshot?.results?.totalCost ?? null;
    if (!base) warnings.push('Coût d’acquisition inconnu : amortissement du bâti non calculé (renseignez-le dans Mes biens ou ci-dessous).');
    else if (!p.acquired_at) warnings.push('Date d’acquisition inconnue : amortissement du bâti non calculé.');
    else {
      const building = round2(base * (1 - prm.land_pct / 100));
      items.push({ label: `Bâti (${100 - prm.land_pct} % de ${round2(base)} €)`, kind: 'bati', base: building, years: prm.building_years, start: p.acquired_at, ...slice(building, prm.building_years, p.acquired_at, year) });
    }
  }
  for (const e of d.expenses.filter((x) => x.property_id === p.id && x.payment_status === 'paye' && isDepreciable(x))) {
    const start = e.paid_on ?? e.expense_date;
    if (start.slice(0, 4) > String(year)) continue;
    const years = expenseYears(e, inputs);
    items.push({ label: `${e.category === 'mobilier' ? 'Meuble' : 'Travaux'} : ${e.label || e.supplier || start}`, kind: e.category === 'mobilier' ? 'meuble' : 'travaux', expenseId: e.id,
      base: e.amount, years, start, ...slice(e.amount, years, start, year) });
  }
  return { items, warnings };
}

/** Résultat LMNP au réel d'un seul bien (activité réduite à ce bien). */
export function reelBic(p: Property, year: number, d: FiscalData, inputsByYear: (y: number) => TaxPropertyInputs): ReelBic {
  return reelBicActivity([p], year, d, (_pid, y) => inputsByYear(y))[0]!;
}

/** Répartit `total` au prorata de `weights` (arrondi au centime, le reste sur la dernière part non nulle). */
function prorata(total: number, weights: number[]): number[] {
  const w = sum(weights);
  if (!total || !w) return weights.map(() => 0);
  const out = weights.map((x) => round2(total * x / w));
  const last = weights.map((x, i) => (x ? i : -1)).filter((i) => i >= 0).pop()!;
  out[last] = round2(out[last]! + total - sum(out));
  return out;
}

/**
 * Résultat de l'activité de location meublée au réel (tous les meublés au réel du foyer), année par année.
 * L'amortissement ne peut ni créer ni augmenter un déficit (art. 39 C du CGI) : la limite s'apprécie sur
 * l'activité (résultat avant amortissements de tous les biens), comme dans la liasse 2031/2033.
 * Les dotations de l'année s'imputent d'abord, puis le stock reporté des années précédentes.
 * Suivi par bien : l'excédent de l'année est réparti au prorata des dotations, le stock utilisé au prorata
 * des stocks de début d'année. Un stock d'ouverture saisi (reprise d'une liasse déposée ailleurs) remplace le calcul.
 */
export function reelBicActivity(props: Property[], year: number, d: FiscalData, inputs: (propertyId: string, y: number) => TaxPropertyInputs): ReelBic[] {
  if (!props.length) return [];
  const first = Math.min(year, ...props.map((p) => Number((p.acquired_at ?? `${year}`).slice(0, 4))));
  const stock = new Map(props.map((p) => [p.id, 0]));
  let out: ReelBic[] = [];
  for (let y = first; y <= year; y++) {
    // un bien n'entre dans l'activité qu'à partir de son année d'acquisition (ou d'un premier mouvement réel)
    const active = props.filter((p) => !beforeAcquisition(p, y) || hasMovements(yearAmounts(p, y, d, inputs(p.id, y))));
    const rows = active.map((p) => {
      const inp = inputs(p.id, y);
      if (inp.deferred_opening !== undefined && inp.deferred_opening !== null) stock.set(p.id, round2(inp.deferred_opening));
      const a = yearAmounts(p, y, d, inp);
      const receipts = round2(a.rentsHC + a.chargesCollected + a.otherIncome);
      const charges = [
        { label: 'Charges de copropriété', amount: catCur(a, 'copropriete') },
        { label: 'Taxe foncière', amount: catCur(a, 'taxe_fonciere') },
        { label: 'Assurances', amount: catCur(a, 'assurance') },
        { label: 'Entretien et petits travaux', amount: catCur(a, 'entretien') },
        { label: 'Gestion locative', amount: catCur(a, 'gestion') },
        { label: 'Frais bancaires et comptabilité', amount: catCur(a, 'frais_bancaires') },
        { label: 'Autres charges', amount: catCur(a, 'autre') },
      ].filter((c) => c.amount > 0);
      const financial = [
        { label: 'Intérêts d’emprunt', amount: a.interest },
        { label: 'Assurance emprunteur', amount: a.loanInsurance },
        { label: 'Frais de dossier et de garantie', amount: catCur(a, 'frais_credit') },
      ].filter((c) => c.amount > 0);
      const chargesTotal = sum(charges.map((c) => c.amount));
      const interest = sum(financial.map((c) => c.amount));
      const r0 = round2(receipts - chargesTotal - interest);
      const dep = depreciationItems(p, y, d, inp);
      return { p, a, receipts, charges, chargesTotal, financial, interest, r0, dep, depYear: sum(dep.items.map((i) => i.amount)), before: stock.get(p.id)! };
    });
    if (!rows.length) { out = []; continue; }
    const R0 = sum(rows.map((r) => r.r0));
    const depTotal = sum(rows.map((r) => r.depYear));
    const stockBefore = sum(rows.map((r) => r.before));
    const room = Math.max(0, R0);
    const fromYear = round2(Math.min(depTotal, room));
    const used = round2(Math.min(stockBefore, room - fromYear));
    const excess = prorata(round2(depTotal - fromYear), rows.map((r) => r.depYear));
    const usedBy = prorata(used, rows.map((r) => r.before));
    out = rows.map((r, i) => {
      const deducted = round2(r.depYear - excess[i]! + usedBy[i]!);
      const after = round2(r.before - usedBy[i]! + excess[i]!);
      stock.set(r.p.id, after);
      const fiscal = round2(r.r0 - deducted);
      return {
        propertyId: r.p.id, receipts: r.receipts, charges: r.charges, chargesTotal: r.chargesTotal, financial: r.financial, interest: r.interest, resultBeforeDepreciation: r.r0,
        depreciation: r.dep.items, depreciationYear: r.depYear, deferredBefore: r.before, depreciationDeducted: deducted, deferredAfter: after,
        deferredUsed: usedBy[i]!, deferredAdded: excess[i]!,
        box5NA: fiscal > 0 ? fiscal : 0, box5NY: fiscal < 0 ? -fiscal : 0,
        warnings: [...r.a.warnings, ...r.dep.warnings],
      };
    });
  }
  return out;
}

// ---------------------------------------------------------------- emprunts au bilan

export interface LoanBalance {
  /** Capital restant dû au 31/12 retenu (banque si saisi, sinon tableau importé, sinon calcul). */
  remaining: number;
  /** Part remboursable au-delà d'un an. */
  beyondOneYear: number;
  computed: number;
  source: 'banque' | 'tableau' | 'calcul' | 'aucun';
  /** Écart entre le montant de la banque et le calcul (positif : la banque indique plus). */
  gap: number;
}

/**
 * Capital restant dû d'un bien au 31/12 : celui du tableau de la banque s'il est saisi, sinon calculé d'après le
 * crédit du bien. La part à plus d'un an retranche le capital des 12 prochaines échéances calculées.
 */
export function loanBalance(p: Property, year: number, inputs: TaxPropertyInputs = {}): LoanBalance {
  const fromTable = scheduleRemaining(p.loan_schedule, year);
  const computed = fromTable ?? loanInfo(p, `${year}-12-31`)?.remaining ?? 0;
  const next = scheduleRemaining(p.loan_schedule, year + 1) ?? loanInfo(p, `${year + 1}-12-31`)?.remaining ?? 0;
  const bank = inputs.loan_remaining_bank;
  if (bank != null && bank >= 0) {
    const nextPrincipal = Math.max(0, computed - next);
    return { remaining: round2(bank), beyondOneYear: round2(Math.max(0, bank - nextPrincipal)), computed, source: 'banque', gap: round2(bank - computed) };
  }
  return { remaining: computed, beyondOneYear: next, computed, source: fromTable != null ? 'tableau' : computed > 0 ? 'calcul' : 'aucun', gap: 0 };
}

// ---------------------------------------------------------------- liasse LMNP (2031, 2033-B)

export interface Liasse2033B {
  lines: { code: string; label: string; amount: number }[];
  /** Imputation des amortissements différés des années précédentes (art. 39 C du CGI). */
  deferredUsed: number;
  fiscalResult: number;
  /** Immobilisations (2033-C) : valeurs brutes et amortissements cumulés en fin d'exercice. */
  assets: { propertyId?: string; label: string; gross: number; cumulated: number; kind: DepreciationItem['kind'] | 'terrain'; start: string; dotation: number; years?: number | null }[];
  /** Emprunts (bilan 2033-A) : capital restant dû en fin d'exercice et part à plus d'un an. */
  loans: { remaining: number; beyondOneYear: number };
  /** Amortissements différés restant à imputer en fin d'exercice. */
  deferredAfter: number;
}

/** Compte de résultat simplifié (2033-B) de l'activité de location meublée au réel : tous les meublés au réel d'un même foyer. */
export function liasse2033B(list: ReelBic[], year: number, d: FiscalData, inputs: (pid: string, y: number) => TaxPropertyInputs): Liasse2033B {
  const by = (pred: (l: string) => boolean) => sum(list.flatMap((r) => r.charges.filter((c) => pred(c.label)).map((c) => c.amount)));
  const l218 = sum(list.map((r) => r.receipts));
  const l244 = by((l) => l === 'Taxe foncière');
  const l242 = by((l) => l !== 'Taxe foncière');
  const l254 = sum(list.map((r) => r.depreciationYear));
  const l264 = round2(l242 + l244 + l254);
  const l270 = round2(l218 - l264);
  const l294 = sum(list.map((r) => r.interest));
  const l310 = round2(l270 - l294);
  const deducted = sum(list.map((r) => r.depreciationDeducted));
  const l318 = round2(Math.max(0, l254 - deducted));
  const deferredUsed = round2(Math.max(0, deducted - l254));
  const fiscal = round2(l310 + l318 - deferredUsed);
  const assets: Liasse2033B['assets'] = [];
  const loans = { remaining: 0, beyondOneYear: 0 };
  for (const r of list) {
    const p = d.properties.find((x) => x.id === r.propertyId);
    if (!p) continue;
    const inp = inputs(p.id, year);
    const { items } = depreciationItems(p, year, d, inp);
    const base = inp.depreciable_base ?? p.acquisition_cost ?? p.acquisition_snapshot?.results?.totalCost ?? null;
    const landPct = inp.land_pct ?? DEFAULT_TAX_INPUTS.land_pct;
    const land = acquisitionComponents(p, inp)?.find((c) => c.kind === 'terrain');
    const from = p.acquisition_breakdown?.start || p.acquired_at;
    if (land && from && from.slice(0, 4) <= String(year))
      assets.push({ propertyId: p.id, label: `${p.title} – Terrain (non amortissable)`, gross: land.base, cumulated: 0, kind: 'terrain', start: from, dotation: 0, years: null });
    else if (!land && base && p.acquired_at && landPct > 0 && p.acquired_at.slice(0, 4) <= String(year))
      assets.push({ propertyId: p.id, label: `${p.title} – Terrain (${landPct} %, non amortissable)`, gross: round2(base * landPct / 100), cumulated: 0, kind: 'terrain', start: p.acquired_at, dotation: 0, years: null });
    for (const i of items) assets.push({ propertyId: p.id, label: `${p.title} – ${i.label}`, gross: i.base, cumulated: i.cumulated, kind: i.kind, start: i.start, dotation: i.amount, years: i.years });
    const { remaining: end, beyondOneYear: next } = loanBalance(p, year, inp);
    loans.remaining = round2(loans.remaining + end);
    loans.beyondOneYear = round2(loans.beyondOneYear + next);
  }
  return {
    lines: [
      { code: '218', label: 'Production vendue (services) : loyers et charges encaissés', amount: l218 },
      { code: '232', label: 'Total des produits d’exploitation', amount: l218 },
      { code: '242', label: 'Autres charges externes (copropriété, assurances, entretien, gestion, frais bancaires)', amount: l242 },
      { code: '244', label: 'Impôts, taxes et versements assimilés (taxe foncière, CFE)', amount: l244 },
      { code: '254', label: 'Dotations aux amortissements', amount: l254 },
      { code: '264', label: 'Total des charges d’exploitation', amount: l264 },
      { code: '270', label: 'Résultat d’exploitation', amount: l270 },
      { code: '294', label: 'Charges financières (intérêts, assurance emprunteur, frais de dossier et de garantie)', amount: l294 },
      { code: '310', label: 'Bénéfice ou perte comptable', amount: l310 },
      { code: '318', label: 'Réintégration : amortissements non déductibles (art. 39 C du CGI)', amount: l318 },
      { code: fiscal >= 0 ? '352' : '354', label: fiscal >= 0 ? 'Résultat fiscal : bénéfice' : 'Résultat fiscal : déficit', amount: Math.abs(fiscal) },
    ],
    deferredUsed, fiscalResult: fiscal, assets, loans,
    deferredAfter: sum(list.map((r) => r.deferredAfter)),
  };
}

// ---------------------------------------------------------------- synthèse

export interface FiscalSummary {
  year: number;
  byRegime: Record<TaxRegime | 'non_renseigne', Property[]>;
  amounts: Map<string, YearAmounts>;
  microFoncier: { box4BE: number; taxable: number; warnings: string[] } | null;
  reelFoncier: { perProperty: Foncier2044[]; boxes: ReturnType<typeof foncierBoxes>; warnings: string[] } | null;
  microBic: { lines: MicroBicLine[]; total: number; taxable: number; warnings: string[] } | null;
  reelBic: { perProperty: ReelBic[]; box5NA: number; box5NY: number; liasse: Liasse2033B } | null;
  other: Property[];
  /** SCI à l'IR déclarées dans Sociétés et indivisions : déclaration 2072 et part de chaque associé. */
  sciIr: SciIr2072[];
  warnings: string[];
}

export interface SciIr2072 {
  entity: Entity;
  perProperty: Foncier2044[];
  /** Recettes (215), frais et charges (240), intérêts (250), résultat (263) de la société. */
  r215: number; r240: number; r250: number; r263: number;
  shares: { name: string; share: number; amount: number }[];
}

function shareResult(amount: number, members: EntityMember[]) {
  const total = members.reduce((s, m) => s + (Number(m.share) || 0), 0);
  if (!members.length || total <= 0) return [];
  let left = Math.round(amount * 100);
  return members.map((m, i) => {
    const cents = i === members.length - 1 ? left : Math.round((amount * 100 * (Number(m.share) || 0)) / total);
    left -= cents;
    return { name: m.name, share: Number(m.share) || 0, amount: cents / 100 };
  });
}

export function fiscalSummary(year: number, d: FiscalData, inputs: (propertyId: string, y: number) => TaxPropertyInputs): FiscalSummary {
  const sciIrIds = new Set((d.entities ?? []).filter((e) => e.kind === 'sci_ir').map((e) => e.id));
  const rentedAll = d.properties.filter((p) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif'); // résidences exclues
  // biens d'une SCI à l'IR déclarée : résultat déclaré par la société (2072), chaque associé reporte sa part
  const all = rentedAll.filter((p) => !(p.entity_id && sciIrIds.has(p.entity_id)));
  const allAmounts = new Map(all.map((p) => [p.id, yearAmounts(p, year, d, inputs(p.id, year))]));
  // biens détenus pendant l'année, ou ayant des mouvements cette année-là (date d'acquisition parfois approximative)
  const owned = all.filter((p) => {
    const a = allAmounts.get(p.id)!;
    return !beforeAcquisition(p, year) || hasMovements(a);
  });
  const byRegime = { micro_foncier: [], reel_foncier: [], micro_bic: [], reel_bic: [], is: [], autre: [], non_renseigne: [] } as FiscalSummary['byRegime'];
  for (const p of owned) byRegime[p.tax_regime ?? 'non_renseigne'].push(p);
  const amounts = new Map(owned.map((p) => [p.id, allAmounts.get(p.id)!]));
  const warnings: string[] = [];
  if (byRegime.non_renseigne.length) warnings.push(`${byRegime.non_renseigne.length} bien(s) sans régime fiscal : choisissez-le pour l’inclure.`);

  let microFoncier: FiscalSummary['microFoncier'] = null;
  if (byRegime.micro_foncier.length) {
    const box = sum(byRegime.micro_foncier.map((p) => amounts.get(p.id)!.rentsHC + amounts.get(p.id)!.otherIncome));
    const w: string[] = [];
    if (box > MICRO_FONCIER_LIMIT) w.push(`Recettes supérieures à ${MICRO_FONCIER_LIMIT} € : le micro-foncier ne s’applique pas, passez au régime réel (2044).`);
    if (byRegime.reel_foncier.length) w.push('Un foyer ne peut pas cumuler micro-foncier et réel pour ses locations nues : l’option pour le réel s’applique à tous les biens.');
    microFoncier = { box4BE: box, taxable: round2(box * 0.7), warnings: w };
  }

  let reelFoncier: FiscalSummary['reelFoncier'] = null;
  if (byRegime.reel_foncier.length) {
    const perProperty = byRegime.reel_foncier.map((p) => foncier2044(p, amounts.get(p.id)!, inputs(p.id, year)));
    reelFoncier = { perProperty, boxes: foncierBoxes(perProperty), warnings: [] };
  }

  let microBic: FiscalSummary['microBic'] = null;
  if (byRegime.micro_bic.length) {
    const lines = new Map<string, MicroBicLine>();
    for (const p of byRegime.micro_bic) {
      const a = amounts.get(p.id)!;
      const rule = microBicRule(inputs(p.id, year).meuble_kind ?? 'longue_duree', year);
      const line = lines.get(rule.box) ?? { ...rule, amount: 0, taxable: 0, properties: [] };
      line.amount = round2(line.amount + a.rentsHC + a.chargesCollected + a.otherIncome);
      line.properties.push(p.id);
      lines.set(rule.box, line);
    }
    const w: string[] = [];
    for (const l of lines.values()) {
      // abattement forfaitaire, au moins 305 € par catégorie
      l.taxable = round2(Math.max(0, l.amount - Math.max(l.amount * l.rate, 305)));
      if (l.amount > l.limit) w.push(`Case ${l.box} : recettes supérieures à ${l.limit.toLocaleString('fr-FR')} € ; le micro-BIC ne s’applique pas à cette activité.`);
    }
    const total = sum([...lines.values()].map((l) => l.amount));
    if (year >= 2025 && total > MICRO_BIC_LIMIT) w.push(`Recettes meublées totales supérieures à ${MICRO_BIC_LIMIT.toLocaleString('fr-FR')} € : régime réel obligatoire.`);
    microBic = { lines: [...lines.values()], total, taxable: sum([...lines.values()].map((l) => l.taxable)), warnings: w };
  }

  let reel: FiscalSummary['reelBic'] = null;
  if (byRegime.reel_bic.length) {
    const perProperty = reelBicActivity(byRegime.reel_bic, year, d, inputs);
    // les résultats des différents meublés se compensent dans la même activité LMNP
    const total = sum(perProperty.map((r) => r.box5NA - r.box5NY));
    reel = { perProperty, box5NA: total > 0 ? total : 0, box5NY: total < 0 ? round2(-total) : 0, liasse: liasse2033B(perProperty, year, d, inputs) };
  }

  const sciIr: SciIr2072[] = (d.entities ?? []).filter((e) => sciIrIds.has(e.id)).flatMap((entity) => {
    const props = rentedAll.filter((p) => p.entity_id === entity.id).filter((p) => {
      const a = yearAmounts(p, year, d, inputs(p.id, year));
      return !beforeAcquisition(p, year) || hasMovements(a);
    });
    if (!props.length) return [];
    const perProperty = props.map((p) => foncier2044(p, yearAmounts(p, year, d, inputs(p.id, year)), inputs(p.id, year)));
    const tot = (k: 'r215' | 'r240' | 'r250' | 'r263') => round2(perProperty.reduce((x, f) => x + f[k], 0));
    const r263 = tot('r263');
    return [{ entity, perProperty, r215: tot('r215'), r240: tot('r240'), r250: tot('r250'), r263, shares: shareResult(r263, entity.members) }];
  });

  return { year, byRegime, amounts, microFoncier, reelFoncier, microBic, reelBic: reel, other: [...byRegime.is, ...byRegime.autre], sciIr, warnings };
}
