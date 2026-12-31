import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annualEnd, capEnd, contains, parseRnlrCaps, parseRnlrPartial, parseRnlrShapes, parseRnlrZones, zoneAt } from '../supabase/functions/_shared/rnlr.ts';
import { GRENOBLE, GRENOBLE_2027, withGrenoble2027 } from '../supabase/functions/_shared/capsGrenoble2027.ts';
import { syncMarket, type SyncDeps } from '../supabase/functions/_shared/marketSync.ts';
import type { RentCap } from '../supabase/functions/_shared/rentData.ts';
import { findCap, HORS_ZONE } from '../src/domain/marketRent.ts';
import { lookupMarketRent } from '../src/domain/marketRentLookup.ts';
import { DEFAULT_MARKET_CONFIG } from '../src/data/market.ts';

// extraits du jeu RNLR (Loyer Conforme, data.gouv.fr, décembre 2026)
const CAPS_HEAD = 'territoire,territoire_nom,millesime,date_debut,date_fin,zonage,zone,zone_nom,quartier_code,quartier_nom,type_logement,nombre_pieces,nombre_pieces_libelle,epoque_construction,annee_construction_min,annee_construction_max,meuble,loyer_reference,loyer_reference_majore,loyer_reference_minore,arrete_date,arrete_numero,source_url';
const CAPS = [CAPS_HEAD,
  'bordeaux,Bordeaux,2022,2022-07-15,2023-07-14,bordeaux,1,Zone 1,,,tous,1,1 pièce,avant 1946,,1945,false,18,21.6,12.6,2022-06-20,,https://x',
  'bordeaux,Bordeaux,2025,2025-07-15,2026-07-14,bordeaux,1,Zone 1,,,tous,1,1 pièce,avant 1946,,1945,false,19.1,22.9,13.4,2025-06-20,,https://x',
  'bordeaux,Bordeaux,2026,2026-07-15,2026-11-24,bordeaux,1,Zone 1,,,tous,1,1 pièce,avant 1946,,1945,false,19.2,23,13.4,2026-07-06,,https://x',
  'bordeaux,Bordeaux,2026,2026-07-15,2026-11-24,bordeaux,2,Zone 2,,,tous,1,1 pièce,avant 1946,,1945,false,17.2,20.6,12,2026-07-06,,https://x',
  'est-ensemble,Est Ensemble,2026,2026-06-01,2027-05-31,est-ensemble,308,"Secteur 308 (Bagnolet, Le Pré-Saint-Gervais, Montreuil, Pantin)",,,appartement,2,2 pièces,après 1990,1991,,false,19.5,23.4,13.7,2026-04-28,,https://x',
  'est-ensemble,Est Ensemble,2026,2026-06-01,2027-05-31,est-ensemble,308,"Secteur 308 (Bagnolet, Le Pré-Saint-Gervais, Montreuil, Pantin)",,,maison,2,2 pièces,après 1990,1991,,false,21,25.2,14.7,2026-04-28,,https://x',
  'paris,Paris,2026,2026-07-01,2027-06-30,paris,2,Secteur 2,1,St-Germain-l\'Auxerrois,tous,1,1 pièce,avant 1946,,1945,true,41.2,49.4,28.8,2026-06-12,,https://x',
].join('\n');
const ZONES = ['territoire,territoire_nom,zonage,zonage_debut,zonage_fin,zone,zone_nom,communes_insee,communes_noms,nb_quartiers,nb_geometries,perimetre_note',
  'bordeaux,Bordeaux,bordeaux,2022-07-15,2026-11-24,1,Zone 1,33063,Bordeaux,,25,',
  'bordeaux,Bordeaux,bordeaux,2022-07-15,2026-11-24,2,Zone 2,33063,Bordeaux,,25,',
  'est-ensemble,Est Ensemble,est-ensemble,2021-12-01,2027-05-31,308,"Secteur 308 (Bagnolet, Le Pré-Saint-Gervais, Montreuil, Pantin)",93006|93048|93055|93061,Bagnolet|Montreuil|Pantin|Le Pré-Saint-Gervais,,6,',
].join('\n');
const COMMUNES = 'code_insee,nom,type,commune_parente,departement,departement_nom,epci,epci_nom,territoire,territoire_nom,date_entree_vigueur,perimetre,zones\n38185,Grenoble,commune,,38,Isère,,,grenoble,Grenoble,2025-01-20,partie de la commune,1|2\n33063,Bordeaux,commune,,33,Gironde,,,bordeaux,Bordeaux,2022-07-15,commune entière,1|2|3|4';
const square = (x0: number, y0: number, x1: number, y1: number) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const GEO = { features: [
  { properties: { territoire: 'bordeaux', zone: '1', zonage: 'bordeaux', unite: 'IRIS', unite_nom: 'Saint-Pierre 1', unite_code: '330630101', zonage_debut: '2022-07-15', zonage_fin: '2026-11-24', commune_insee: '33063' }, geometry: { type: 'Polygon', coordinates: square(-0.58, 44.83, -0.56, 44.85) } },
  { properties: { territoire: 'bordeaux', zone: '2', zonage: 'bordeaux', unite: 'IRIS', unite_nom: 'Bastide 2', unite_code: '330630202', zonage_debut: '2022-07-15', zonage_fin: '2026-11-24', commune_insee: '33063' }, geometry: { type: 'MultiPolygon', coordinates: [square(-0.56, 44.83, -0.54, 44.85)] } },
  { properties: { territoire: 'paris', zone: '2', zonage: 'paris', unite: 'quartier administratif', unite_nom: "Saint-Germain-l'Auxerrois", unite_code: '1', zonage_debut: '2019-07-01', zonage_fin: '2027-06-30', commune_insee: '75101' }, geometry: { type: 'Polygon', coordinates: square(2.33, 48.855, 2.35, 48.865) } },
  { properties: { territoire: 'lille', zone: '1', zonage: 'lille-2020', unite_code: 'x', zonage_debut: '2020-03-01', zonage_fin: '2024-03-31', commune_insee: '59350' }, geometry: { type: 'Polygon', coordinates: square(3, 50, 3.1, 50.1) } },
] };

test('fin de validité : ancienne fin de l’expérimentation remplacée par un an de grille', () => {
  assert.equal(annualEnd('2026-07-15'), '2027-07-14');
  assert.equal(capEnd('2026-07-15', '2026-11-24'), '2027-07-14');
  assert.equal(capEnd('2026-06-01', '2027-05-31'), '2027-05-31');
  assert.equal(capEnd('2028-07-01', ''), '2028-11-23', 'au plus tard la fin de l’encadrement');
});

test('plafonds RNLR : une ligne par commune, type de logement, grilles récentes seulement, Paris écarté', () => {
  const caps = parseRnlrCaps(CAPS, parseRnlrZones(ZONES), { today: '2026-12-04' });
  assert.deepEqual([...caps.keys()].sort(), ['Bordeaux', 'Est Ensemble']);
  const bx = caps.get('Bordeaux')!;
  assert.equal(bx.length, 3, 'grille 2022 trop ancienne écartée ; 2025 (fin 14/07/2026) gardée comme dernière grille passée');
  const z1 = bx.find((c) => c.valid_from === '2026-07-15' && c.zone_code === '1')!;
  assert.deepEqual(z1, { territory: 'Bordeaux', insee: '33063', zone: 'Zone 1', zone_code: '1', kind: 'tous', rooms: 1, year_min: null, year_max: 1945,
    furnished: false, ref: 19.2, max: 23, min: 13.4, valid_from: '2026-07-15', valid_to: '2027-07-14' });
  const ee = caps.get('Est Ensemble')!;
  assert.equal(ee.length, 8, '2 grilles (appartement, maison) × 4 communes');
  assert.deepEqual([...new Set(ee.map((c) => c.insee))].sort(), ['93006', '93048', '93055', '93061']);
  assert.equal(ee[0]!.zone, 'Secteur 308 (Bagnolet, Le Pré-Saint-Gervais, Montreuil, Pantin)');
  // grilles distinctes appartement / maison
  const live = ee.filter((c) => c.insee === '93048');
  const appart = findCap(live, { zone: null, rooms: 2, year: 2000, furnished: false, today: '2026-12-04', kind: 'appartement' });
  const maison = findCap(live, { zone: null, rooms: 2, year: 2000, furnished: false, today: '2026-12-04', kind: 'maison' });
  assert.equal(appart.cap?.max, 23.4);
  assert.equal(maison.cap?.max, 25.2);
});

test('contours : point dans un polygone, zone trouvée, commune en partie couverte', () => {
  const partial = parseRnlrPartial(COMMUNES);
  assert.ok(partial.has('38185') && !partial.has('33063'));
  const shapes = parseRnlrShapes(GEO, partial, '2026-12-04');
  assert.deepEqual([...shapes.keys()].sort(), ['Bordeaux', 'Paris'], 'découpage de Lille 2020 terminé écarté');
  const bx = shapes.get('Bordeaux')!;
  assert.equal(bx[0]!.valid_to, null, 'ancienne fin de l’expérimentation ignorée');
  assert.equal(bx[0]!.min_lon, -0.58);
  assert.ok(contains(bx[0]!, -0.57, 44.84));
  assert.ok(!contains(bx[0]!, -0.55, 44.84));
  assert.ok(contains(bx[1]!, -0.55, 44.84), 'MultiPolygon');
  assert.deepEqual(zoneAt(bx, -0.55, 44.84, '2026-12-04', { partial: false }), { status: 'found', zone_code: '2', territory: undefined, unit: 'Bastide 2' });
  assert.deepEqual(zoneAt(bx, -0.70, 44.84, '2026-12-04', { partial: false }), { status: 'unknown' });
  assert.deepEqual(zoneAt([], -0.70, 44.84, '2026-12-04', { partial: true }), { status: 'hors_zone' });
  assert.equal(shapes.get('Paris')![0]!.zone_code, '1', 'Paris : quartier administratif');
});

const ind = { insee: '33063', libgeo: 'Bordeaux', vintage: 2025, segment: 'appart_t1t2' as const, low: 12, mid: 15, high: 19, level: 'commune' as const, r2: 0.7, nb_obs_commune: 900, nb_obs_maille: 900 };
const capOf = (zone: string, code: string, max: number): RentCap => ({ territory: 'Bordeaux', insee: '33063', zone, zone_code: code, kind: 'tous', rooms: 1, year_min: null, year_max: 1945, furnished: false, ref: max / 1.2, max, min: max * 0.6, valid_from: '2026-07-15', valid_to: '2027-07-14' });

test('recherche : zone trouvée d’après l’adresse, choix manuel prioritaire, hors zone', async () => {
  const shapes = [...parseRnlrShapes(GEO, new Set(), '2026-12-04').get('Bordeaux')!].map((s) => ({ ...s, territory: 'Bordeaux' }));
  const data = { indicators: [ind], caps: [capOf('Zone 1', '1', 23), capOf('Zone 2', '2', 20.6)], config: DEFAULT_MARKET_CONFIG, shapes, coverage: { '33063': { partial: false } } };
  const at = (lon: number, lat: number) => async () => ({ citycode: '33063', lat, lon, label: '', precise: true });
  const base = { property_type: 'appartement' as const, rooms: 1, surface: 25, address: '1 rue X', zip: '33000', city: 'Bordeaux', construction_year: 1900 };
  let point: unknown = null;
  const r = await lookupMarketRent(base, '2026-12-04', { locate: at(-0.55, 44.84), rentData: async (_c, p) => { point = p; return data; } });
  assert.deepEqual(point, { lat: 44.84, lon: -0.55 });
  assert.equal(r.capStatus, 'ok');
  assert.deepEqual(r.detectedZone, { zone: 'Zone 2', unit: 'Bastide 2' });
  assert.equal(r.mr.capHc, Math.round(20.6 * 25));
  assert.equal(r.mr.capMax, 20.6);
  const manual = await lookupMarketRent({ ...base, rent_zone: 'Zone 1' }, '2026-12-04', { locate: at(-0.55, 44.84), rentData: async () => data });
  assert.equal(manual.mr.capHc, Math.round(23 * 25), 'zone choisie à la main prioritaire');
  assert.equal(manual.detectedZone, null);
  const lost = await lookupMarketRent(base, '2026-12-04', { locate: at(-0.9, 44.84), rentData: async () => data });
  assert.equal(lost.capStatus, 'zone_needed');
  assert.equal(lost.zoneUndetected, true);
  const imprecise = await lookupMarketRent(base, '2026-12-04', { locate: async () => ({ citycode: '33063', lat: null, lon: null, label: '', precise: false }), rentData: async () => data });
  assert.equal(imprecise.capStatus, 'zone_needed', 'adresse sans numéro : zone à choisir');
  const partial = await lookupMarketRent(base, '2026-12-04', { locate: at(-0.9, 44.84), rentData: async () => ({ ...data, coverage: { '33063': { partial: true } } }) });
  assert.equal(partial.capStatus, 'hors_zone');
  assert.equal(partial.detectedZone?.zone, HORS_ZONE);
});

test('grille terminée sans successeur (hors Paris) : nouveaux plafonds attendus, loyer haut de marché', () => {
  const old = { ...capOf('Zone 1', '1', 23), valid_from: '2025-11-25', valid_to: '2026-11-24' };
  const r = findCap([old], { zone: 'Zone 1', rooms: 1, year: 1900, furnished: false, today: '2026-12-04' });
  assert.equal(r.status, 'not_published');
});

test('synchronisation : plafonds des villes encadrées et contours chargés depuis data.gouv.fr', async () => {
  const many = [CAPS_HEAD, ...Array.from({ length: 1100 }, (_, i) => `bordeaux,Bordeaux,2026,2026-07-15,2026-11-24,bordeaux,${1 + (i % 2)},Zone ${1 + (i % 2)},,,tous,${1 + (i % 4)},x,avant 1946,,1945,${i % 3 === 0},19.2,23,13.4,,,https://x`),
    ...Array.from({ length: 300 }, () => 'est-ensemble,Est Ensemble,2026,2026-06-01,2027-05-31,est-ensemble,308,Secteur 308,,,appartement,2,2 pièces,après 1990,1991,,false,19.5,23.4,13.7,,,https://x')].join('\n');
  const files: Record<string, string> = { 'loyers-reference.csv': many, 'zones.csv': ZONES, 'communes.csv': COMMUNES, 'zonages.geojson': JSON.stringify(GEO) };
  const caps: Record<string, number> = {}, zones: Record<string, number> = {}, state: Record<string, { version: string }> = { 'paris:2026': { version: '2026' }, 'carte:2026:appart': { version: 'x' } };
  const fetchFake = (async (u: string | URL | Request) => {
    const url = String(u);
    if (url.includes('encadrement-des-loyers-loyers-de-reference')) return Response.json({ resources: Object.keys(files).map((f) => ({ url: `https://loyerconforme.com/open-data/encadrement-des-loyers/${f}`, last_modified: '2026-12-03' })) });
    const f = Object.keys(files).find((k) => url.endsWith(`/${k}`));
    if (f) return new Response(files[f]);
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const deps: SyncDeps = {
    fetch: fetchFake, today: '2026-12-04', elapsed: () => 0, budgetMs: 1e6,
    db: {
      state: async () => state, setState: async (s, v) => { state[s] = { version: v }; },
      status: async () => ({ benchmarkOn: null, usuryQuarters: ['2026-Q4', '2027-Q1'], vintages: [2026], caps: [], encadrementEnd: '2028-11-23' }),
      replaceIndicators: async () => 0, insertUsury: async () => {},
      replaceCaps: async (t, rows) => { caps[t] = rows.length; return rows.length; },
      replaceZones: async (t, rows) => { zones[t] = (zones[t] ?? 0) + rows.length; return rows.length; },
      queueReminder: async () => true,
    },
  };
  const r = await syncMarket(deps);
  assert.deepEqual(r.errors.filter((e) => /encadr/.test(e)), []);
  assert.deepEqual(caps, { Bordeaux: 1100, 'Est Ensemble': 1200 });
  assert.deepEqual(zones, { Bordeaux: 2, Paris: 1 });
  assert.ok(r.loaded.some((l) => /Plafonds des villes encadrées : 2300 plafonds/.test(l)));
  assert.ok(state.encadrement);
  // même version : rien n'est rechargé
  for (const k of Object.keys(caps)) delete (caps as Record<string, number>)[k];
  await syncMarket(deps);
  assert.deepEqual(caps, {});
});

test('Paris depuis le jeu ouvert : un plafond par quartier, noms de la Ville, arrondissement', () => {
  const rows = parseRnlrCaps(CAPS + "\nparis,Paris,2026,2026-07-01,2027-06-30,paris,6,Secteur 6,60,Javel,tous,2,2 pièces,avant 1946,,1945,false,30,36,21,2026-06-12,,https://x", parseRnlrZones(ZONES), { today: '2026-12-04', paris: true }).get('Paris')!;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((c) => [c.insee, c.zone, c.zone_code]), [['75101', "St-Germain-l'Auxerrois", '1'], ['75115', 'Javel 15Art', '60']]);
  assert.equal(rows[0]!.furnished, true);
});

test('synchronisation : Paris depuis le jeu ouvert seulement s’il est plus récent que les données de la Ville', async () => {
  const parisRows = Array.from({ length: 2100 }, (_, i) => `paris,Paris,2026,2026-07-01,2027-06-30,paris,2,Secteur 2,${1 + (i % 80)},Q${1 + (i % 80)},tous,${1 + (i % 4)},x,avant 1946,,1945,false,30,36,21,,,https://x`);
  const bx = Array.from({ length: 2100 }, (_, i) => `bordeaux,Bordeaux,2026,2026-07-15,2026-11-24,bordeaux,1,Zone 1,,,tous,${1 + (i % 4)},x,avant 1946,,1945,false,19.2,23,13.4,,,https://x`);
  const files: Record<string, string> = { 'loyers-reference.csv': [CAPS_HEAD, ...bx, ...parisRows].join('\n'), 'zones.csv': ZONES, 'communes.csv': COMMUNES, 'zonages.geojson': JSON.stringify(GEO) };
  const run = async (state: Record<string, { version: string }>) => {
    const caps: Record<string, number> = {};
    const r = await syncMarket({
      fetch: (async (u: string | URL | Request) => {
        const url = String(u);
        if (url.includes('encadrement-des-loyers-loyers-de-reference')) return Response.json({ resources: [] });
        const f = Object.keys(files).find((k) => url.endsWith(`/${k}`));
        return f ? new Response(files[f]) : new Response('[]', { status: 200 });
      }) as typeof fetch,
      today: '2026-12-04', elapsed: () => 0, budgetMs: 1e6,
      db: {
        state: async () => state, setState: async (s, v) => { state[s] = { version: v }; },
        status: async () => ({ benchmarkOn: null, usuryQuarters: ['2026-Q4', '2027-Q1'], vintages: [2026], caps: [], encadrementEnd: '2028-11-23' }),
        replaceIndicators: async () => 0, insertUsury: async () => {}, replaceCaps: async (t, rows) => { caps[t] = rows.length; return rows.length; },
        replaceZones: async (_t, rows) => rows.length, queueReminder: async () => true,
      },
    });
    return { caps, r };
  };
  const a = await run({ 'paris:2025': { version: '2025' }, 'carte:2026:appart': { version: 'x' } });
  assert.equal(a.caps.Paris, 2100, 'Ville : 2025 seulement ; jeu ouvert : 2026');
  assert.ok(a.r.loaded.some((l) => /Plafonds de Paris 2026 : 2100 plafonds \(arrêté préfectoral/.test(l)));
  const b = await run({ 'paris:2026': { version: '2026' }, 'carte:2026:appart': { version: 'x' } });
  assert.equal(b.caps.Paris, undefined, 'Ville à jour : priorité à la Ville');
});

test('Grenoble 2027 : grille ajoutée au jeu ouvert figé', () => {
  const old: RentCap = { territory: GRENOBLE, insee: '38185', zone: 'Grenoble zone 1', zone_code: '1', kind: 'tous', rooms: 1, year_min: null, year_max: 1945, furnished: false, ref: 16.7, max: 20, min: 11.7, valid_from: '2026-01-20', valid_to: '2027-01-19' };
  const caps = withGrenoble2027([old, { ...old, insee: '38057', zone: 'Zone A', zone_code: 'A' }]);
  assert.equal(caps.length, 2 + 2 * 32);
  const at = (today: string, furnished = false) => findCap(caps.filter((c) => c.insee === '38185'), { zone: null, rooms: 1, year: 1930, furnished, today }).cap!.max;
  assert.equal(at('2026-12-31'), 20);
  assert.deepEqual([at('2027-01-01'), at('2027-01-01', true)], [20.4, 22.1]);
  // majoré = référence + 20 %, minoré = référence − 30 %, au dixième près
  for (const r of Object.values(GRENOBLE_2027).flat(2)) for (const i of [0, 3]) {
    assert.ok(Math.abs(r[i]! * 1.2 - r[i + 1]!) < 0.051 && Math.abs(r[i]! * 0.7 - r[i + 2]!) < 0.051, r.join(' '));
  }
  assert.equal(withGrenoble2027(caps), caps, 'pas ajoutée deux fois');
  assert.deepEqual(withGrenoble2027([]), []);
});
