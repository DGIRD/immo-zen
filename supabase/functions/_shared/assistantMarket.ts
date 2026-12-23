/** Assistant : loyer de marché et plafond d'encadrement d'un logement (même calcul que le panneau « Loyer de marché » d'une fiche). */
import type { RentData } from '../../../src/data/market.ts';
import { capsInForce, RELIABILITY_LABELS, type RentCap } from '../../../src/domain/marketRent.ts';
import { lookupMarketRent, MarketRentError } from '../../../src/domain/marketRentLookup.ts';
import type { Located } from '../../../src/domain/valuation.ts';
import type { MarketRentInput } from './assistantAgent.ts';

export async function marketRentView(i: MarketRentInput, today: string, deps: {
  locate: (address: string | null | undefined, zip: string | null | undefined, city: string | null | undefined) => Promise<Located | null>;
  rentData: (insees: string[], point?: { lat: number; lon: number } | null) => Promise<RentData | null>;
}): Promise<string> {
  let caps: RentCap[] = [];
  try {
    const r = await lookupMarketRent(i, today, { locate: deps.locate, rentData: async (codes, point) => { const d = await deps.rentData(codes, point); caps = d?.caps ?? []; return d; } });
    // plafond exact si la zone et la période sont connues ; sinon l'écart entre le plafond le plus bas et le plus haut de la commune
    const kind = i.property_type === 'maison' ? 'maison' : 'appartement';
    const own = caps.some((c) => c.insee === r.insee) ? caps.filter((c) => c.insee === r.insee) : caps;
    const year = i.construction_year;
    const fits = capsInForce(own, today).filter((c) => c.rooms === Math.min(4, i.rooms) && c.furnished === i.furnished && (!c.kind || c.kind === 'tous' || c.kind === kind)
      && (!r.detectedZone || c.zone === r.detectedZone.zone) && (!year || ((c.year_min === null || year >= c.year_min) && (c.year_max === null || year <= c.year_max))));
    const max = fits.map((c) => Math.floor(c.max * i.surface));
    return JSON.stringify({
      commune: r.mr.libgeo, surface: i.surface, pieces: i.rooms, meuble: i.furnished,
      loyer_de_marche_charges_comprises: { bas: r.mr.low, moyen: r.mr.mid, haut: r.mr.high }, fiabilite: RELIABILITY_LABELS[r.mr.reliability], source: `Carte des loyers ${r.mr.vintage}`,
      encadrement: r.mr.capHc !== null
        ? { plafond_hors_charges: r.mr.capHc, zone: r.detectedZone?.unit ?? r.mr.capZone, territoire: r.mr.capTerritory }
        : max.length ? { plafond_hors_charges_entre: [Math.min(...max), Math.max(...max)], explication: 'selon le quartier et l’année de construction : donner l’adresse avec le numéro et l’année pour le plafond exact' }
        : { plafond: null, explication: r.capMessage ?? (r.encadreSansPlafond ? `Commune encadrée (${r.encadreSansPlafond}), plafonds non chargés.` : 'Pas d’encadrement connu dans cette commune.') },
      rappel: 'Ordre de grandeur, pas une expertise. Seul l’arrêté publié fait foi. Un complément de loyer est possible dans certains cas.',
    });
  } catch (e) {
    if (e instanceof MarketRentError) return JSON.stringify({ calcul: null, raison: e.message });
    throw e;
  }
}
