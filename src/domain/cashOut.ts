/**
 * Sortir l'argent d'une société à l'IS (SCI à l'IS, holding) : pour un montant à verser à l'associé,
 * coût total et net perçu selon trois voies.
 *
 *  1. Remboursement du compte courant d'associé : sans impôt, dans la limite du solde.
 *  2. Dividendes : prélevés sur le bénéfice après IS ; PFU de 31,4 % (12,8 % d'IR + 18,6 % de prélèvements sociaux,
 *     LFSS 2026) ou option pour le barème (abattement de 40 %, CSG déductible de 6,8 %).
 *  3. Rémunération du gérant : déductible du résultat (économie d'IS au taux marginal de la société), cotisations
 *     sociales (taux global modifiable, travailleur non salarié par défaut), puis IR au barème après 10 % d'abattement.
 *
 * Hypothèses simplifiées, sans plafonds de cotisations ni crédit d'impôt : à faire valider par l'expert-comptable.
 */
import { IS_HIGH, IS_LOW, IS_LOW_CEILING, PFU } from './structures.ts';

export interface CashOutInputs {
  /** Montant que l'associé souhaite percevoir avant ses impôts personnels (€). */
  amount: number;
  /** Solde du compte courant d'associé encore remboursable (€). */
  currentAccount: number;
  /** Bénéfice de l'exercice avant IS et avant rémunération (€). */
  profit: number;
  /** Tranche marginale d'imposition de l'associé (%). */
  tmi: number;
  /** Cotisations sociales sur la rémunération, en % du montant versé. */
  socialRate: number;
}

export const CASH_OUT_DEFAULTS: CashOutInputs = { amount: 10_000, currentAccount: 0, profit: 20_000, tmi: 30, socialRate: 45 };

export interface CashOutWay {
  key: 'compte_courant' | 'dividendes_pfu' | 'dividendes_bareme' | 'remuneration';
  label: string;
  /** Somme versée à l'associé (€). */
  paid: number;
  /** Impôts et cotisations, société et associé confondus (€). */
  taxes: number;
  /** Net dans la poche de l'associé (€). */
  net: number;
  /** Net perçu pour 100 € de bénéfice avant impôt mobilisé. */
  per100: number;
  possible: boolean;
  note: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Taux marginal d'IS de la société pour un bénéfice donné. */
export const companyMarginalRate = (profit: number) => (profit > IS_LOW_CEILING ? IS_HIGH : IS_LOW);

export function cashOutWays(i: CashOutInputs): CashOutWay[] {
  const tmi = i.tmi / 100;
  const isRate = companyMarginalRate(i.profit);
  const out: CashOutWay[] = [];

  const cc = Math.min(i.amount, Math.max(0, i.currentAccount));
  out.push({
    key: 'compte_courant', label: 'Remboursement du compte courant', paid: cc, taxes: 0, net: cc, per100: 100, possible: cc > 0,
    note: cc > 0 ? (cc < i.amount ? `Limité au solde du compte courant (${Math.round(cc)} €).` : 'Aucun impôt : la société vous rend l’argent que vous lui avez prêté.') : 'Aucun compte courant à rembourser.',
  });

  // dividendes : il faut un bénéfice après IS suffisant
  const afterIs = i.profit - (Math.min(i.profit, IS_LOW_CEILING) * IS_LOW + Math.max(0, i.profit - IS_LOW_CEILING) * IS_HIGH);
  const pretaxForDiv = i.amount / (1 - isRate);
  const divPossible = afterIs >= i.amount;
  const pfuTax = i.amount * PFU;
  out.push({
    key: 'dividendes_pfu', label: 'Dividendes (prélèvement forfaitaire de 31,4 %)', paid: i.amount, taxes: r2(pretaxForDiv - i.amount + pfuTax), net: r2(i.amount - pfuTax),
    per100: r2(((i.amount - pfuTax) / pretaxForDiv) * 100), possible: divPossible,
    note: divPossible ? `Versés sur le bénéfice après IS (${Math.round(isRate * 100)} %).` : `Bénéfice après IS insuffisant (${Math.round(afterIs)} €).`,
  });
  const ps = 0.186;
  const baremeTax = i.amount * 0.6 * tmi + i.amount * ps - i.amount * 0.068 * tmi;
  out.push({
    key: 'dividendes_bareme', label: 'Dividendes (option pour le barème)', paid: i.amount, taxes: r2(pretaxForDiv - i.amount + baremeTax), net: r2(i.amount - baremeTax),
    per100: r2(((i.amount - baremeTax) / pretaxForDiv) * 100), possible: divPossible,
    note: 'Abattement de 40 % et CSG déductible : intéressant pour une tranche à 11 % ou moins. L’option vaut pour tous les revenus de capitaux du foyer de l’année.',
  });

  // rémunération : déductible, donc coûte (1 − taux d'IS) en bénéfice après IS
  const social = i.amount * (i.socialRate / 100);
  const ir = i.amount * 0.9 * tmi;
  const netRem = i.amount - ir;
  const companyCost = i.amount + social;
  out.push({
    key: 'remuneration', label: 'Rémunération du gérant', paid: i.amount, taxes: r2(social + ir), net: r2(netRem),
    per100: r2((netRem / companyCost) * 100), possible: i.profit >= companyCost,
    note: `Coûte ${Math.round(companyCost)} € à la société (cotisations comprises), déductibles : l’IS baisse de ${Math.round(companyCost * isRate)} €. Ouvre des droits sociaux (retraite). À prévoir dans les statuts.`,
  });
  return out;
}

/** Meilleure voie possible, hors compte courant quand il couvre déjà tout. */
export function bestCashOut(ways: CashOutWay[]): CashOutWay | null {
  const cc = ways.find((w) => w.key === 'compte_courant');
  if (cc?.possible && cc.paid >= (ways[1]?.paid ?? Infinity)) return cc;
  return ways.filter((w) => w.possible && w.key !== 'compte_courant').sort((a, b) => b.per100 - a.per100)[0] ?? null;
}
