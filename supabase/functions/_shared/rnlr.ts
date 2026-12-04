/**
 * Plafonds d'encadrement de tous les territoires et contours de leurs zones, d'après le jeu de données ouvert
 * « Encadrement des loyers : loyers de référence de toutes les villes encadrées depuis 2019 » (RNLR, Loyer Conforme,
 * data.gouv.fr, licence ODbL), compilé à partir des arrêtés préfectoraux. Seul l'arrêté publié au recueil des actes
 * administratifs fait foi. Fonctions pures, partagées par la fonction serveur « marche » et l'application
 * (tests/rnlr.test.ts).
 */
import { ENCADREMENT_END, splitCsvLine, type CapKind, type RentCap } from './rentData.ts';

export const RNLR_DATASET = 'encadrement-des-loyers-loyers-de-reference-de-toutes-les-villes-encadrees-depuis-2019';
export const RNLR_BASE = 'https://loyerconforme.com/open-data/encadrement-des-loyers/';
export const RNLR_MENTION = 'Loyer Conforme, d’après les arrêtés préfectoraux d’encadrement des loyers (données ouvertes, licence ODbL)';

/** Identifiant du territoire dans le jeu → nom affiché dans Immo-Zen. */
export const RNLR_TERRITORIES: Record<string, string> = {
  paris: 'Paris', lille: 'Lille, Hellemmes, Lomme', lyon: 'Lyon et Villeurbanne', 'plaine-commune': 'Plaine Commune',
  'est-ensemble': 'Est Ensemble', montpellier: 'Montpellier', bordeaux: 'Bordeaux', grenoble: 'Grenoble-Alpes Métropole', paysbasque: 'Pays basque',
};
/** Fins de validité qui ne sont que la fin prévue de l'expérimentation avant sa prolongation (loi du 21 novembre 2026). */
const OLD_END = new Set(['2026-11-23', '2026-11-24']);
/** En dessous, un fichier est jugé incomplet : rien n'est remplacé. */
export const RNLR_MIN_CAPS = 2000;

export interface RnlrZone { territory: string; zonage: string; zone: string; zone_nom: string; insees: string[]; from: string | null; to: string | null }
export interface ZoneShape {
  zone_code: string; insee: string; unit_code: string | null; unit_name: string | null; partial: boolean;
  valid_from: string | null; valid_to: string | null;
  min_lon: number; min_lat: number; max_lon: number; max_lat: number;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
}

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = (s: string | undefined) => { const v = Number(String(s ?? '').replace(',', '.')); return s != null && s !== '' && Number.isFinite(v) ? v : null; };

function table(text: string): Record<string, string>[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = splitCsvLine(lines[0]!, ',').map((h) => h.trim());
  return lines.slice(1).map((l) => { const v = splitCsvLine(l, ','); return Object.fromEntries(head.map((h, i) => [h, (v[i] ?? '').trim()])); });
}

/** Dernier jour d'une grille annuelle : la veille du même jour un an plus tard. */
export function annualEnd(from: string): string {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Fin de validité d'une grille : celle du jeu, sauf quand elle n'est que l'ancienne fin de l'expérimentation : la grille
 * vaut alors un an (renouvellement annuel de l'arrêté), dans la limite de la fin de l'encadrement.
 */
export function capEnd(from: string, to: string, encadrementEnd: string | null = ENCADREMENT_END): string {
  let end = to && isDate(to) && !OLD_END.has(to) ? to : annualEnd(from);
  if (encadrementEnd && end > encadrementEnd) end = encadrementEnd;
  return end;
}

/** Zones des arrêtés (zones.csv) : communes couvertes par chaque zone, par version du découpage. */
export function parseRnlrZones(text: string): Map<string, RnlrZone> {
  const out = new Map<string, RnlrZone>();
  for (const r of table(text)) {
    if (!r.territoire || !r.zonage || !r.zone) continue;
    out.set(`${r.zonage}|${r.zone}`, {
      territory: r.territoire, zonage: r.zonage, zone: r.zone, zone_nom: r.zone_nom || `Zone ${r.zone}`,
      insees: (r.communes_insee ?? '').split('|').map((x) => x.trim()).filter((x) => /^[0-9AB]{5}$/.test(x)),
      from: isDate(r.zonage_debut ?? '') ? r.zonage_debut! : null, to: isDate(r.zonage_fin ?? '') ? r.zonage_fin! : null,
    });
  }
  return out;
}

/** Communes couvertes en partie seulement (communes.csv). */
export function parseRnlrPartial(text: string): Set<string> {
  return new Set(table(text).filter((r) => /partie/i.test(r.perimetre ?? '') && /^[0-9AB]{5}$/.test(r.code_insee ?? '')).map((r) => r.code_insee!));
}

/** Noms de quartiers parisiens écrits comme dans les données de la Ville de Paris (zone enregistrée dans les fiches). */
const PARIS_NAMES: Record<string, string> = {
  'Arts-et-Métiers': 'Arts-et-Metiers', 'Odéon': 'Odeon', 'Javel': 'Javel 15Art', "Saint-Germain-l'Auxerrois": "St-Germain-l'Auxerrois",
};
export const parisZoneName = (n: string) => PARIS_NAMES[n] ?? n;
/** Arrondissement d'un quartier administratif (4 quartiers par arrondissement, numérotés de 1 à 80). */
export const parisQuartierInsee = (code: number) => `751${String(Math.ceil(code / 4)).padStart(2, '0')}`;

/**
 * Plafonds par territoire (loyers-reference.csv) : une ligne par commune de la zone, par quartier à Paris (inclus avec
 * `paris`, quand la Ville n'a pas encore publié la grille en cours). Grilles encore valables, à venir, ou terminées depuis
 * moins d'un an (dernière grille connue).
 */
export function parseRnlrCaps(text: string, zones: Map<string, RnlrZone>, opts: { today: string; encadrementEnd?: string | null; paris?: boolean }): Map<string, RentCap[]> {
  const keepFrom = addDays(opts.today, -366);
  const out = new Map<string, RentCap[]>();
  for (const r of table(text)) {
    const t = r.territoire ?? '';
    if (!t || (t === 'paris' && !opts.paris) || !RNLR_TERRITORIES[t]) continue;
    const from = r.date_debut ?? '';
    if (!isDate(from)) continue;
    const to = capEnd(from, r.date_fin ?? '', opts.encadrementEnd ?? ENCADREMENT_END);
    if (to < keepFrom) continue;
    const quartier = t === 'paris' ? num(r.quartier_code) : null;
    if (t === 'paris' && !(quartier && quartier >= 1 && quartier <= 80 && r.quartier_nom)) continue;
    const z = zones.get(`${r.zonage}|${r.zone}`);
    if (t !== 'paris' && (!z || !z.insees.length)) continue;
    const rooms = num(r.nombre_pieces), ref = num(r.loyer_reference), max = num(r.loyer_reference_majore), min = num(r.loyer_reference_minore);
    if (!rooms || rooms < 1 || !ref || !max || !min || !(min <= ref && ref <= max)) continue;
    const kind: CapKind = r.type_logement === 'appartement' || r.type_logement === 'maison' ? r.type_logement : 'tous';
    const label = RNLR_TERRITORIES[t]!;
    const list = out.get(label) ?? [];
    const insees = quartier ? [parisQuartierInsee(quartier)] : z!.insees;
    for (const insee of insees) {
      list.push({
        territory: label, insee, zone: quartier ? parisZoneName(r.quartier_nom!) : r.zone_nom || z!.zone_nom, zone_code: quartier ? String(quartier) : r.zone, kind, rooms: Math.min(4, Math.round(rooms)),
        year_min: num(r.annee_construction_min), year_max: num(r.annee_construction_max), furnished: r.meuble === 'true',
        ref, max, min, valid_from: from, valid_to: to,
      });
    }
    out.set(label, list);
  }
  return out;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
type Ring = [number, number][];

function bboxOf(coords: unknown, b = [Infinity, Infinity, -Infinity, -Infinity]): number[] {
  if (Array.isArray(coords) && typeof coords[0] === 'number') {
    const [x, y] = coords as number[];
    b[0] = Math.min(b[0]!, x!); b[1] = Math.min(b[1]!, y!); b[2] = Math.max(b[2]!, x!); b[3] = Math.max(b[3]!, y!);
  } else if (Array.isArray(coords)) for (const c of coords) bboxOf(c, b);
  return b;
}
const roundCoords = (c: unknown): unknown => Array.isArray(c) ? (typeof c[0] === 'number' ? (c as number[]).map(round6) : c.map(roundCoords)) : c;

/** Contours des zones (zonages.geojson) par territoire, découpages en vigueur ou à venir. */
export function parseRnlrShapes(geojson: { features?: { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } | null }[] }, partial: Set<string>, today: string): Map<string, ZoneShape[]> {
  const out = new Map<string, ZoneShape[]>();
  for (const f of geojson.features ?? []) {
    const p = f.properties ?? {};
    const t = String(p.territoire ?? '');
    const g = f.geometry;
    if (!RNLR_TERRITORIES[t] || !g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;
    const insee = String(p.commune_insee ?? '');
    if (!/^[0-9AB]{5}$/.test(insee)) continue;
    const endRaw = String(p.zonage_fin ?? '');
    const validTo = isDate(endRaw) && !OLD_END.has(endRaw) ? endRaw : null;
    if (validTo && validTo < today) continue;
    // Paris : le plafond est relié au quartier administratif (numéro), ailleurs à la zone de l'arrêté
    const zoneCode = t === 'paris' ? String(p.unite_code ?? '') : String(p.zone ?? '');
    if (!zoneCode) continue;
    const [minLon, minLat, maxLon, maxLat] = bboxOf(g.coordinates);
    if (![minLon, minLat, maxLon, maxLat].every((x) => Number.isFinite(x))) continue;
    const startRaw = String(p.zonage_debut ?? '');
    const list = out.get(RNLR_TERRITORIES[t]!) ?? [];
    list.push({
      zone_code: zoneCode, insee, unit_code: p.unite_code != null ? String(p.unite_code) : null, unit_name: p.unite_nom != null ? String(p.unite_nom).slice(0, 200) : null,
      partial: partial.has(insee), valid_from: isDate(startRaw) ? startRaw : null, valid_to: validTo,
      min_lon: round6(minLon!), min_lat: round6(minLat!), max_lon: round6(maxLon!), max_lat: round6(maxLat!),
      geometry: { type: g.type, coordinates: roundCoords(g.coordinates) },
    });
    out.set(RNLR_TERRITORIES[t]!, list);
  }
  return out;
}

// --------------------------------------------------------------------------- point dans un contour

function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPolygon(lon: number, lat: number, rings: Ring[]): boolean {
  if (!rings.length || !inRing(lon, lat, rings[0]!)) return false;
  return !rings.slice(1).some((h) => inRing(lon, lat, h));
}
/** Le point (longitude, latitude) est-il dans le contour ? */
export function contains(shape: Pick<ZoneShape, 'geometry' | 'min_lon' | 'min_lat' | 'max_lon' | 'max_lat'>, lon: number, lat: number): boolean {
  if (lon < shape.min_lon || lon > shape.max_lon || lat < shape.min_lat || lat > shape.max_lat) return false;
  const g = shape.geometry;
  if (g.type === 'Polygon') return inPolygon(lon, lat, g.coordinates as Ring[]);
  return (g.coordinates as Ring[][]).some((poly) => inPolygon(lon, lat, poly));
}

export type ZoneMatch = { status: 'found'; zone_code: string; territory?: string; unit: string | null } | { status: 'hors_zone' } | { status: 'unknown' };

/**
 * Zone d'un logement d'après ses coordonnées, parmi les contours proches du point (toutes communes : une commune associée
 * comme Lomme a son propre code). `coverage` : la commune du logement a des contours, couverts en partie ou non. Dans une
 * commune couverte en partie, un point hors des contours est hors zone ; sans contour (Grenoble) ou en limite de contour,
 * la zone reste à choisir.
 */
export function zoneAt(shapes: (ZoneShape & { territory?: string })[], lon: number, lat: number, today: string, coverage: { partial: boolean } | null): ZoneMatch {
  const live = shapes.filter((s) => (!s.valid_from || s.valid_from <= today) && (!s.valid_to || today <= s.valid_to));
  const hit = live.find((s) => contains(s, lon, lat));
  if (hit) return { status: 'found', zone_code: hit.zone_code, territory: hit.territory, unit: hit.unit_name };
  return coverage?.partial ? { status: 'hors_zone' } : { status: 'unknown' };
}
