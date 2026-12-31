/**
 * Effet du plafonnement des amortissements LMNP de la loi de finances pour 2027 (article 17, publiée au
 * Journal officiel le 31/12/2026) sur la déclaration du foyer :
 * - amortissement du bien (construction et frais d'acquisition amortis) limité à 2,5 % de sa valeur par an,
 *   puis à 10 000 € par foyer et par an ; la part au-delà n'est ni déduite ni reportée ;
 * - mobilier et travaux hors plafond (comme le comparateur de structures) ; pour les travaux, à confirmer par le BOFiP ;
 * - stock d'amortissements non déduits à fin 2026 : toujours déductible, hors plafond, jusqu'en 2036.
 * Estimation affichée à côté du calcul de la déclaration, qui n'applique pas encore le plafond. Testé dans tests/liasseImport.test.ts.
 */
import type { ReelBic } from './fiscal.ts';
import { LMNP_HOUSEHOLD_CAP } from './entities.ts';
import { round2 } from './simulator.ts';

export const LMNP_RATE_CAP_2027 = 0.025;
export const LMNP_CAP_FIRST_YEAR = 2027;
/** Dernière année d'imputation du stock d'amortissements constitué avant 2027. */
export const LMNP_STOCK_DEADLINE = 2036;

export interface LmnpCapRow {
  propertyId: string;
  /** Valeur amortissable du bien (construction et frais), base du taux de 2,5 %. */
  base: number;
  /** Amortissement du bien de l'année, sans plafond. */
  building: number;
  /** Après le plafond de 2,5 % de la valeur. */
  rateCapped: number;
  /** Mobilier et travaux (hors plafond). */
  other: number;
}

export interface LmnpCapEffect {
  /** Année dont les montants servent de base (déclaration affichée). */
  baseYear: number;
  /** Année projetée : celle de la déclaration si elle est soumise au plafond, sinon 2027. */
  year: number;
  rows: LmnpCapRow[];
  building: number;
  /** Amortissement du bien déductible avec le plafond (2,5 % puis 10 000 € par foyer). */
  buildingCapped: number;
  /** Amortissement du bien perdu chaque année (ni déduit ni reporté). */
  lost: number;
  other: number;
  /** Résultat de l'activité avant amortissements. */
  resultBefore: number;
  /** Stock d'amortissements reportables disponible au 1er janvier de l'année projetée. */
  stock: number;
  /** Résultat imposable estimé sans et avec le plafond (le stock s'impute dans les deux cas). */
  taxableWithout: number;
  taxableWith: number;
  /** Le plafond réduit l'amortissement du foyer. */
  concerned: boolean;
}

/**
 * Projection du plafond 2027 à partir du résultat par bien d'une année (fiscalSummary().reelBic.perProperty) :
 * mêmes recettes et charges, même dotation annuelle, stock disponible au 1er janvier de l'année projetée.
 */
export function lmnpCapEffect(list: ReelBic[], baseYear: number): LmnpCapEffect | null {
  if (!list.length) return null;
  const year = Math.max(baseYear, LMNP_CAP_FIRST_YEAR);
  const rows: LmnpCapRow[] = list.map((r) => {
    const bien = r.depreciation.filter((i) => i.kind === 'bati' || i.kind === 'frais');
    const base = round2(bien.reduce((s, i) => s + i.base, 0));
    const building = round2(bien.reduce((s, i) => s + i.amount, 0));
    return { propertyId: r.propertyId, base, building, rateCapped: round2(Math.min(building, base * LMNP_RATE_CAP_2027)), other: round2(r.depreciationYear - building) };
  });
  const sum = (f: (r: LmnpCapRow) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
  const building = sum((r) => r.building), other = sum((r) => r.other);
  const buildingCapped = round2(Math.min(LMNP_HOUSEHOLD_CAP, sum((r) => r.rateCapped)));
  const resultBefore = round2(list.reduce((s, r) => s + r.resultBeforeDepreciation, 0));
  // année déjà soumise au plafond : stock du 1er janvier ; sinon stock de fin d'année, disponible l'année suivante
  const stock = round2(list.reduce((s, r) => s + (baseYear >= LMNP_CAP_FIRST_YEAR ? r.deferredBefore : r.deferredAfter), 0));
  const room = Math.max(0, resultBefore);
  return {
    baseYear, year, rows, building, buildingCapped, lost: round2(building - buildingCapped), other, resultBefore, stock,
    taxableWithout: round2(Math.max(0, room - building - other - stock)),
    taxableWith: round2(Math.max(0, room - buildingCapped - other - stock)),
    concerned: buildingCapped < building - 0.5,
  };
}
