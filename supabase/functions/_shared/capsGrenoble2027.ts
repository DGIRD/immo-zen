/**
 * Grille 2027 de Grenoble-Alpes Métropole : arrêté préfectoral n° 38-2026-11-24-00026 du 24 novembre 2026, applicable
 * au 1er janvier 2027 (grenoblealpesmetropole.fr). Saisie ici parce que le jeu ouvert RNLR de data.gouv.fr est figé
 * depuis le 3 décembre 2026. Les communes de chaque zone sont celles de la grille précédente du jeu ouvert.
 */
import type { RentCap } from './rentData.ts';

export const GRENOBLE = 'Grenoble-Alpes Métropole';
export const GRENOBLE_2027_FROM = '2027-01-01';
/** Fin annuelle, comme les autres grilles : une nouvelle grille est attendue au 1er janvier 2028. */
export const GRENOBLE_2027_TO = '2027-12-31';

type Row = [ref: number, max: number, min: number, refMeuble: number, maxMeuble: number, minMeuble: number];
/** Zone → pièces (1 à 4 et plus) → époque (avant 1946, 1946-1970, 1971-1990, après 1990) → loyers en €/m². */
export const GRENOBLE_2027: Record<string, Row[][]> = {
  '1': [
    [[17.0, 20.4, 11.9, 18.4, 22.1, 12.9], [16.4, 19.7, 11.5, 17.8, 21.4, 12.5], [16.2, 19.4, 11.3, 17.6, 21.1, 12.3], [16.6, 19.9, 11.6, 18.0, 21.6, 12.6]],
    [[12.7, 15.2, 8.9, 13.8, 16.6, 9.7], [13.1, 15.7, 9.2, 14.2, 17.0, 9.9], [13.8, 16.6, 9.7, 15.0, 18.0, 10.5], [14.3, 17.2, 10.0, 15.5, 18.6, 10.9]],
    [[11.2, 13.4, 7.8, 12.2, 14.6, 8.5], [11.8, 14.2, 8.3, 12.8, 15.4, 9.0], [11.5, 13.8, 8.1, 12.5, 15.0, 8.8], [12.8, 15.4, 9.0, 13.9, 16.7, 9.7]],
    [[10.5, 12.6, 7.4, 11.4, 13.7, 8.0], [10.9, 13.1, 7.6, 11.8, 14.2, 8.3], [10.9, 13.1, 7.6, 11.8, 14.2, 8.3], [11.9, 14.3, 8.3, 12.9, 15.5, 9.0]],
  ],
  '2': [
    [[14.8, 17.8, 10.4, 16.1, 19.3, 11.3], [15.0, 18.0, 10.5, 16.3, 19.6, 11.4], [15.7, 18.8, 11.0, 17.0, 20.4, 11.9], [16.7, 20.0, 11.7, 18.1, 21.7, 12.7]],
    [[12.5, 15.0, 8.8, 13.6, 16.3, 9.5], [12.0, 14.4, 8.4, 13.0, 15.6, 9.1], [12.3, 14.8, 8.6, 13.3, 16.0, 9.3], [13.3, 16.0, 9.3, 14.4, 17.3, 10.1]],
    [[10.9, 13.1, 7.6, 11.8, 14.2, 8.3], [10.7, 12.8, 7.5, 11.6, 13.9, 8.1], [11.4, 13.7, 8.0, 12.4, 14.9, 8.7], [12.1, 14.5, 8.5, 13.1, 15.7, 9.2]],
    [[9.8, 11.8, 6.9, 10.6, 12.7, 7.4], [10.4, 12.5, 7.3, 11.3, 13.6, 7.9], [10.4, 12.5, 7.3, 11.3, 13.6, 7.9], [11.3, 13.6, 7.9, 12.3, 14.8, 8.6]],
  ],
  'A': [
    [[14.8, 17.8, 10.4, 16.1, 19.3, 11.3], [15.0, 18.0, 10.5, 16.3, 19.6, 11.4], [15.4, 18.5, 10.8, 16.7, 20.0, 11.7], [16.3, 19.6, 11.4, 17.7, 21.2, 12.4]],
    [[12.8, 15.4, 9.0, 13.9, 16.7, 9.7], [12.4, 14.9, 8.7, 13.5, 16.2, 9.5], [13.0, 15.6, 9.1, 14.1, 16.9, 9.9], [13.6, 16.3, 9.5, 14.8, 17.8, 10.4]],
    [[11.0, 13.2, 7.7, 11.9, 14.3, 8.3], [11.1, 13.3, 7.8, 12.0, 14.4, 8.4], [11.1, 13.3, 7.8, 12.0, 14.4, 8.4], [12.3, 14.8, 8.6, 13.3, 16.0, 9.3]],
    [[9.8, 11.8, 6.9, 10.6, 12.7, 7.4], [10.2, 12.2, 7.1, 11.1, 13.3, 7.8], [11.0, 13.2, 7.7, 11.9, 14.3, 8.3], [11.3, 13.6, 7.9, 12.3, 14.8, 8.6]],
  ],
};
const YEARS: [number | null, number | null][] = [[null, 1945], [1946, 1970], [1971, 1990], [1991, null]];

/**
 * Ajoute la grille 2027 aux plafonds de Grenoble lus dans le jeu ouvert et arrête la grille précédente la veille.
 * Sans effet si le jeu ouvert contient déjà une grille qui commence en 2027 ou après.
 */
export function withGrenoble2027(caps: RentCap[]): RentCap[] {
  if (!caps.length || caps.some((c) => c.valid_from >= GRENOBLE_2027_FROM)) return caps;
  const eve = '2026-12-31';
  const places = new Map(caps.filter((c) => c.zone_code && GRENOBLE_2027[c.zone_code]).map((c) => [`${c.insee}|${c.zone_code}`, c]));
  const next = [...places.values()].flatMap((p) => GRENOBLE_2027[p.zone_code!]!.flatMap((epochs, i) => epochs.flatMap((r, e) => [false, true].map((furnished): RentCap => ({
    territory: p.territory, insee: p.insee, zone: p.zone, zone_code: p.zone_code, kind: 'tous', rooms: i + 1,
    year_min: YEARS[e]![0], year_max: YEARS[e]![1], furnished,
    ref: r[furnished ? 3 : 0], max: r[furnished ? 4 : 1], min: r[furnished ? 5 : 2], valid_from: GRENOBLE_2027_FROM, valid_to: GRENOBLE_2027_TO,
  })))));
  return [...caps.map((c) => (!c.valid_to || c.valid_to > eve ? { ...c, valid_to: eve } : c)), ...next];
}
