/**
 * Dossier de création de SCI au format du guichet unique de l'INPI (API « mandataire ») : contenu de la formalité,
 * pièces avec leur code, et contrôles avant dépôt. Rien n'est envoyé ici : ce module prépare et vérifie.
 *
 * Sources : contrat d'interface de juin 2026, dictionnaire de données et catégorisation des activités de décembre 2026
 * (https://www.inpi.fr/ressources/formalites-dentreprises/acces-aux-api-guichet-unique). Le dictionnaire ne dit pas
 * tout ce qui est obligatoire : les choix marqués « à confirmer » le seront sur l'environnement de démonstration
 * (voir docs/DEPOT-INPI.md).
 */
import { COMMUNES_URL, GEOCODE_URL } from './address.ts';
import { NATIONALITES, PAYS, PAYS_INSEE, TYPES_VOIE } from './inpiCodes.ts';
import { beneficialOwners, confidentialAddresses, managerPeople, requiredPieces, type SciDossier } from './sciDossier.ts';
import { capitalOf, fullName, isCompany, personName, rightsOf, totalParts, votingPower, type Partner, type ThirdManager } from './sciStatutes.ts';
import type { SciPiece } from '../data/sciDossiers.ts';

/** Adresse française découpée comme l'attend le guichet unique (BlocAdresse). */
export interface InpiAddress {
  codePays: 'FRA'; codePostal: string; commune: string; codeInseeCommune: string;
  numVoie?: string; indiceRepetition?: string; typeVoie?: string; voie?: string;
}
/** Lieu de naissance : commune française (code INSEE) ou pays étranger (code 99xxx). */
export interface InpiBirthPlace { codeInseeGeographique: string; lieuDeNaissance: string; paysNaissance: string; codePostalNaissance?: string }
/** Adresses et lieux de naissance reconnus, par texte saisi dans le dossier (null : non reconnu). */
export interface InpiPlaces { addresses: Record<string, InpiAddress | null>; births: Record<string, InpiBirthPlace | null> }
export interface InpiPublication { journal: string; date: string }

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const index = (table: Record<string, string>) => new Map(Object.entries(table).map(([code, label]) => [norm(label), code]));
const byNationality = index(NATIONALITES);
const byBirthCountry = index(PAYS_INSEE);
const byStreetType = index(TYPES_VOIE);

/** Nationalité saisie (« française », « Français », « FRANCAISE ») → code, ou null si elle n'est pas reconnue. */
export function nationalityCode(text: string): string | null {
  const t = norm(text);
  if (!t) return null;
  // libellés du dictionnaire au féminin : on essaie aussi le féminin d'un masculin (« italien » → « italienne »)
  for (const x of [t, `${t}E`, `${t}NE`]) { const c = byNationality.get(x); if (c) return c; }
  return null;
}

/** Téléphone au format national sans séparateur (« 0612345678 »), ou null. */
export function nationalPhone(text: string | undefined): string | null {
  const t = (text ?? '').replace(/[\s.\-()]/g, '').replace(/^(\+|00)33(0)?/, '0');
  return /^0[1-9]\d{8}$/.test(t) ? t : null;
}

/** « 12 bis » → numéro et indice de répétition. */
function splitNumber(s: string): { numVoie?: string; indiceRepetition?: string } {
  const m = s.trim().match(/^(\d+)\s*(bis|ter|quater|quinquies|[a-z])?$/i);
  if (!m) return {};
  const x = m[2]?.toUpperCase();
  return { numVoie: m[1]!, ...(x ? { indiceRepetition: x.length > 1 ? x[0]! : x } : {}) };
}

/** « Rue des Lilas » → type de voie codé et nom ; type inconnu : tout reste dans le nom de la voie. */
export function splitStreet(street: string): { typeVoie?: string; voie: string } {
  const words = street.trim().split(/\s+/);
  for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
    const code = byStreetType.get(norm(words.slice(0, n).join(' ')));
    if (code) return { typeVoie: code, voie: words.slice(n).join(' ') };
  }
  return { voie: street.trim() };
}

interface BanFeature { properties?: { score?: number; type?: string; housenumber?: string; street?: string; name?: string; postcode?: string; city?: string; citycode?: string } }

/**
 * Réponse du service d'adresses → adresse découpée. Refusée si le score est faible, si la ville seule est reconnue,
 * ou si le numéro et le code postal saisis ne sont pas ceux trouvés : mieux vaut signaler qu'envoyer une autre adresse.
 */
export function addressFromBan(text: string, json: unknown): InpiAddress | null {
  const p = (json as { features?: BanFeature[] } | null)?.features?.[0]?.properties;
  if (!p?.postcode || !p.city || !p.citycode || (p.score ?? 0) < 0.6 || p.type === 'municipality') return null;
  const zip = text.match(/\b\d{5}\b/g)?.pop();
  if (zip && zip !== p.postcode) return null;
  const typed = text.trim().match(/^(\d+)(?!\d)/)?.[1];
  if (typed && typed.length < 5 && splitNumber(p.housenumber ?? '').numVoie !== typed) return null;
  return { codePays: 'FRA', codePostal: p.postcode, commune: p.city, codeInseeCommune: p.citycode, ...splitNumber(p.housenumber ?? ''), ...splitStreet(p.street ?? p.name ?? '') };
}

/** « Casablanca (Maroc) » → pays étranger ; null si le texte entre parenthèses n'est pas un pays. */
export function foreignBirthPlace(text: string): InpiBirthPlace | null {
  const m = text.trim().match(/^(.*?)\s*\(([^)]+)\)$/);
  const code = m && byBirthCountry.get(norm(m[2]!));
  return m && code ? { codeInseeGeographique: code, lieuDeNaissance: m[1]!.trim(), paysNaissance: PAYS_INSEE[code]! } : null;
}

interface Commune { nom: string; code: string; codeDepartement?: string; codesPostaux?: string[] }
/** Commune de naissance parmi les réponses : même nom et, s'il est saisi, même département ; ambiguë → null. */
export function birthFromCommunes(text: string, list: Commune[]): InpiBirthPlace | null {
  const m = text.trim().match(/^(.*?)\s*(?:\(\s*(\d[\dAB]\d?)\d{0,2}\s*\))?$/i);
  const name = norm(m?.[1] ?? '');
  const dep = m?.[2]?.toUpperCase();
  const hits = list.filter((c) => norm(c.nom) === name && (!dep || c.codeDepartement === dep || c.codeDepartement === dep.slice(0, 2)));
  if (hits.length !== 1) return null;
  const c = hits[0]!;
  return { codeInseeGeographique: c.code, lieuDeNaissance: c.nom, paysNaissance: 'FRANCE', ...(c.codesPostaux?.length === 1 ? { codePostalNaissance: c.codesPostaux[0]! } : {}) };
}

const naturalPartners = (d: SciDossier) => d.partners.filter((p) => !isCompany(p));
const controllersOf = (d: SciDossier) => d.partners.filter(isCompany).flatMap((p) => p.controllers ?? []);
const third = (d: SciDossier) => (d.thirdManager && d.managers.includes(personName(d.thirdManager)) ? d.thirdManager : null);

/** Adresses et lieux de naissance du dossier à faire reconnaître. */
export function placesOf(d: SciDossier): { addresses: string[]; births: string[] } {
  const people = [...naturalPartners(d), ...controllersOf(d), ...(third(d) ? [third(d)!] : [])];
  const uniq = (l: (string | undefined)[]) => [...new Set(l.map((x) => x?.trim() ?? '').filter(Boolean))];
  return {
    addresses: uniq([d.seat, ...people.map((p) => p.address), ...d.partners.filter(isCompany).map((p) => p.company?.seat)]),
    births: uniq(people.map((p) => p.birthPlace)),
  };
}

/** Reconnaît les adresses (Base Adresse Nationale) et les communes de naissance. Service indisponible → exception. */
export async function resolvePlaces(d: SciDossier, get: (url: string) => Promise<unknown>): Promise<InpiPlaces> {
  const { addresses, births } = placesOf(d);
  const [a, b] = await Promise.all([
    Promise.all(addresses.map(async (t) => [t, addressFromBan(t, await get(`${GEOCODE_URL}?${new URLSearchParams({ q: t, limit: '1' })}`))] as const)),
    Promise.all(births.map(async (t) => {
      const foreign = foreignBirthPlace(t);
      if (foreign) return [t, foreign] as const;
      const name = t.replace(/\s*\(.*$/, '');
      return [t, birthFromCommunes(t, await get(`${COMMUNES_URL}?${new URLSearchParams({ nom: name, fields: 'nom,code,codeDepartement,codesPostaux', boost: 'population', limit: '30' })}`) as Commune[])] as const;
    })),
  ]);
  return { addresses: Object.fromEntries(a), births: Object.fromEntries(b) };
}

const at = <T>(map: Record<string, T | null>, text: string | undefined) => map[text?.trim() ?? ''] ?? null;
const round = (n: number) => Math.round(n * 100) / 100;

type Person = Pick<ThirdManager, 'civility' | 'firstName' | 'lastName' | 'birthName' | 'birthDate' | 'birthPlace' | 'nationality' | 'address'>;
const MARITAL: Record<Partner['marital'], string> = { celibataire: '1', divorce: '2', veuf: '3', marie_communaute: '4', marie_separation: '4', pacse: '5' };
/** Prénoms séparés par des virgules, sinon par des espaces (un prénom composé garde son trait d'union). */
const firstNames = (s: string) => s.trim().split(s.includes(',') ? /\s*,\s*/ : /\s+/).filter(Boolean);

function individual(p: Person, places: InpiPlaces, marital?: Partner['marital']) {
  const birth = at(places.births, p.birthPlace);
  const code = nationalityCode(p.nationality);
  const maiden = p.birthName?.trim();
  return {
    descriptionPersonne: {
      nom: maiden || p.lastName.trim(), ...(maiden && norm(maiden) !== norm(p.lastName) ? { nomUsage: p.lastName.trim() } : {}),
      prenoms: firstNames(p.firstName), genre: p.civility === 'Mme' ? '2' : '1', dateDeNaissance: p.birthDate, ...(birth ?? {}),
      ...(code ? { codeNationalite: code, nationalite: NATIONALITES[code] } : {}), ...(marital ? { situationMatrimoniale: MARITAL[marital] } : {}),
    },
    adresseDomicile: at(places.addresses, p.address),
  };
}

/** Rôles du dictionnaire. À confirmer en démonstration pour une société civile. */
const ROLE = { gerantAssocie: '29', gerant: '30', associe: '75' };

function powers(d: SciDossier, places: InpiPlaces) {
  const owners = new Set(beneficialOwners(d).map((b) => b.name));
  const out: Record<string, unknown>[] = d.partners.map((p) => {
    const name = fullName(p);
    const manager = d.managers.includes(name);
    const base = { roleEntreprise: manager ? ROLE.gerantAssocie : ROLE.associe, isRepresentantLegal: manager };
    if (!isCompany(p)) return { ...base, typeDePersonne: 'INDIVIDU', beneficiaireEffectif: owners.has(name), individu: individual(p, places, p.marital) };
    const c = p.company!;
    return {
      ...base, typeDePersonne: 'ENTREPRISE', beneficiaireEffectif: false,
      entreprise: { denomination: c.name.trim(), siren: c.siren.replace(/\D/g, ''), pays: PAYS.FRA, lieuRegistre: c.rcsCity.trim() },
      adresseEntreprise: at(places.addresses, c.seat),
    };
  });
  const t = third(d);
  if (t) out.push({ roleEntreprise: ROLE.gerant, isRepresentantLegal: true, typeDePersonne: 'INDIVIDU', beneficiaireEffectif: owners.has(personName(t)), individu: individual(t, places) });
  return out;
}

/** Détention d'un bénéficiaire effectif, en % du capital et des voix, par mode de détention. */
export interface InpiHolding {
  name: string; capital: { full: number; bare: number; indirectFull: number; indirectBare: number; total: number };
  vote: { full: number; bare: number; usufruct: number; indirect: number; total: number }; legalRepresentative: boolean;
}
export function holdings(d: SciDossier): InpiHolding[] {
  const total = totalParts(d);
  if (!total) return [];
  const pct = (n: number) => (n / total) * 100;
  const votes = votingPower(d);
  return beneficialOwners(d).map((b) => {
    const h: InpiHolding = { name: b.name, capital: { full: 0, bare: 0, indirectFull: 0, indirectBare: 0, total: 0 }, vote: { full: 0, bare: 0, usufruct: 0, indirect: 0, total: 0 }, legalRepresentative: b.reason.startsWith('représentant légal') };
    d.partners.forEach((p, k) => {
      const r = rightsOf(d, k);
      if (!isCompany(p)) {
        if (fullName(p) !== b.name) return;
        h.capital.full += pct(r.full); h.capital.bare += pct(r.bare); h.vote.full += pct(r.full);
        // voix des parts démembrées : la plus large des deux catégories de décisions
        const extra = Math.max(votes[k]!.ordinary, votes[k]!.extraordinary) - r.full;
        if (r.bare > 0) h.vote.bare += pct(Math.min(extra, r.bare));
        if (r.usufruct > 0) h.vote.usufruct += pct(Math.max(0, extra - r.bare));
        return;
      }
      for (const c of p.controllers ?? []) {
        if (c.name.trim() !== b.name) continue;
        const share = (Number(c.pct) || 0) / 100;
        h.capital.indirectFull += pct(r.full) * share; h.capital.indirectBare += pct(r.bare) * share;
        h.vote.indirect += pct(Math.max(votes[k]!.ordinary, votes[k]!.extraordinary)) * share;
      }
    });
    const c = h.capital, v = h.vote;
    c.total = c.full + c.bare + c.indirectFull + c.indirectBare; v.total = v.full + v.bare + v.usufruct + v.indirect;
    for (const o of [c, v] as Record<string, number>[]) for (const k of Object.keys(o)) o[k] = round(o[k]!);
    return h;
  });
}

function owners(d: SciDossier, places: InpiPlaces) {
  return holdings(d).map((h) => {
    const p = naturalPartners(d).find((x) => fullName(x) === h.name) ?? (third(d) && personName(third(d)!) === h.name ? third(d) : null);
    const c = p ? null : controllersOf(d).find((x) => x.name.trim() === h.name);
    // personne derrière une société : le dossier n'a qu'un nom complet, signalé par inpiCheck
    const who = p ? individual(p, places) : {
      descriptionPersonne: {
        nom: h.name, dateDeNaissance: c?.birthDate, ...(at(places.births, c?.birthPlace) ?? {}),
        ...(c && nationalityCode(c.nationality) ? { codeNationalite: nationalityCode(c.nationality) } : {}),
      },
      adresseDomicile: at(places.addresses, c?.address),
    };
    const { capital: k, vote: v } = h;
    const byLaw = h.legalRepresentative;
    return {
      beneficiaire: who,
      modalite: byLaw ? { modalitesDeControle: ['0'], beneficiaireRepresentantLegal: true } : {
        modalitesDeControle: ['1'], beneficiaireRepresentantLegal: false,
        detention25pCapital: k.total > 25, detentionPartTotale: k.total,
        detentionPartDirecte: k.full + k.bare > 0, partsDirectesPleinePropriete: k.full, partsDirectesNuePropriete: k.bare,
        detentionPartIndirecte: k.indirectFull + k.indirectBare > 0, detentionCapitalIndirectesPersonnesMorales: k.indirectFull + k.indirectBare > 0,
        partsIndirectesPersonnesMorales: round(k.indirectFull + k.indirectBare), partsIndirectesPmoralesPleinePropriete: k.indirectFull, partsIndirectesPmoralesNuePropriete: k.indirectBare,
        detention25pDroitVote: v.total > 25, detentionVoteTotal: v.total,
        detentionVoteDirecte: v.full + v.bare + v.usufruct > 0, voteDirectePleinePropriete: v.full, voteDirecteNuePropriete: v.bare, voteDirecteUsufruit: v.usufruct,
        detentionVoteIndirecte: v.indirect > 0, detentionVoteIndirectePersonnesMorales: v.indirect > 0,
        voteIndirectePersonnesMorales: v.indirect, voteIndirectePmoralesPleinePropriete: v.indirect,
      },
    };
  });
}

/** Clôture « MM-JJ » → « JJMM ». */
const closing = (yearEnd: string) => { const m = yearEnd.match(/^(\d{2})-(\d{2})$/); return m ? `${m[2]}${m[1]}` : ''; };

/** Corps de la formalité de création (POST /api/formalities), sans le contenu des pièces. */
export function inpiFormality(d: SciDossier, places: InpiPlaces, opts: { reference: string; publication?: InpiPublication | null }) {
  const seat = at(places.addresses, d.seat);
  const domiciled = d.seatType === 'domiciliation';
  const is = d.taxRegime === 'is';
  const phone = nationalPhone(d.phone);
  const contact = { mail: d.email?.trim(), ...(phone ? { telephone: phone, phoneCode: '+33' } : {}) };
  const host = domiciled ? { denomination: d.domiciliataire?.trim() } : undefined;
  return {
    companyName: d.name.trim(), referenceMandataire: opts.reference, nomDossier: d.name.trim(),
    typeFormalite: 'C', typePersonne: 'M', diffusionINSEE: 'O',
    content: {
      succursaleOuFiliale: 'AVEC_ETABLISSEMENT', formeExerciceActivitePrincipale: 'GESTION_DE_BIENS',
      natureCreation: { dateCreation: d.signDate, societeEtrangere: false, formeJuridique: '6540', etablieEnFrance: true, salarieEnFrance: false, relieeEntrepriseAgricole: false, entrepriseAgricole: false },
      personneMorale: {
        identite: {
          entreprise: { denomination: d.name.trim(), formeJuridique: '6540' },
          description: {
            objet: 'Acquisition, gestion, administration et location de tous biens et droits immobiliers', duree: d.duration,
            dateClotureExerciceSocial: closing(d.yearEnd), ...(d.firstYearEnd ? { datePremiereCloture: d.firstYearEnd } : {}),
            montantCapital: capitalOf(d), deviseCapital: 'EUR', capitalVariable: false, typeDeStatuts: '2', natureDesActivite: 'CIVIL',
            ess: false, societeMission: false, indicateurOrigineFusionScission: false, indicateurEtablissementsEtrangers: false, indicateurAssocieUnique: false,
          },
          ...(opts.publication ? { publicationLegale: { datePublication: opts.publication.date, journalPublication: opts.publication.journal } } : {}),
          contactCorrespondance: contact,
        },
        adresseEntreprise: { caracteristiques: { ambulant: false, domiciliataire: domiciled, indicateurDomicileEntrepreneur: d.seatType === 'domicile' }, adresse: seat, ...(host ? { entrepriseDomiciliataire: host } : {}) },
        composition: { pouvoirs: powers(d, places) },
        etablissementPrincipal: {
          descriptionEtablissement: { rolePourEntreprise: '2', indicateurEtranger: false, indicateurDomiciliataire: domiciled, activiteNonSedentaire: false, indicateurEtablissementPrincipal: true, statutPourFormalite: '1' },
          adresse: seat, ...(host ? { domiciliataire: host, adresseDomiciliataire: seat } : {}),
          effectifSalarie: { presenceSalarie: false, emploiPremierSalarie: false },
          activites: [{
            indicateurPrincipal: true, rolePrincipalPourEntreprise: true, dateDebut: d.startDate, exerciceActivite: 'P', indicateurNonSedentaire: false, formeExercice: 'GESTION_DE_BIENS',
            // nomenclature INPI : location de biens immobiliers loués nus, à titre non professionnel (à confirmer)
            categorisationActivite1: '07', categorisationActivite2: '06', categorisationActivite3: '01', categorisationActivite4: '05',
            precisionActivite: '20', descriptionDetaillee: is ? 'Acquisition, gestion et location de biens immobiliers' : 'Acquisition, gestion et location nue de biens immobiliers',
            origine: { typeOrigine: '1' },
          }],
        },
        optionsFiscales: {
          regimeImpositionBenefices: is ? '114' : '120', ...(is ? { optionParticuliereRegimeBenefice: '211' } : {}),
          regimeImpositionTVA: d.vatOption ? '312' : '316', ...(d.vatOption ? { periodiciteEtOptionsParticulieresTVA: '411' } : {}),
          dateClotureExerciceComptable: closing(d.yearEnd),
        },
        beneficiairesEffectifs: owners(d, places),
      },
    },
  };
}

export interface InpiAttachment {
  key: string; label: string;
  /** Code de la pièce (typeDocument) et précision (sousTypeDocument) du dictionnaire. */
  type: string; subType?: string;
  /** Pièce déposée, à produire par Immo-Zen (version publique des statuts), ou manquante. */
  source: 'depose' | 'genere' | 'manquante';
  /** Pièce non publiée au registre (elle doit alors avoir sa version publique). */
  confidential: boolean; path?: string;
}

/** Pièces du dépôt et leur code INPI. Les pièces facultatives absentes ne sont pas listées. */
export function inpiAttachments(d: SciDossier, pieces: Record<string, SciPiece>): InpiAttachment[] {
  const hidden = confidentialAddresses(d).length > 0;
  const managers = new Set(managerPeople(d).map((m) => m.name));
  const out: InpiAttachment[] = [];
  const add = (key: string, label: string, type: string, subType?: string, confidential = false) =>
    out.push({ key, label, type, ...(subType ? { subType } : {}), confidential, source: pieces[key] ? 'depose' : 'manquante', ...(pieces[key] ? { path: pieces[key]!.path } : {}) });
  for (const x of requiredPieces(d)) {
    if (x.optional && !pieces[x.key]) continue;
    if (x.key === 'statuts') {
      add(x.key, x.label, 'PJ_01', 'PJPM0001', hidden);
      if (hidden) out.push({ key: 'statuts-publics', label: 'Statuts, version où les adresses personnelles sont masquées', type: 'PJ_01', subType: 'PJPM0001', confidential: false, source: d.mode === 'modele' ? 'genere' : 'manquante' });
    } else if (x.key === 'siege') add(x.key, x.label, d.seatType === 'domiciliation' ? 'PJ_29' : d.seatType === 'domicile' ? 'PJ_26' : 'PJ_25', 'PJPM0021');
    else if (x.key.startsWith('kbis-')) add(x.key, x.label, 'PJ_20');
    else if (x.key.startsWith('id-')) add(x.key, x.label, 'PJ_11', managers.has(x.key.slice(3)) ? 'PJPM0016' : 'PJPM0014');
    else if (x.key.startsWith('dnc-')) add(x.key, x.label, 'PJ_63', 'PJPM0055');
    else if (x.key === 'pouvoir') add(x.key, x.label, 'PJ_51', 'PJPM0034');
    else if (x.key === 'fonds') add(x.key, x.label, 'PJ_06');
  }
  add('annonce', 'Attestation de parution de l’annonce légale', 'PJ_08', 'PJPM0012');
  return out;
}

/** Journal et date de parution écrits dans l'historique à la commande de l'annonce. */
export function publicationFromEvents(events: { status: string; note: string | null }[]): Partial<InpiPublication> {
  const note = [...events].reverse().find((e) => e.status === 'annonce' && e.note)?.note ?? '';
  const journal = note.match(/Annonce commandée dans (.+?)(?:, parution prévue|\. L’attestation|$)/)?.[1];
  const day = note.match(/parution prévue le (\d{2})\/(\d{2})\/(\d{4})/);
  return { ...(journal ? { journal } : {}), ...(day ? { date: `${day[3]}-${day[2]}-${day[1]}` } : {}) };
}

/** Points à régler avant dépôt (blocking) et points à relire (review). */
export interface InpiCheck { blocking: string[]; review: string[] }

export function inpiCheck(d: SciDossier, places: InpiPlaces, attachments: InpiAttachment[], publication: Partial<InpiPublication> | null, today: string): InpiCheck {
  const blocking: string[] = [], review: string[] = [];
  const people: { name: string; address: string; birthPlace: string; nationality: string }[] = [
    ...naturalPartners(d).map((p) => ({ name: fullName(p), address: p.address, birthPlace: p.birthPlace, nationality: p.nationality })),
    ...(third(d) ? [{ ...third(d)!, name: personName(third(d)!) }] : []), ...controllersOf(d),
  ];
  if (!at(places.addresses, d.seat)) blocking.push(`Adresse du siège non reconnue : « ${d.seat.trim() || 'vide'} ». Elle doit indiquer le numéro, la voie, le code postal et la ville.`);
  for (const p of people) {
    if (!at(places.addresses, p.address)) blocking.push(`${p.name} : adresse non reconnue (« ${p.address.trim() || 'vide'} »).`);
    if (!at(places.births, p.birthPlace)) blocking.push(`${p.name} : lieu de naissance non reconnu (« ${p.birthPlace.trim() || 'vide'} »). Attendu : « commune (département) » ou « ville (pays) ».`);
    if (!nationalityCode(p.nationality)) blocking.push(`${p.name} : nationalité non reconnue (« ${p.nationality.trim() || 'vide'} »).`);
  }
  for (const p of d.partners.filter(isCompany)) {
    if (!/^\d{9}$/.test((p.company?.siren ?? '').replace(/\s/g, ''))) blocking.push(`${fullName(p)} : SIREN de 9 chiffres attendu.`);
    if (!at(places.addresses, p.company?.seat)) blocking.push(`${fullName(p)} : adresse du siège non reconnue.`);
  }
  for (const m of d.managers) {
    const p = d.partners.find((x) => isCompany(x) && fullName(x) === m);
    if (p) review.push(`${m} est gérant : son représentant (${p.company?.representative || 'non indiqué'}) reste à saisir à la main au guichet unique.`);
  }
  if (!closing(d.yearEnd)) blocking.push('Date de clôture de l’exercice invalide.');
  if (!d.signDate) blocking.push('Date de signature des statuts manquante.');
  if (!publication?.journal?.trim() || !publication.date) blocking.push('Journal et date de parution de l’annonce légale à indiquer.');
  else if (publication.date > today) blocking.push(`Annonce légale à paraître le ${publication.date.split('-').reverse().join('/')} : attendez la parution avant de déposer.`);
  for (const a of attachments) {
    if (a.source === 'manquante') blocking.push(`Pièce manquante : ${a.label}.`);
    else if (a.path && !/\.pdf$/i.test(a.path)) blocking.push(`${a.label} : à convertir en PDF (seul format accepté par l’INPI).`);
  }
  for (const g of managerPeople(d)) review.push(`Pièce d’identité de ${g.name} : vérifiez la mention manuscrite de conformité à l’original, datée et signée.`);
  if (!nationalPhone(d.phone)) review.push(d.phone?.trim() ? `Téléphone « ${d.phone.trim()} » : format français à 10 chiffres attendu.` : 'Téléphone du client absent : le guichet unique peut le demander.');
  for (const c of controllersOf(d)) review.push(`${c.name} (bénéficiaire effectif par une société) : nom et prénoms à séparer.`);
  review.push(d.taxRegime === 'is' ? 'Activité déclarée : location nue non professionnelle. À changer si la SCI loue en meublé.' : 'Activité déclarée : location nue non professionnelle.');
  return { blocking, review };
}
