/**
 * Projection de cash-flow d'une acquisition par une société à l'impôt sur les sociétés (SCI à l'IS) :
 * loyers, charges, crédit, amortissements comptables, impôt sur les sociétés et cash-flow après impôt, année par année.
 *
 * Hypothèses (modifiables) : part du terrain non amortissable (15 % par défaut), bâti amorti sur 30 ans, travaux sur
 * 10 ans, mobilier sur 7 ans ; frais d'acquisition (notaire, agence) et frais de crédit passés en charge la première
 * année ; déficits reportés sans limite de durée ; IS à 15 % jusqu'à 42 500 € de bénéfice, 25 % au-delà (taux réduit
 * réservé aux sociétés dont le chiffre d'affaires est inférieur à 10 M€ et le capital détenu à 75 % au moins par des
 * personnes physiques, directement ou via des sociétés qui remplissent elles-mêmes ces conditions). Loyers et charges
 * constants. Estimation indicative, à faire valider par l'expert-comptable de la société.
 */
import { round2, type SimulationInputs, type SimulationResult } from './simulator.ts';

export interface IsOptions {
  /** Part du prix correspondant au terrain (non amortissable), en %. */
  landShare: number;
  buildingYears: number;
  worksYears: number;
  furnitureYears: number;
}
export const IS_DEFAULTS: IsOptions = { landShare: 15, buildingYears: 30, worksYears: 10, furnitureYears: 7 };
export const IS_REDUCED_RATE = 15;
export const IS_NORMAL_RATE = 25;
export const IS_REDUCED_CEILING = 42_500;

export interface IsYear {
  year: number;
  /** Loyers encaissés (après vacance). */
  rent: number;
  charges: number;
  interest: number;
  insurance: number;
  principal: number;
  depreciation: number;
  /** Frais d'acquisition et de crédit passés en charge (année 1). */
  fees: number;
  /** Résultat fiscal de l'année avant imputation des déficits. */
  result: number;
  /** Déficit reporté restant à la fin de l'année. */
  carryForward: number;
  tax: number;
  cashflowBeforeTax: number;
  cashflowAfterTax: number;
}

export function corporateTax(profit: number): number {
  if (profit <= 0) return 0;
  const low = Math.min(profit, IS_REDUCED_CEILING);
  return round2(low * IS_REDUCED_RATE / 100 + Math.max(0, profit - IS_REDUCED_CEILING) * IS_NORMAL_RATE / 100);
}

export function sciIsProjection(i: SimulationInputs, r: SimulationResult, opts: Partial<IsOptions> = {}, years = 10): IsYear[] {
  const o = { ...IS_DEFAULTS, ...opts };
  const land = Math.min(100, Math.max(0, o.landShare)) / 100;
  const building = r.netPrice * (1 - land);
  const rent = round2(r.annualRent - r.annualVacancy);
  const charges = r.annualOwnerCharges;
  let carry = 0;
  const out: IsYear[] = [];
  for (let y = 1; y <= years; y++) {
    const loan = r.years.find((x) => x.year === y);
    const interest = loan?.interest ?? 0, insurance = loan?.insurance ?? 0, principal = loan?.principal ?? 0;
    const depreciation = round2(
      (o.buildingYears > 0 && y <= o.buildingYears ? building / o.buildingYears : 0)
      + (o.worksYears > 0 && y <= o.worksYears ? i.works / o.worksYears : 0)
      + (o.furnitureYears > 0 && y <= o.furnitureYears ? (i.furniture ?? 0) / o.furnitureYears : 0));
    const fees = y === 1 ? round2(r.notaryFees + r.agencyFees + r.financingFees) : 0;
    const result = round2(rent - charges - interest - insurance - depreciation - fees);
    let taxable = result;
    if (result < 0) { carry = round2(carry - result); taxable = 0; }
    else { const used = Math.min(carry, result); carry = round2(carry - used); taxable = round2(result - used); }
    const tax = corporateTax(taxable);
    const cashflowBeforeTax = round2(rent - charges - interest - insurance - principal);
    out.push({ year: y, rent, charges, interest, insurance, principal, depreciation, fees, result, carryForward: carry, tax, cashflowBeforeTax, cashflowAfterTax: round2(cashflowBeforeTax - tax) });
  }
  return out;
}

/** Taux de couverture de la dette : revenu net d'exploitation / annuité de crédit (assurance comprise). */
export function debtServiceCoverage(r: SimulationResult): number | null {
  const debt = r.monthlyPaymentWithInsurance * 12;
  return debt > 0 ? round2(r.annualNetOperatingIncome / debt) : null;
}

/** Taux d'occupation minimal pour couvrir charges et crédit (point mort locatif). */
export function breakEvenOccupancy(r: SimulationResult): number | null {
  if (r.annualRent <= 0) return null;
  return round2(((r.annualOwnerCharges + r.monthlyPaymentWithInsurance * 12) / r.annualRent) * 100);
}
