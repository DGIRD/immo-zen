/**
 * Calcul du loyer de marché d'un bien : localisation (Base Adresse Nationale), lecture des indicateurs
 * et des plafonds de la commune, puis calcul. Dépendances injectées : testé dans tests/marketRent.test.ts.
 */
import type { PropertyType } from '../data/types.ts';
import type { RentData } from '../data/market.ts';
import type { Located } from './valuation.ts';
import {
  arrondissementCode, capsInForce, capStatusMessage, computeMarketRent, ENCADRED_INSEE, findCap, HORS_ZONE, pickIndicator, segmentFor,
  type CapStatus, type MarketRent,
} from './marketRent.ts';
import { zoneAt } from '../../supabase/functions/_shared/rnlr.ts';

export interface LookupInput {
  address?: string | null; zip?: string | null; city?: string | null;
  property_type?: PropertyType | null; rooms?: number | null; surface?: number | null;
  furnished?: boolean | null; furnishedCoef?: number | null; construction_year?: number | null; rent_zone?: string | null;
  chargesMonthly?: number | null;
}

export interface LookupResult {
  mr: MarketRent;
  insee: string;
  capStatus: CapStatus;
  capMessage: string | null;
  zones: string[];
  /** Zone d'encadrement trouvée d'après l'adresse (HORS_ZONE : hors du périmètre encadré) et unité géographique (quartier, IRIS). */
  detectedZone: { zone: string; unit: string | null } | null;
  /** Commune encadrée dont la zone n'a pas pu être trouvée d'après l'adresse (adresse sans numéro, contour non numérisé). */
  zoneUndetected: boolean;
  /** Territoire encadré dont les plafonds ne sont pas chargés. */
  encadreSansPlafond: string | null;
}

/** Erreur explicative (affichée telle quelle). */
export class MarketRentError extends Error {}

/** Caractéristiques qui déterminent le calcul : un changement relance le calcul automatique. */
export function lookupKey(i: LookupInput): string {
  return JSON.stringify([i.address ?? '', i.zip ?? '', i.city ?? '', i.property_type ?? '', i.rooms ?? null, i.surface ?? null, !!i.furnished,
    i.furnished ? i.furnishedCoef ?? null : null, i.construction_year ?? null, i.rent_zone ?? null, i.chargesMonthly ?? null]);
}

/** Ce qui manque pour lancer le calcul (null : tout est renseigné). */
export function missingForLookup(i: LookupInput): string | null {
  if (!segmentFor(i.property_type, i.rooms)) return 'Le loyer de marché concerne les appartements et les maisons.';
  if (!(i.surface && i.surface > 0)) return 'Renseignez la surface pour obtenir le loyer de marché.';
  if (!i.city?.trim() && !i.zip?.trim()) return 'Renseignez l’adresse (au moins le code postal et la ville) pour obtenir le loyer de marché.';
  return null;
}

export async function lookupMarketRent(i: LookupInput, today: string, deps: {
  locate: (address: string | null | undefined, zip: string | null | undefined, city: string | null | undefined) => Promise<Located | null>;
  rentData: (insees: string[], point?: { lat: number; lon: number } | null) => Promise<RentData | null>;
}): Promise<LookupResult> {
  const missing = missingForLookup(i);
  if (missing) throw new MarketRentError(missing);
  const place = await deps.locate(i.address, i.zip, i.city).catch(() => null);
  if (!place) throw new MarketRentError('Adresse introuvable : vérifiez le code postal et la ville.');
  const arr = arrondissementCode(place.citycode, i.zip);
  const codes = arr ? [arr, place.citycode] : [place.citycode];
  const point = place.lat != null && place.lon != null ? { lat: place.lat, lon: place.lon } : null;
  const data = await deps.rentData(codes, point);
  if (!data) throw new MarketRentError('Loyers de marché indisponibles : la base de données n’est pas à jour (migration du 30/10/2026 à exécuter).');
  const segment = segmentFor(i.property_type, i.rooms)!;
  const insee = codes.find((c) => data.indicators.some((r) => r.insee === c)) ?? codes[0]!;
  const picked = pickIndicator(data.indicators.filter((r) => r.insee === insee), segment);
  if (!picked) throw new MarketRentError(data.indicators.length
    ? 'Pas d’indicateur de loyer pour ce type de logement dans cette commune : saisissez la fourchette à la main.'
    : 'Aucun indicateur de loyer pour cette commune (Carte des loyers non chargée ou commune inconnue) : saisissez la fourchette à la main.');
  // plafonds de l'arrondissement et, à défaut de rattachement, de la commune entière (Paris : 75056)
  const caps = data.caps.filter((c) => c.insee === insee || (codes.includes(c.insee) && c.insee !== insee && !data.caps.some((x) => x.insee === insee)));
  // zone d'après l'adresse, sauf choix explicite : contour qui contient le point, relié au plafond par son code
  let zone = i.rent_zone ?? null;
  let detectedZone: LookupResult['detectedZone'] = null;
  const live = capsInForce(caps, today);
  const multiZone = new Set(live.map((c) => c.zone)).size > 1;
  if (!zone && point && live.length) {
    const m = zoneAt(data.shapes ?? [], point.lon, point.lat, today, data.coverage?.[insee] ?? data.coverage?.[place.citycode] ?? null);
    if (m.status === 'found') {
      const c = live.find((x) => x.zone_code === m.zone_code && (!m.territory || x.territory === m.territory));
      if (c) { zone = c.zone; detectedZone = { zone: c.zone, unit: m.unit }; }
    } else if (m.status === 'hors_zone') { zone = HORS_ZONE; detectedZone = { zone: HORS_ZONE, unit: null }; }
  }
  const found = findCap(caps, { zone, rooms: i.rooms ?? null, year: i.construction_year ?? null, furnished: !!i.furnished, today, kind: i.property_type ?? null, encadrementEnd: data.config.encadrement_end ?? null });
  const mr = computeMarketRent({
    indicator: picked.indicator, fallback: picked.fallback, surface: i.surface!, furnished: !!i.furnished,
    furnishedCoef: i.furnishedCoef ?? data.config.furnished_coef, chargesMonthly: i.chargesMonthly ?? null, cap: found.cap,
    wideThreshold: data.config.rent_wide_threshold,
  });
  const encadre = ENCADRED_INSEE[insee] ?? ENCADRED_INSEE[place.citycode] ?? null;
  return {
    mr, insee, capStatus: found.status, zones: found.zones, detectedZone,
    zoneUndetected: !i.rent_zone && !detectedZone && multiZone,
    capMessage: capStatusMessage(found.status, found.awaitedYear),
    encadreSansPlafond: found.status === 'none' && encadre ? encadre : null,
  };
}
