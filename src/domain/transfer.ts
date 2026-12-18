/**
 * « Faut-il apporter (ou vendre) mon bien à ma société ? » : coût immédiat du transfert d'un bien détenu en nom propre
 * vers une SCI à l'IS, et gain d'impôt annuel attendu, pour estimer le nombre d'années nécessaires pour l'amortir.
 *
 * Coût du transfert : droits de mutation et frais d'acte (vente ou apport à titre onéreux, taxés comme une vente),
 * impôt sur la plus-value privée déclenchée (amortissements LMNP déduits réintégrés, loi de finances pour 2025),
 * indemnité de remboursement anticipé du crédit (au plus 6 mois d'intérêts et 3 % du capital restant dû).
 * Gain annuel : impôt du bien en LMNP au réel plafonné (2027) ou en location nue au réel, comparé à l'IS d'une SCI
 * qui amortit le bâti sur sa valeur actuelle, paie les intérêts d'un nouveau crédit et ses frais de fonctionnement.
 * Testé dans tests/transfer.test.ts. Estimation indicative, à faire valider par un notaire et un expert-comptable.
 */
import { corporateTaxAmount, LMNP_HOUSEHOLD_CAP, LMNP_RATE_CAP, privateCapitalGainsTax, PS_FONCIER, PS_MEUBLE } from './structures.ts';

export interface TransferInputs {
  /** Régime actuel du bien. */
  regime: 'lmnp' | 'nu';
  /** Valeur actuelle du bien (€) : prix de la vente ou de l'apport à la société. */
  value: number;
  /** Prix d'achat d'origine (€). */
  purchasePrice: number;
  /** Frais d'acquisition d'origine (€). */
  purchaseFees: number;
  /** Années de détention à la date du transfert. */
  yearsHeld: number;
  /** Amortissements LMNP déjà déduits (€), réintégrés dans la plus-value. */
  depreciationDeducted: number;
  /** Capital restant dû du crédit actuel (€). */
  remainingLoan: number;
  /** Taux du crédit actuel (%). */
  loanRate: number;
  /** Indemnités de remboursement anticipé prévues au contrat (sinon le maximum légal est retenu). */
  prepaymentPenalty: boolean;
  /** Droits de mutation (%), 6,32 % dans la plupart des départements depuis 2025. */
  transferDutiesRate: number;
  /** Émoluments et frais d'acte (% de la valeur). */
  deedFeesRate: number;
  /** Part du terrain (%). */
  landShare: number;
  /** Loyers − charges − intérêts du crédit actuel, sur un an (€). */
  annualResult: number;
  /** Taux du nouveau crédit de la société (%). */
  companyLoanRate: number;
  /** Frais annuels de la société (€). */
  companyFees: number;
  /** Tranche marginale d'imposition (%). */
  tmi: number;
  /** Amortissement LMNP déduit par les autres meublés du foyer (€ / an). */
  otherLmnpDepreciation: number;
}

export const TRANSFER_DEFAULTS: TransferInputs = {
  regime: 'lmnp', value: 260_000, purchasePrice: 200_000, purchaseFees: 15_000, yearsHeld: 6, depreciationDeducted: 30_000,
  remainingLoan: 150_000, loanRate: 2.2, prepaymentPenalty: true, transferDutiesRate: 6.32, deedFeesRate: 1.2, landShare: 20,
  annualResult: 6_000, companyLoanRate: 3.7, companyFees: 1_500, tmi: 30, otherLmnpDepreciation: 0,
};

export interface TransferResult {
  duties: number;
  deedFees: number;
  capitalGain: number;
  capitalGainTax: number;
  prepayment: number;
  /** Coût total immédiat du transfert (€). */
  cost: number;
  /** Intérêts annuels en plus : la société emprunte la valeur et les frais, le crédit actuel est remboursé (€). */
  extraInterest: number;
  /** Impôt annuel du bien aujourd'hui, avec le plafond LMNP 2027 le cas échéant (€). */
  taxToday: number;
  /** Impôt sur les sociétés annuel estimé après transfert (€). */
  taxCompany: number;
  /** Gain annuel après transfert : impôt économisé − intérêts et frais en plus (€). */
  annualGain: number;
  /** Années pour amortir le coût du transfert ; null si le transfert ne fait rien gagner. */
  paybackYears: number | null;
  verdict: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function transferCost(i: TransferInputs): TransferResult {
  const duties = r2(i.value * i.transferDutiesRate / 100);
  const deedFees = r2(i.value * i.deedFeesRate / 100);
  const pv = privateCapitalGainsTax(i.value, i.purchasePrice, i.purchaseFees, i.yearsHeld, i.regime === 'lmnp' ? i.depreciationDeducted : 0);
  const prepayment = i.prepaymentPenalty ? r2(Math.min(i.remainingLoan * 0.03, i.remainingLoan * (i.loanRate / 100) / 2)) : 0;
  const cost = r2(duties + deedFees + pv.tax + prepayment);

  // Aujourd'hui : bien en nom propre.
  const result = i.annualResult;
  let taxToday: number;
  if (i.regime === 'lmnp') {
    const building = i.purchasePrice * (1 - i.landShare / 100);
    const cap = Math.max(0, Math.min(building * LMNP_RATE_CAP, LMNP_HOUSEHOLD_CAP - Math.max(0, i.otherLmnpDepreciation)));
    const depreciation = Math.min(building / 30, cap);
    taxToday = Math.max(0, result - depreciation) * (i.tmi / 100 + PS_MEUBLE);
  } else {
    taxToday = Math.max(0, result) * (i.tmi / 100 + PS_FONCIER);
  }
  // Après : la société emprunte la valeur et les frais ; l'ancien crédit est remboursé.
  const newLoan = i.value + duties + deedFees;
  const extraInterest = r2(Math.max(0, newLoan * i.companyLoanRate / 100 - i.remainingLoan * i.loanRate / 100));
  const companyDepreciation = (i.value * (1 - i.landShare / 100)) / 30;
  const taxCompany = corporateTaxAmount(result - extraInterest - i.companyFees - companyDepreciation);
  const annualGain = r2(taxToday - taxCompany - extraInterest - i.companyFees);
  const paybackYears = annualGain > 0 ? r2(cost / annualGain) : null;
  const fmt = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`;
  const verdict = paybackYears === null
    ? `Le transfert coûterait ${fmt(cost)} sans faire gagner d’argent chaque année : mieux vaut garder ce bien en nom propre et acheter les suivants en société.`
    : paybackYears > 15
      ? `Le transfert coûterait ${fmt(cost)} pour un gain d’environ ${fmt(annualGain)} par an : il faudrait ${Math.round(paybackYears)} ans pour le rentabiliser. Mieux vaut garder ce bien en nom propre.`
      : `Le transfert coûterait ${fmt(cost)} et ferait gagner environ ${fmt(annualGain)} par an : rentabilisé en ${Math.max(1, Math.round(paybackYears))} ans, avant l’impôt de sortie de la société. À valider avec un notaire et un expert-comptable.`;
  return {
    duties, deedFees, capitalGain: pv.gain, capitalGainTax: pv.tax, prepayment, cost, extraInterest,
    taxToday: r2(taxToday), taxCompany, annualGain, paybackYears, verdict,
  };
}
