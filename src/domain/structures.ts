/**
 * Comparateur de structures de détention d'un investissement locatif, de l'achat à la revente :
 * location nue en nom propre (réel foncier, ou SCI à l'IR, fiscalement identique), meublé au micro-BIC, LMNP au réel
 * avec le plafonnement des amortissements prévu par le budget 2027, dispositif Jeanbrun (statut du bailleur privé),
 * SCI à l'IS avec sortie en dividendes, et SCI à l'IS détenue par une holding.
 *
 * Fonctions pures, partagées par l'application (page Comparer les structures) et le site (outil gratuit, bundle
 * site/outils/structures.js produit par scripts/build.mjs). Testées dans tests/structures.test.ts.
 *
 * Hypothèses principales (affichées à l'utilisateur, voir STRUCTURE_HYPOTHESES) :
 * - crédit amortissable à mensualités constantes, assurance sur le capital initial ; loyers, charges et prix du bien
 *   revalorisés chaque année du taux saisi ; revente à la fin de l'horizon, crédit remboursé avec le prix ;
 * - prélèvements sociaux : 17,2 % sur les revenus fonciers et les plus-values immobilières, 18,6 % sur les revenus
 *   de location meublée non professionnelle (hausse de la CSG de la LFSS 2026), PFU de 31,4 % sur les dividendes ;
 * - LMNP : bâti amorti sur 30 ans, limité à 2,5 % de sa valeur et à 10 000 € par foyer (budget 2027, publié
 *   au Journal officiel le 31/12/2026), la part non déduite est perdue ; mobilier (7 ans) et travaux (10 ans) hors
 *   plafond, le sort des travaux restant à confirmer par l'administration ; amortissements déduits réintégrés dans la plus-value (loi de finances pour 2025) ;
 * - Jeanbrun : neuf, loyer intermédiaire (décote saisie), amortissement de 3,5 % de 80 % du prix, plafonné à
 *   10 000 € par an, déficit imputable sur le revenu global dans la limite de 10 700 € ; amortissements réintégrés
 *   dans la plus-value par prudence ; engagement de location de 9 ans ;
 * - SCI à l'IS : bâti sur 30 ans, travaux sur 10 ans, mobilier sur 7 ans, frais d'acquisition en charge l'année 1,
 *   déficits reportés sans limite ; plus-value calculée sur la valeur nette comptable, sans abattement ;
 *   trésorerie laissée dans la société, apports de l'associé en compte courant remboursés sans impôt à la sortie ;
 *   avec une holding (régime mère-fille), seule une quote-part de 5 % des dividendes est imposée à 25 %.
 * Estimation indicative : elle ne remplace pas l'avis d'un expert-comptable ou d'un avocat fiscaliste.
 */

export type StructureKey = 'nu_reel' | 'micro_bic' | 'lmnp_reel' | 'jeanbrun' | 'sci_is' | 'sci_is_holding';

export interface StructureInputs {
  /** Prix du bien, frais d'agence inclus (€). */
  price: number;
  /** Frais de notaire et d'acquisition (€). */
  acquisitionFees: number;
  /** Travaux à l'achat (€). */
  works: number;
  /** Mobilier (€), pour les locations meublées. */
  furniture: number;
  /** Part du terrain, non amortissable (%). */
  landShare: number;
  /** Apport personnel (€). */
  downPayment: number;
  /** Taux du crédit (% par an). */
  rate: number;
  /** Durée du crédit (années). */
  loanYears: number;
  /** Assurance emprunteur (% du capital initial par an). */
  insuranceRate: number;
  /** Loyer annuel hors charges en meublé, vacance déduite (€). */
  furnishedRent: number;
  /** Loyer annuel hors charges en location nue, vacance déduite (€). */
  unfurnishedRent: number;
  /** Charges annuelles non récupérables : taxe foncière, copropriété, assurance, entretien, gestion (€). */
  charges: number;
  /** Revalorisation annuelle des loyers et des charges (%). */
  rentGrowth: number;
  /** Évolution annuelle du prix du bien (%). */
  priceGrowth: number;
  /** Durée de détention avant revente (années). */
  horizon: number;
  /** Tranche marginale d'imposition du foyer (%). */
  tmi: number;
  /** Amortissement LMNP déjà déduit chaque année par vos autres meublés (€), qui consomme le plafond du foyer. */
  otherLmnpDepreciation: number;
  /** Décote du loyer Jeanbrun par rapport au loyer nu de marché (%). */
  jeanbrunDiscount: number;
  /** Frais annuels de comptabilité et de liasse en LMNP au réel (€). */
  lmnpFees: number;
  /** Frais annuels de la société : expert-comptable, banque, CFE (€). */
  companyFees: number;
  /** Frais de création de la société (€), payés l'année 1. */
  companySetup: number;
  /** Fin de l'horizon : revente du bien, ou conservation (patrimoine estimé, plus-value latente non imposée). */
  exit: 'revente' | 'conservation';
}

export const STRUCTURE_DEFAULTS: StructureInputs = {
  price: 200_000, acquisitionFees: 15_000, works: 10_000, furniture: 6_000, landShare: 20, downPayment: 20_000,
  rate: 3.6, loanYears: 20, insuranceRate: 0.3, furnishedRent: 12_000, unfurnishedRent: 10_500, charges: 2_800,
  rentGrowth: 1.5, priceGrowth: 1.5, horizon: 20, tmi: 30, otherLmnpDepreciation: 0, jeanbrunDiscount: 15,
  lmnpFees: 400, companyFees: 1_500, companySetup: 1_200, exit: 'revente',
};

export const STRUCTURE_LABELS: Record<StructureKey, { label: string; short: string; rent: 'meuble' | 'nu' }> = {
  nu_reel: { label: 'Location nue en nom propre (réel foncier) ou SCI à l’IR', short: 'Nu au réel', rent: 'nu' },
  micro_bic: { label: 'Location meublée au micro-BIC', short: 'Micro-BIC', rent: 'meuble' },
  lmnp_reel: { label: 'LMNP au réel (plafond 2027)', short: 'LMNP réel', rent: 'meuble' },
  jeanbrun: { label: 'Dispositif Jeanbrun (location nue, loyer plafonné)', short: 'Jeanbrun', rent: 'nu' },
  sci_is: { label: 'SCI à l’IS, argent sorti en dividendes', short: 'SCI à l’IS', rent: 'meuble' },
  sci_is_holding: { label: 'SCI à l’IS sous une holding, argent réinvesti', short: 'SCI IS + holding', rent: 'meuble' },
};
export const STRUCTURE_KEYS = Object.keys(STRUCTURE_LABELS) as StructureKey[];

export const PS_FONCIER = 0.172;
export const PS_MEUBLE = 0.186;
export const PFU = 0.314;
export const LMNP_RATE_CAP = 0.025;
export const LMNP_HOUSEHOLD_CAP = 10_000;
export const MICRO_BIC_CEILING = 77_700;
export const FOREIGN_DEFICIT_CAP = 10_700;
export const JEANBRUN_RATE = 0.035;
export const JEANBRUN_CAP = 10_000;
export const JEANBRUN_COMMITMENT = 9;
export const IS_LOW = 0.15, IS_HIGH = 0.25, IS_LOW_CEILING = 42_500;

const r2 = (x: number) => Math.round(x * 100) / 100;

export function corporateTaxAmount(profit: number): number {
  if (profit <= 0) return 0;
  return r2(Math.min(profit, IS_LOW_CEILING) * IS_LOW + Math.max(0, profit - IS_LOW_CEILING) * IS_HIGH);
}

export interface LoanYear { interest: number; insurance: number; principal: number; remaining: number }

/** Échéancier annuel d'un crédit à mensualités constantes. */
export function loanYears(amount: number, ratePct: number, years: number, insuranceRatePct: number, horizon: number): LoanYear[] {
  const out: LoanYear[] = [];
  const n = Math.max(1, Math.round(years * 12));
  const m = ratePct / 100 / 12;
  const payment = amount <= 0 ? 0 : m === 0 ? amount / n : (amount * m) / (1 - (1 + m) ** -n);
  let remaining = Math.max(0, amount);
  const insurance = (Math.max(0, amount) * insuranceRatePct) / 100;
  for (let y = 1; y <= horizon; y++) {
    let interest = 0, principal = 0;
    for (let k = 0; k < 12 && remaining > 0.005; k++) {
      const i = remaining * m;
      const p = Math.min(remaining, payment - i);
      interest += i; principal += p; remaining -= p;
    }
    out.push({ interest: r2(interest), insurance: y <= years ? r2(insurance) : 0, principal: r2(principal), remaining: r2(Math.max(0, remaining)) });
  }
  return out;
}

/** Abattements pour durée de détention des plus-values des particuliers (impôt, prélèvements sociaux), en %. */
export function holdingAllowances(years: number): { ir: number; ps: number } {
  const y = Math.floor(years);
  let ir = 0, ps = 0;
  for (let k = 6; k <= y; k++) {
    ir += k <= 21 ? 6 : k === 22 ? 4 : 0;
    ps += k <= 21 ? 1.65 : k === 22 ? 1.6 : k <= 30 ? 9 : 0;
  }
  return { ir: Math.min(100, ir), ps: Math.min(100, ps) };
}

/** Surtaxe sur les plus-values imposables de plus de 50 000 € (barème simplifié, sans lissage). */
export function capitalGainsSurtax(taxable: number): number {
  if (taxable <= 50_000) return 0;
  const rate = taxable <= 100_000 ? 0.02 : taxable <= 150_000 ? 0.03 : taxable <= 200_000 ? 0.04 : taxable <= 250_000 ? 0.05 : 0.06;
  return r2(taxable * rate);
}

/** Impôt sur la plus-value d'un particulier. `reintegrated` : amortissements déduits ajoutés à la plus-value. */
export function privateCapitalGainsTax(sale: number, price: number, fees: number, years: number, reintegrated = 0): { gain: number; tax: number } {
  const feesAllowed = Math.max(fees, price * 0.075);
  const worksAllowed = years >= 5 ? price * 0.15 : 0;
  const gain = Math.max(0, sale - price - feesAllowed - worksAllowed + reintegrated);
  const a = holdingAllowances(years);
  const ir = gain * (1 - a.ir / 100);
  const ps = gain * (1 - a.ps / 100);
  return { gain: r2(gain), tax: r2(ir * 0.19 + ps * PS_FONCIER + capitalGainsSurtax(ir)) };
}

const exitGainTax = (i: StructureInputs, f: () => { tax: number }) => (i.exit === 'conservation' ? 0 : f().tax);

export interface StructureYear {
  year: number;
  rent: number;
  /** Charges déductibles de l'année (hors amortissements), y compris intérêts et assurance. */
  deductible: number;
  depreciation: number;
  /** Revenu ou résultat imposable de l'année. */
  taxable: number;
  tax: number;
  /** Trésorerie de l'investisseur : versement (négatif) ou revenu (positif), après impôt. */
  investorCash: number;
}

export interface StructureResult {
  key: StructureKey;
  label: string;
  eligible: boolean;
  warnings: string[];
  loan: number;
  years: StructureYear[];
  /** Impôts payés pendant la détention (€). */
  taxDuring: number;
  /** Trésorerie cumulée de l'investisseur pendant la détention, après impôt (€). */
  cashDuring: number;
  /** Effort ou revenu mensuel moyen de l'investisseur (€ / mois). */
  monthlyCash: number;
  salePrice: number;
  /** Impôts dus à la revente et à la sortie de l'argent (€). */
  taxAtExit: number;
  /** Somme nette perçue (ou détenue par la holding) après la revente, le crédit et les impôts (€). */
  netAtExit: number;
  /** Enrichissement net : trésorerie cumulée + net de revente − apport (€). */
  wealth: number;
  /** Impôts totaux, détention et sortie (€). */
  taxTotal: number;
}

const grow = (v: number, pct: number, y: number) => v * (1 + pct / 100) ** (y - 1);

function base(i: StructureInputs, furnished: boolean) {
  const cost = i.price + i.acquisitionFees + i.works + (furnished ? i.furniture : 0);
  const loan = Math.max(0, cost - i.downPayment);
  const schedule = loanYears(loan, i.rate, i.loanYears, i.insuranceRate, Math.max(1, Math.round(i.horizon)));
  const sale = r2(i.price * (1 + i.priceGrowth / 100) ** i.horizon);
  return { cost, loan, schedule, sale, remainingAtSale: schedule[schedule.length - 1]?.remaining ?? 0 };
}

/** Location nue au réel ou Jeanbrun : revenus fonciers, déficit imputable sur le revenu global dans la limite de 10 700 €. */
function foncier(i: StructureInputs, jeanbrun: boolean): Omit<StructureResult, 'key' | 'label'> {
  const H = Math.max(1, Math.round(i.horizon));
  const b = base(i, false);
  const rent0 = jeanbrun ? i.unfurnishedRent * (1 - i.jeanbrunDiscount / 100) : i.unfurnishedRent;
  const amort = jeanbrun ? Math.min(JEANBRUN_CAP, i.price * 0.8 * JEANBRUN_RATE) : 0;
  const rate = i.tmi / 100 + PS_FONCIER;
  let carry = 0, taxDuring = 0, cashDuring = 0, deducted = 0;
  const years: StructureYear[] = [];
  for (let y = 1; y <= H; y++) {
    const l = b.schedule[y - 1]!;
    const rent = grow(rent0, i.rentGrowth, y);
    const charges = grow(i.charges, i.rentGrowth, y) + (y === 1 ? i.works : 0);
    const financial = l.interest + l.insurance;
    const result = rent - financial - charges - amort;
    let tax = 0, taxable = 0;
    if (result >= 0) {
      const used = Math.min(carry, result);
      carry -= used;
      taxable = result - used;
      tax = taxable * rate;
    } else {
      // Les loyers s'imputent d'abord sur les intérêts ; le déficit issu des autres charges va sur le revenu global.
      const deficit = -result;
      const fromOther = rent >= financial ? deficit : Math.max(0, charges + amort);
      const global = Math.min(FOREIGN_DEFICIT_CAP, fromOther, deficit);
      carry += deficit - global;
      taxable = -global;
      tax = -global * (i.tmi / 100);
    }
    deducted += amort;
    const investorCash = rent - grow(i.charges, i.rentGrowth, y) - financial - l.principal - tax;
    taxDuring += tax; cashDuring += investorCash;
    years.push({ year: y, rent: r2(rent), deductible: r2(financial + charges), depreciation: r2(amort), taxable: r2(taxable), tax: r2(tax), investorCash: r2(investorCash) });
  }
  const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H, jeanbrun ? deducted : 0));
  const netAtExit = b.sale - b.remainingAtSale - pvTax;
  const warnings: string[] = [];
  if (jeanbrun && H < JEANBRUN_COMMITMENT) warnings.push(`L’engagement de location Jeanbrun est de ${JEANBRUN_COMMITMENT} ans : une revente avant entraîne la reprise de l’avantage.`);
  if (jeanbrun) warnings.push('Réservé aux logements neufs ou anciens avec au moins 30 % de travaux, en immeuble collectif, loués nu à un loyer plafonné.');
  return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, netAtExit, true, warnings);
}

function finish(i: StructureInputs, loan: number, years: StructureYear[], taxDuring: number, cashDuring: number, sale: number,
  taxAtExit: number, netAtExit: number, eligible: boolean, warnings: string[]): Omit<StructureResult, 'key' | 'label'> {
  const H = years.length;
  const wealth = cashDuring + netAtExit - i.downPayment;
  return {
    eligible, warnings, loan: r2(loan), years, taxDuring: r2(taxDuring), cashDuring: r2(cashDuring), monthlyCash: r2(cashDuring / (H * 12)),
    salePrice: r2(sale), taxAtExit: r2(taxAtExit), netAtExit: r2(netAtExit), wealth: r2(wealth), taxTotal: r2(taxDuring + taxAtExit),
  };
}

function microBic(i: StructureInputs): Omit<StructureResult, 'key' | 'label'> {
  const H = Math.max(1, Math.round(i.horizon));
  const b = base(i, true);
  const rate = i.tmi / 100 + PS_MEUBLE;
  let taxDuring = 0, cashDuring = 0, eligible = true;
  const years: StructureYear[] = [];
  for (let y = 1; y <= H; y++) {
    const l = b.schedule[y - 1]!;
    const rent = grow(i.furnishedRent, i.rentGrowth, y);
    if (rent > MICRO_BIC_CEILING) eligible = false;
    const taxable = rent * 0.5;
    const tax = taxable * rate;
    const investorCash = rent - grow(i.charges, i.rentGrowth, y) - l.interest - l.insurance - l.principal - tax;
    taxDuring += tax; cashDuring += investorCash;
    years.push({ year: y, rent: r2(rent), deductible: 0, depreciation: 0, taxable: r2(taxable), tax: r2(tax), investorCash: r2(investorCash) });
  }
  const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H));
  const warnings = eligible ? [] : [`Loyers au-dessus de ${MICRO_BIC_CEILING.toLocaleString('fr-FR')} € : le micro-BIC n’est pas accessible.`];
  return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, b.sale - b.remainingAtSale - pvTax, eligible, warnings);
}

function lmnpReel(i: StructureInputs): Omit<StructureResult, 'key' | 'label'> {
  const H = Math.max(1, Math.round(i.horizon));
  const b = base(i, true);
  const rate = i.tmi / 100 + PS_MEUBLE;
  const building = i.price * (1 - i.landShare / 100);
  const buildingCap = Math.max(0, Math.min(building * LMNP_RATE_CAP, LMNP_HOUSEHOLD_CAP - Math.max(0, i.otherLmnpDepreciation)));
  const buildingAmort = Math.min(building / 30, buildingCap);
  let deficit = 0, reported = 0, taxDuring = 0, cashDuring = 0, reintegrated = 0;
  const years: StructureYear[] = [];
  for (let y = 1; y <= H; y++) {
    const l = b.schedule[y - 1]!;
    const rent = grow(i.furnishedRent, i.rentGrowth, y);
    const charges = grow(i.charges, i.rentGrowth, y);
    const deductible = charges + l.interest + l.insurance + i.lmnpFees + (y === 1 ? i.acquisitionFees : 0);
    let result = rent - deductible;
    // Déficit (hors amortissements) reporté sur les bénéfices de location meublée des 10 années suivantes.
    if (result < 0) { deficit += -result; result = 0; } else { const u = Math.min(deficit, result); deficit -= u; result -= u; }
    // Amortissements : ils ne peuvent pas créer de déficit ; le bâti non déduit est perdu (budget 2027),
    // le mobilier et les travaux non déduits restent reportables.
    const usedBuilding = Math.min(buildingAmort, result);
    result -= usedBuilding;
    reported += (y <= 7 ? i.furniture / 7 : 0) + (y <= 10 ? i.works / 10 : 0);
    const usedOther = Math.min(reported, result);
    reported -= usedOther; result -= usedOther;
    reintegrated += usedBuilding + Math.min(usedOther, y <= 10 ? i.works / 10 : 0);
    const tax = result * rate;
    const investorCash = rent - charges - l.interest - l.insurance - l.principal - i.lmnpFees - tax;
    taxDuring += tax; cashDuring += investorCash;
    years.push({ year: y, rent: r2(rent), deductible: r2(deductible), depreciation: r2(usedBuilding + usedOther), taxable: r2(result), tax: r2(tax), investorCash: r2(investorCash) });
  }
  const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H, reintegrated));
  const warnings: string[] = [];
  if (buildingCap < building / 30 - 0.5) warnings.push(`Amortissement du bâti limité à ${Math.round(buildingCap).toLocaleString('fr-FR')} € par an par le plafond 2027 (au lieu de ${Math.round(building / 30).toLocaleString('fr-FR')} €).`);
  return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, b.sale - b.remainingAtSale - pvTax, true, warnings);
}

function sciIs(i: StructureInputs, holding: boolean): Omit<StructureResult, 'key' | 'label'> {
  const H = Math.max(1, Math.round(i.horizon));
  const b = base(i, true);
  const land = i.price * (i.landShare / 100);
  const building = i.price - land;
  let carry = 0, treasury = 0, contributions = i.downPayment, injected = 0, taxDuring = 0, accumulated = 0;
  const years: StructureYear[] = [];
  for (let y = 1; y <= H; y++) {
    const l = b.schedule[y - 1]!;
    const rent = grow(i.furnishedRent, i.rentGrowth, y);
    const charges = grow(i.charges, i.rentGrowth, y);
    const fees = i.companyFees + (y === 1 ? i.companySetup + i.acquisitionFees : 0);
    const depreciation = building / 30 + (y <= 10 ? i.works / 10 : 0) + (y <= 7 ? i.furniture / 7 : 0);
    accumulated += depreciation;
    let result = rent - charges - l.interest - l.insurance - fees - depreciation;
    let taxable = 0;
    if (result < 0) carry += -result;
    else { const u = Math.min(carry, result); carry -= u; taxable = result - u; }
    const tax = corporateTaxAmount(taxable);
    treasury += rent - charges - l.interest - l.insurance - l.principal - i.companyFees - (y === 1 ? i.companySetup : 0) - tax;
    let investorCash = 0;
    if (treasury < 0) { investorCash = treasury; injected += -treasury; contributions += -treasury; treasury = 0; }
    taxDuring += tax;
    years.push({ year: y, rent: r2(rent), deductible: r2(charges + l.interest + l.insurance + fees), depreciation: r2(depreciation), taxable: r2(result), tax: r2(tax), investorCash: r2(investorCash) });
  }
  // Revente : plus-value professionnelle sur la valeur nette comptable (terrain + bâti, travaux et mobilier nets).
  const bookValue = Math.max(0, i.price + i.works + i.furniture - accumulated);
  const gain = b.sale - bookValue;
  const taxableGain = Math.max(0, gain - carry);
  const keep = i.exit === 'conservation';
  const isOnSale = keep ? 0 : corporateTaxAmount(taxableGain);
  const assets = b.sale - b.remainingAtSale - isOnSale + treasury;
  const repayable = Math.min(Math.max(0, assets), contributions);
  const surplus = Math.max(0, assets - repayable);
  const distributionTax = keep ? 0 : surplus * (holding ? 0.05 * IS_HIGH : PFU);
  const netAtExit = assets - distributionTax;
  const warnings = holding
    ? ['La holding garde l’argent pour réinvestir : le PFU de 31,4 % reste dû le jour où il est versé à l’associé.']
    : [];
  return finish(i, b.loan, years, taxDuring, -injected, b.sale, isOnSale + distributionTax, netAtExit, true, warnings);
}

export function compareStructure(key: StructureKey, i: StructureInputs): StructureResult {
  const r = key === 'nu_reel' ? foncier(i, false)
    : key === 'jeanbrun' ? foncier(i, true)
    : key === 'micro_bic' ? microBic(i)
    : key === 'lmnp_reel' ? lmnpReel(i)
    : sciIs(i, key === 'sci_is_holding');
  return { key, label: STRUCTURE_LABELS[key].label, ...r };
}

/** Toutes les structures, classées par enrichissement net décroissant (les structures inaccessibles en dernier). */
export function compareStructures(i: StructureInputs, keys: StructureKey[] = STRUCTURE_KEYS): StructureResult[] {
  return keys.map((k) => compareStructure(k, i)).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.wealth - a.wealth);
}

/** Lecture en une phrase : la meilleure structure et l'écart avec le LMNP au réel. */
export function structureVerdict(results: StructureResult[]): string {
  const best = results.find((r) => r.eligible);
  const lmnp = results.find((r) => r.key === 'lmnp_reel');
  if (!best || !lmnp) return '';
  const fmt = (n: number) => `${Math.round(Math.abs(n)).toLocaleString('fr-FR')} €`;
  if (best.key === 'lmnp_reel') return 'Le LMNP au réel reste la structure la plus avantageuse pour ce projet : la société n’apporte rien ici.';
  const gap = best.wealth - lmnp.wealth;
  if (gap < 5_000) return `${STRUCTURE_LABELS[best.key].short} arrive en tête, mais à ${fmt(gap)} près du LMNP au réel : la simplicité du LMNP compte aussi.`;
  return `${STRUCTURE_LABELS[best.key].short} arrive en tête, avec ${fmt(gap)} d’enrichissement net de plus que le LMNP au réel sur ${results[0]!.years.length} ans.`;
}

export const STRUCTURE_HYPOTHESES = [
  'Revente à la fin de la durée de détention, crédit remboursé avec le prix de vente ; mobilier sans valeur de revente. En conservation : valeur estimée moins le crédit restant, sans impôt sur la plus-value latente.',
  'Prélèvements sociaux de 17,2 % sur les revenus fonciers et les plus-values, 18,6 % sur les revenus de location meublée ; dividendes au PFU de 31,4 %.',
  'LMNP au réel : bâti amorti sur 30 ans, limité à 2,5 % de sa valeur et à 10 000 € par foyer (budget 2027) ; mobilier et travaux comptés hors plafond, ce que l’administration doit encore confirmer pour les travaux ; amortissements réintégrés dans la plus-value.',
  'Jeanbrun : 3,5 % de 80 % du prix par an, plafonné à 10 000 €, déficit imputable sur le revenu global jusqu’à 10 700 € ; amortissements réintégrés à la revente par prudence.',
  'SCI à l’IS : IS à 15 % puis 25 %, plus-value calculée sur la valeur nette comptable ; trésorerie gardée dans la société, apports de l’associé remboursés sans impôt.',
  'Location nue au réel : la SCI à l’IR donne le même résultat fiscal qu’une détention en nom propre.',
];

/** Écart usuel entre loyer meublé et loyer nu, quand la simulation n'en donne qu'un. */
export const FURNISHED_PREMIUM = 0.12;

/** Hypothèses du comparateur reprises de la simulation d'un bien (le reste vient des valeurs par défaut). */
export function structureInputsFromSimulation(
  s: { works: number; furniture: number; interestRate: number; loanYears: number; insuranceRate: number; guaranteeFees: number; dossierFees: number },
  r: { netPrice: number; agencyFees: number; notaryFees: number; equity: number; annualRent: number; annualVacancy: number; annualOwnerCharges: number },
  defaults: StructureInputs = STRUCTURE_DEFAULTS,
): StructureInputs {
  const rent = Math.max(0, r.annualRent - r.annualVacancy);
  const furnished = s.furniture > 0;
  return {
    ...defaults,
    price: r2(r.netPrice + r.agencyFees),
    acquisitionFees: r2(r.notaryFees + s.guaranteeFees + s.dossierFees),
    works: s.works,
    furniture: furnished ? s.furniture : defaults.furniture,
    downPayment: r2(r.equity),
    rate: s.interestRate,
    loanYears: s.loanYears || defaults.loanYears,
    insuranceRate: s.insuranceRate,
    furnishedRent: r2(furnished ? rent : rent * (1 + FURNISHED_PREMIUM)),
    unfurnishedRent: r2(furnished ? rent / (1 + FURNISHED_PREMIUM) : rent),
    charges: r2(r.annualOwnerCharges),
  };
}

/** Champs du comparateur du site (immo-zen.fr/outils/comparateur-lmnp-sci-is.html) → hypothèses du comparateur de l'application. */
const SITE_PARAMS: [string, Exclude<keyof StructureInputs, 'exit'>][] = [
  ['prix', 'price'], ['frais', 'acquisitionFees'], ['travaux', 'works'], ['mobilier', 'furniture'], ['terrain', 'landShare'], ['apport', 'downPayment'],
  ['taux', 'rate'], ['duree', 'loanYears'], ['assurance', 'insuranceRate'], ['loyer_meuble', 'furnishedRent'], ['loyer_nu', 'unfurnishedRent'],
  ['charges', 'charges'], ['revalo', 'rentGrowth'], ['valo', 'priceGrowth'], ['horizon', 'horizon'], ['tmi', 'tmi'], ['autres_amort', 'otherLmnpDepreciation'],
  ['decote', 'jeanbrunDiscount'], ['frais_lmnp', 'lmnpFees'], ['frais_societe', 'companyFees'], ['creation', 'companySetup'],
];

/** Reprend dans l'application un comparatif fait sur le site (null si l'adresse n'en contient pas). */
export function structureInputsFromSiteParams(q: URLSearchParams): StructureInputs | null {
  if (!q.has('prix')) return null;
  const out: StructureInputs = { ...STRUCTURE_DEFAULTS };
  for (const [key, field] of SITE_PARAMS) {
    const raw = q.get(key);
    if (raw === null || raw.trim() === '') continue;
    const n = Number(raw.replace(/\s/g, '').replace(',', '.'));
    if (Number.isFinite(n) && n >= 0) (out as unknown as Record<string, number>)[field] = n;
  }
  out.exit = q.get('sortie') === 'conservation' ? 'conservation' : 'revente';
  return out.price > 0 ? out : null;
}
