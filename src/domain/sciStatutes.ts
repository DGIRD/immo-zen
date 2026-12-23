/**
 * Statuts types de société civile immobilière (SCI à l'IR ou à l'IS), complétés à partir d'un questionnaire.
 *
 * Modèle unique, clauses à options fermées (pas de rédaction sur mesure) : agrément des cessions, majorités,
 * pouvoirs du gérant, régime fiscal, comptes courants. Références : Code civil art. 1832 à 1870-1 ; décret
 * n° 78-704 du 3 juillet 1978 ; CGI art. 8, 206-3 et 239 (option IS, révocable jusqu'au 5e exercice suivant).
 * Modèle validé par un avocat le 19/12/2026 (loi n° 71-1130, art. 54) : toute modification du texte
 * doit lui être soumise à nouveau, puis STATUTES_MODEL_VERSION mis à jour.
 */
import type { Block, DocSection } from './leaseContract.ts';

export const STATUTES_MODEL_VERSION = '2026-12-22 (ajouts inspirés des statuts Legalstart, validés par l’avocat)';
/**
 * Clauses ajoutées le 21/12/2026 (associé personne morale, parts démembrées, droit de vote en cas de démembrement) :
 * pas encore validées par l'avocat. Tant que ce drapeau est vrai, des statuts qui les utilisent ne sont générés
 * que pour l'administrateur (exemples à soumettre à l'avocat). Le passer à faux une fois le texte validé.
 */
export const EXTENDED_CLAUSES_PENDING = false; // texte corrigé validé par l'avocat le 21/12/2026

export type Civility = 'M.' | 'Mme';
export type MaritalStatus = 'celibataire' | 'marie_communaute' | 'marie_separation' | 'pacse' | 'divorce' | 'veuf';
export const MARITAL_LABELS: Record<MaritalStatus, string> = {
  celibataire: 'célibataire', marie_communaute: 'marié(e) sous le régime de la communauté', marie_separation: 'marié(e) sous le régime de la séparation de biens',
  pacse: 'lié(e) par un pacte civil de solidarité', divorce: 'divorcé(e)', veuf: 'veuf(ve)',
};

/** Associé personne morale (société déjà immatriculée). */
export interface CompanyPartner {
  name: string;
  /** Forme juridique : SARL, SAS, SCI… */
  form: string;
  capital: number;
  seat: string;
  /** Ville du greffe (RCS). */
  rcsCity: string;
  siren: string;
  /** Représentant légal qui signe pour la société. */
  representative: string;
  representativeRole: string;
}

/** Personne physique qui détient ou contrôle un associé personne morale (bénéficiaires effectifs indirects). */
export interface Controller { name: string; birthDate: string; birthPlace: string; nationality: string; address: string; /** % du capital de la société associée. */ pct: number }

export interface Partner {
  /** Personne physique (par défaut) ou société. */
  kind?: 'personne' | 'societe';
  company?: CompanyPartner | null;
  /** Personnes physiques qui détiennent plus de 25 % de la société associée. */
  controllers?: Controller[];
  civility: Civility;
  firstName: string;
  lastName: string;
  /** Nom de naissance, s'il diffère du nom d'usage (guichet unique). */
  birthName?: string;
  birthDate: string;
  birthPlace: string;
  address: string;
  nationality: string;
  marital: MaritalStatus;
  /** Nom du conjoint (apport de biens communs : art. 1832-2 du Code civil). */
  spouseName?: string;
  /** Le conjoint commun en biens revendique la qualité d'associé (sinon il y renonce). */
  spouseClaims?: boolean;
  /** Civilité du conjoint (accords de l'intervention). */
  spouseCivility?: Civility;
  /** Apport en numéraire, en euros. */
  cash: number;
  /** Apport en nature (bien immobilier) : désignation, valeur, origine de propriété, charges et base d'évaluation. */
  inKind?: InKind | null;
  /** Demande de confidentialité de l'adresse personnelle au registre (loi n° 2024-537 du 13 juin 2024) : version des statuts occultée pour le dépôt. */
  hideAddress?: boolean;
  /** Filiation, demandée pour la déclaration de non-condamnation des gérants. */
  fatherName?: string;
  motherName?: string;
}

export interface InKind {
  description: string;
  value: number;
  /** Origine de propriété (acquisition, date, notaire). */
  origin?: string;
  /** Hypothèques, prêts, servitudes, bail en cours… (« aucune » si rien). */
  encumbrances?: string;
  /** Base de l'évaluation (avis de valeur, comparables, expertise). */
  valuation?: string;
}

/** Gérant non associé (personne physique). */
export interface ThirdManager {
  hideAddress?: boolean;
  civility: Civility; firstName: string; lastName: string; birthName?: string; birthDate: string; birthPlace: string;
  nationality: string; address: string; fatherName: string; motherName: string;
}

/**
 * Parts souscrites en démembrement : un apport en numéraire fait conjointement par le ou les usufruitiers et le
 * nu-propriétaire (indices dans la liste des associés).
 */
export interface DismemberedLot {
  usufructuaries: number[];
  bareOwner: number;
  /** Apport total (= valeur de l'usufruit + valeur de la nue-propriété). */
  cash: number;
  /** Somme apportée par le ou les usufruitiers : valeur de l'usufruit. */
  usufructValue?: number;
  /** Somme apportée par le nu-propriétaire : valeur de la nue-propriété. */
  bareValue?: number;
  /** Méthode de valorisation : barème fiscal (art. 669 du CGI) ou valeur économique convenue. */
  valuation?: 'bareme' | 'economique';
  /** Fonds du nu-propriétaire : propres, ou reçus par donation de l'usufruitier (déclarée). */
  bareFunds?: 'propres' | 'donation';
  /** Usufruit indivis : mandataire commun (indice de l'associé). */
  mandatary?: number;
}
export type DismemberVote = 'legal' | 'usufruitier';

export type Approval = 'tous' | 'sauf_associes' | 'sauf_famille';
export type Majority = 'deux_tiers' | 'trois_quarts' | 'unanimite';

export interface SciStatutesInput {
  name: string;
  /** Adresse du siège social. */
  seat: string;
  duration: number;
  taxRegime: 'ir' | 'is';
  /** Clôture de l'exercice, MM-JJ. */
  yearEnd: string;
  /** Premier exercice clos le (AAAA-MM-JJ) ; vide : à la première clôture. */
  firstYearEnd?: string;
  partners: Partner[];
  /** Parts démembrées (facultatif). */
  lots?: DismemberedLot[];
  /** Droit de vote des parts démembrées : règle légale (nu-propriétaire, sauf affectation des bénéfices) ou usufruitier pour les décisions ordinaires. */
  dismemberVote?: DismemberVote;
  /** Gérant non associé, s'il y en a un. */
  thirdManager?: ThirdManager | null;
  /** Valeur nominale d'une part, en euros. */
  nominal: number;
  /** Gérants : noms des associés désignés, ou tiers (nom complet). */
  managers: string[];
  managerPaid: boolean;
  /** Au-delà de ce montant, emprunts et garanties exigent une décision collective extraordinaire. */
  borrowLimit: number;
  /** Assiette du plafond : par opération ou sur l'encours total des emprunts. */
  borrowBasis?: 'operation' | 'encours';
  /** Versement des apports en numéraire : à la création (dépôt sur un compte) ou plus tard, sur appel de la gérance. */
  cashPaid?: 'creation' | 'appel';
  /** Actes déjà accomplis pour la société en formation (un par ligne), en plus du dépôt des fonds. */
  preActs?: string;
  /** Projet précis à engager avant l'immatriculation (compromis, prêt, assurance) : mandat déterminé donné au gérant. */
  preMandate?: PreMandate | null;
  approval: Approval;
  majority: Majority;
  /** Préavis de remboursement des comptes courants, en mois. */
  currentAccountNotice: number;
  signPlace: string;
  signDate: string;
}

/** Mandat pour les engagements pris entre la signature des statuts et l'immatriculation (décret 78-704, art. 6). */
export interface PreMandate {
  /** Adresse du bien visé par l'avant-contrat. */
  address: string;
  /** Prix maximum de l'acquisition, en euros. */
  maxPrice: number | null;
  /** Prêt : montant maximum (euros), durée maximale (années), taux maximal (%, hors assurance). Vide : pas de prêt. */
  loanAmount?: number | null;
  loanYears?: number | null;
  loanRate?: number | null;
}

/** Mandat utilisable : adresse et prix renseignés. */
export const hasPreMandate = (m: PreMandate | null | undefined): m is PreMandate => !!m && m.address.trim().length > 3 && (m.maxPrice ?? 0) > 0;

export const STATUTES_DEFAULTS: SciStatutesInput = {
  name: '', seat: '', duration: 99, taxRegime: 'ir', yearEnd: '12-31', partners: [], nominal: 10, managers: [], managerPaid: false,
  borrowLimit: 0, approval: 'sauf_associes', majority: 'deux_tiers', currentAccountNotice: 3, signPlace: '', signDate: '',
};

export const emptyPartner = (): Partner => ({
  civility: 'M.', firstName: '', lastName: '', birthDate: '', birthPlace: '', address: '', nationality: 'française', marital: 'celibataire', cash: 0, inKind: null,
});

const fr = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, ' ');
const eur = (n: number) => `${fr(n)} euros`;
const frDate = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '[date]';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  return `${d === 1 ? '1er' : d} ${months[m! - 1]} ${y}`;
};
const yearEndText = (mmdd: string) => {
  const [m, d] = mmdd.split('-').map(Number);
  return frDate(`2000-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`).replace(' 2000', '');
};
export const isCompany = (p: Partner) => p.kind === 'societe';
/** Accord en genre selon la civilité (« né » / « née »). */
export const agree = (c: Civility | undefined, masc: string, fem: string) => (c === 'Mme' ? fem : masc);
/** Barème de l'usufruit (art. 669 du CGI) : part de l'usufruit selon l'âge de l'usufruitier. */
export function usufructShare(age: number): number {
  const steps: [number, number][] = [[21, 0.9], [31, 0.8], [41, 0.7], [51, 0.6], [61, 0.5], [71, 0.4], [81, 0.3], [91, 0.2]];
  return steps.find(([a]) => age < a)?.[1] ?? 0.1;
}
export function ageAt(birth: string, on: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return null;
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : new Date().toISOString().slice(0, 10);
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ry, rm, rd] = ref.split('-').map(Number);
  return ry! - by! - (rm! < bm! || (rm === bm && rd! < bd!) ? 1 : 0);
}
/** Valeurs d'usufruit et de nue-propriété d'un apport selon le barème fiscal (âge du plus jeune usufruitier, arrondi au nominal). */
export function baremeSplit(i: SciStatutesInput, l: DismemberedLot): { usufruct: number; bare: number; share: number } | null {
  const ages = l.usufructuaries.map((u) => ageAt(i.partners[u]?.birthDate ?? '', i.signDate)).filter((a): a is number => a !== null);
  if (!ages.length || !(l.cash > 0)) return null;
  const share = usufructShare(Math.min(...ages));
  const unit = i.nominal > 0 ? i.nominal : 1;
  const usufruct = Math.round((l.cash * share) / unit) * unit;
  return { usufruct, bare: l.cash - usufruct, share };
}
/** Premier exercice : date de clôture explicite (choisie, ou première clôture tombant au moins 3 mois après la signature). */
export function firstClosing(i: SciStatutesInput): string | null {
  if (i.firstYearEnd) return i.firstYearEnd;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.signDate) || !/^\d{2}-\d{2}$/.test(i.yearEnd)) return null;
  const sign = new Date(`${i.signDate}T00:00:00Z`);
  const min = new Date(sign); min.setUTCMonth(min.getUTCMonth() + 3);
  for (let y = sign.getUTCFullYear(); y <= sign.getUTCFullYear() + 2; y++) {
    const d = `${y}-${i.yearEnd}`;
    if (new Date(`${d}T00:00:00Z`) >= min) return d;
  }
  return null;
}
export const personName = (p: { civility: Civility; firstName: string; lastName: string }) => `${p.civility} ${p.firstName.trim()} ${p.lastName.trim().toUpperCase()}`.trim();
export const fullName = (p: Partner) => (isCompany(p) ? (p.company?.name.trim() || 'Société associée') : personName(p));
export const contribution = (p: Partner) => (Number(p.cash) || 0) + (p.inKind ? Number(p.inKind.value) || 0 : 0);
export const lotsOf = (i: SciStatutesInput) => i.lots ?? [];
export const capitalOf = (i: SciStatutesInput) => i.partners.reduce((s, p) => s + contribution(p), 0) + lotsOf(i).reduce((s, l) => s + (Number(l.cash) || 0), 0);
/** Parts détenues en pleine propriété. */
export const partsOf = (i: SciStatutesInput, p: Partner) => (i.nominal > 0 ? contribution(p) / i.nominal : 0);
export const lotParts = (i: SciStatutesInput, l: DismemberedLot) => (i.nominal > 0 ? (Number(l.cash) || 0) / i.nominal : 0);
export const totalParts = (i: SciStatutesInput) => (i.nominal > 0 ? Math.round(capitalOf(i) / i.nominal) : 0);
/** Parts d'un associé : pleine propriété, usufruit (partagé entre co-usufruitiers) et nue-propriété. */
export function rightsOf(i: SciStatutesInput, k: number): { full: number; usufruct: number; bare: number } {
  const p = i.partners[k];
  const full = p ? partsOf(i, p) : 0;
  let usufruct = 0, bare = 0;
  for (const l of lotsOf(i)) {
    const n = lotParts(i, l);
    if (l.usufructuaries.includes(k)) usufruct += n / Math.max(1, l.usufructuaries.length);
    if (l.bareOwner === k) bare += n;
  }
  return { full, usufruct, bare };
}
/** Clauses pas encore validées par l'avocat utilisées par ces réponses (vide : modèle validé seul). */
export function pendingClauses(i: SciStatutesInput): string[] {
  if (!EXTENDED_CLAUSES_PENDING) return [];
  const out: string[] = [];
  if (i.partners.some(isCompany)) out.push('associé personne morale');
  if (lotsOf(i).length) out.push('parts démembrées');
  if (i.cashPaid === 'appel') out.push('capital versé sur appel');
  return out;
}

export interface StatutesCheck { errors: string[]; warnings: string[] }

const marital = (p: Partner) => {
  const f = p.civility === 'Mme';
  return {
    celibataire: 'célibataire',
    marie_communaute: `${f ? 'mariée' : 'marié'} sous le régime de la communauté`,
    marie_separation: `${f ? 'mariée' : 'marié'} sous le régime de la séparation de biens`,
    pacse: `${f ? 'liée' : 'lié'} par un pacte civil de solidarité`,
    divorce: f ? 'divorcée' : 'divorcé',
    veuf: f ? 'veuve' : 'veuf',
  }[p.marital];
};
/** Conjoints communs en biens qui interviennent aux statuts (art. 1832-2 du Code civil). */
const spouses = (i: SciStatutesInput) => i.partners.filter((x) => !isCompany(x) && x.marital === 'marie_communaute' && x.spouseName?.trim());
/** Noms admis comme gérants : associés (personnes ou sociétés) et gérant non associé. */
export const managerCandidates = (i: SciStatutesInput) => [...i.partners.map(fullName), ...(i.thirdManager ? [personName(i.thirdManager)] : [])];
export const MAJORITY_SHARE: Record<Majority, number> = { deux_tiers: 2 / 3, trois_quarts: 3 / 4, unanimite: 1 };

export interface VotingPower { name: string; ordinary: number; extraordinary: number; profits: number }
/**
 * Voix de chaque associé (en nombre de parts) selon la nature de la décision. Parts démembrées : règle légale
 * (nu-propriétaire, sauf affectation des bénéfices) ou option statutaire (usufruitier pour les décisions ordinaires).
 * Usufruit indivis : les voix sont exercées par le mandataire commun.
 */
export function votingPower(i: SciStatutesInput): VotingPower[] {
  const out = i.partners.map((x) => { const n = partsOf(i, x); return { name: fullName(x), ordinary: n, extraordinary: n, profits: n }; });
  for (const l of lotsOf(i)) {
    const n = lotParts(i, l);
    const usu = l.usufructuaries.length > 1 && l.mandatary !== undefined && l.usufructuaries.includes(l.mandatary) ? [l.mandatary] : l.usufructuaries;
    const give = (who: number[], key: 'ordinary' | 'extraordinary' | 'profits') => who.forEach((u) => { if (out[u]) out[u]![key] += n / who.length; });
    const bare = [l.bareOwner];
    give(usu, 'profits');
    give(bare, 'extraordinary');
    give(i.dismemberVote === 'usufruitier' ? usu : bare, 'ordinary');
  }
  return out;
}
/** Associés qui emportent seuls une catégorie de décisions. */
export function controlWarnings(i: SciStatutesInput): string[] {
  const total = totalParts(i);
  if (!(total > 0)) return [];
  const out: string[] = [];
  for (const v of votingPower(i)) {
    if (v.ordinary > total / 2) out.push(`${v.name} dispose seul(e) de la majorité des décisions ordinaires (${fr(Math.round((v.ordinary / total) * 1000) / 10)} % des voix), dont la nomination et la révocation du gérant.`);
    if (i.majority !== 'unanimite' && v.extraordinary >= total * MAJORITY_SHARE[i.majority]) out.push(`${v.name} atteint seul(e) la majorité des décisions extraordinaires (modification des statuts, agrément, emprunts au-delà du plafond).`);
  }
  return out;
}

/** Numérotation des parts : pleine propriété d'abord (ordre des associés), puis parts démembrées. */
function numbering(i: SciStatutesInput) {
  let last = 0;
  const rows: { label: string; from: number; to: number; lot?: DismemberedLot; partner?: Partner }[] = [];
  for (const x of i.partners) {
    const k = Math.round(partsOf(i, x));
    if (k > 0) { rows.push({ label: fullName(x), from: last + 1, to: last + k, partner: x }); last += k; }
  }
  for (const l of lotsOf(i)) {
    const k = Math.round(lotParts(i, l));
    rows.push({ label: '', from: last + 1, to: last + k, lot: l }); last += k;
  }
  return { rows, last };
}

/** Points bloquants (le document n'est pas généré) et points à vérifier. */
export function checkStatutes(i: SciStatutesInput): StatutesCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!i.name.trim()) errors.push('Indiquez la dénomination de la société.');
  if (!i.seat.trim()) errors.push('Indiquez l’adresse du siège social.');
  if (!(i.duration >= 1 && i.duration <= 99)) errors.push('La durée de la société est comprise entre 1 et 99 ans (art. 1838 du Code civil).');
  if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(i.yearEnd)) errors.push('Date de clôture de l’exercice invalide (MM-JJ).');
  if (i.partners.length < 2) errors.push('Une SCI compte au moins deux associés.');
  i.partners.forEach((p, k) => {
    const company = isCompany(p);
    const who = (company ? p.company?.name.trim() : p.lastName.trim()) ? fullName(p) : `Associé ${k + 1}`;
    if (company) {
      const c = p.company;
      if (!c?.name.trim() || !c.form.trim()) errors.push(`${who} : dénomination et forme de la société associée obligatoires.`);
      if (!c?.seat.trim()) errors.push(`${who} : siège de la société associée obligatoire.`);
      if (!c || !/^\d{9}$/.test(c.siren.replace(/\s/g, '')) || !c.rcsCity.trim()) errors.push(`${who} : numéro SIREN (9 chiffres) et ville du greffe obligatoires.`);
      if (!c?.representative.trim() || !c.representativeRole.trim()) errors.push(`${who} : représentant légal et sa qualité obligatoires.`);
    } else {
      if (!p.firstName.trim() || !p.lastName.trim()) errors.push(`${who} : nom et prénom obligatoires.`);
      if (!p.birthDate || !p.birthPlace.trim()) errors.push(`${who} : date et lieu de naissance obligatoires.`);
      if (!p.address.trim()) errors.push(`${who} : adresse obligatoire.`);
    }
    const r = rightsOf(i, k);
    if (contribution(p) <= 0 && r.usufruct + r.bare <= 0) errors.push(`${who} : chaque associé fait un apport (en pleine propriété ou en démembrement).`);
    if (p.inKind) {
      const x = p.inKind;
      if (!x.description.trim() || !(x.value > 0)) errors.push(`${who} : décrivez le bien apporté et sa valeur.`);
      if (!x.origin?.trim()) errors.push(`${who} : indiquez l’origine de propriété du bien apporté (acquisition, date, notaire).`);
      if (!x.encumbrances?.trim()) errors.push(`${who} : indiquez les charges du bien apporté (prêt, hypothèque, bail en cours, servitudes ; « aucune » s’il n’y en a pas).`);
      if (!x.valuation?.trim()) errors.push(`${who} : indiquez sur quoi repose la valeur de l’apport (avis de valeur, expertise, comparables).`);
    }
    if (i.nominal > 0 && !Number.isInteger(Math.round(partsOf(i, p) * 1e6) / 1e6)) errors.push(`${who} : l’apport (${eur(contribution(p))}) doit être un multiple de la valeur d’une part (${eur(i.nominal)}).`);
    if (!company && p.marital === 'marie_communaute') {
      warnings.push(`${who} est ${marital(p)} : si l’apport provient de biens communs, le conjoint${p.spouseName ? ` (${p.spouseName})` : ''} en est averti et intervient aux statuts pour renoncer à la qualité d’associé ; les parts restent communes en valeur (art. 1832-2 du Code civil). Si l’apport provient de fonds propres, faites-le constater par le notaire (déclaration de remploi).`);
      if (!p.spouseName?.trim()) errors.push(`${who} : indiquez le nom du conjoint.`);
      if (p.spouseClaims) errors.push(`${who} : le conjoint revendique la qualité d’associé. Ajoutez-le comme associé et répartissez l’apport entre vous (moitié chacun).`);
    }
    if (p.inKind) warnings.push(`${who} apporte un bien immobilier : le document produit est un projet à remettre au notaire, qui reçoit l’acte d’apport (publicité foncière) ; l’apport peut entraîner des droits et une plus-value. Faites-le chiffrer avant de signer.`);
  });
  lotsOf(i).forEach((l, k) => {
    const who = `Parts démembrées n° ${k + 1}`;
    if (!l.usufructuaries.length) errors.push(`${who} : choisissez l’usufruitier.`);
    if (!i.partners[l.bareOwner]) errors.push(`${who} : choisissez le nu-propriétaire.`);
    if (l.usufructuaries.includes(l.bareOwner)) errors.push(`${who} : l’usufruitier et le nu-propriétaire sont des personnes différentes.`);
    if (l.usufructuaries.some((u) => isCompany(i.partners[u] ?? emptyPartner()))) errors.push(`${who} : l’usufruit est réservé ici à une personne physique.`);
    if (!(l.cash > 0)) errors.push(`${who} : indiquez le montant de l’apport.`);
    else {
      if (i.nominal > 0 && !Number.isInteger(Math.round(lotParts(i, l) * 1e6) / 1e6)) errors.push(`${who} : l’apport (${eur(l.cash)}) doit être un multiple de la valeur d’une part (${eur(i.nominal)}).`);
      const u = Number(l.usufructValue) || 0, b = Number(l.bareValue) || 0;
      if (!(u > 0) || !(b > 0)) errors.push(`${who} : indiquez la somme apportée par l’usufruitier (valeur de l’usufruit) et celle apportée par le nu-propriétaire (valeur de la nue-propriété).`);
      else if (Math.abs(u + b - l.cash) > 0.005) errors.push(`${who} : valeur de l’usufruit (${eur(u)}) + valeur de la nue-propriété (${eur(b)}) doit être égale à l’apport (${eur(l.cash)}).`);
    }
    if (!l.valuation) errors.push(`${who} : précisez la méthode de valorisation (barème fiscal ou valeur économique).`);
    if (!l.bareFunds) errors.push(`${who} : précisez l’origine des fonds du nu-propriétaire (fonds propres ou donation).`);
    if (l.usufructuaries.length > 1 && (l.mandatary === undefined || !l.usufructuaries.includes(l.mandatary))) errors.push(`${who} : usufruit indivis, désignez parmi les usufruitiers le mandataire commun qui les représente.`);
    if (l.bareFunds === 'donation') warnings.push(`${who} : les fonds du nu-propriétaire viennent d’une donation de l’usufruitier. Elle doit être déclarée avant l’apport (formulaire 2735 ou acte notarié) ; à défaut, l’opération peut être requalifiée.`);
    const sug = baremeSplit(i, l);
    if (l.valuation === 'bareme' && sug && Math.abs((Number(l.usufructValue) || 0) - sug.usufruct) > (i.nominal || 1)) warnings.push(`${who} : le barème de l’article 669 du CGI donne ${eur(sug.usufruct)} pour l’usufruit (${Math.round(sug.share * 100)} %) et ${eur(sug.bare)} pour la nue-propriété.`);
  });
  if (lotsOf(i).length) warnings.push('Parts démembrées : faites valider le montage par un notaire (valeur de l’usufruit, origine des fonds, convention entre usufruitier et nu-propriétaire).');
  if (i.partners.some(isCompany)) warnings.push('Associé personne morale : joindre au dossier un extrait Kbis de moins de 3 mois de la société associée et la décision qui autorise la souscription, et déclarer comme bénéficiaires effectifs les personnes physiques qui la contrôlent.');
  if (i.thirdManager) {
    const t = i.thirdManager;
    if (!t.firstName.trim() || !t.lastName.trim() || !t.birthDate || !t.birthPlace.trim() || !t.address.trim() || !t.nationality.trim()) errors.push('Gérant non associé : nom, prénom, date et lieu de naissance, nationalité et adresse obligatoires.');
    if (!t.fatherName.trim() || !t.motherName.trim()) errors.push('Gérant non associé : filiation (père et mère) obligatoire pour la déclaration de non-condamnation.');
  }
  if (!(i.nominal > 0)) errors.push('Indiquez la valeur nominale d’une part.');
  const managers = i.managers.map((m) => m.trim()).filter(Boolean);
  if (!managers.length) errors.push('Désignez au moins un gérant.');
  const allowed = managerCandidates(i);
  for (const m of managers) if (!allowed.includes(m)) errors.push(`Gérant « ${m} » : il doit être l’un des associés ou le gérant non associé, sous la même identité.`);
  if (!i.signPlace.trim() || !i.signDate) errors.push('Indiquez le lieu et la date de signature.');
  if (i.firstYearEnd) {
    if (!isDate(i.firstYearEnd)) errors.push('Date de clôture du premier exercice invalide.');
    else if (isDate(i.signDate) && i.firstYearEnd <= i.signDate) errors.push('La clôture du premier exercice doit être postérieure à la signature des statuts.');
    else if (isDate(i.signDate) && Number(i.firstYearEnd.slice(0, 4)) - Number(i.signDate.slice(0, 4)) > 1 && i.firstYearEnd.slice(5) > i.signDate.slice(5)) warnings.push('Premier exercice de plus de 12 mois : vérifiez la date avec votre comptable.');
  } else if (isDate(i.signDate) && !firstClosing(i)) errors.push('Indiquez la date de clôture du premier exercice.');
  // contrôle A : capital, nombre de parts et numérotation cohérents
  if (i.nominal > 0 && capitalOf(i) > 0) {
    const { rows, last } = numbering(i);
    const exact = capitalOf(i) / i.nominal;
    if (!Number.isInteger(Math.round(exact * 1e6) / 1e6) || last !== totalParts(i) || last * i.nominal !== Math.round(capitalOf(i) * 100) / 100 || rows.some((r) => r.to < r.from))
      errors.push(`Incohérence entre le capital (${eur(capitalOf(i))}), la valeur des parts et leur numérotation : vérifiez les apports.`);
  }
  if (i.taxRegime === 'ir') warnings.push('SCI à l’IR : l’objet social est limité à la location nue. Une activité de location meublée habituelle rendrait la société imposable à l’IS.');
  if (i.taxRegime === 'is') warnings.push('Option pour l’IS : la gérance la notifie au service des impôts des entreprises avant la fin du 3e mois du premier exercice (case à cocher lors de l’immatriculation). Sans cette notification, la société reste à l’IR. Elle est révocable jusqu’à la fin du 5e exercice qui suit, puis définitive.');
  if (capitalOf(i) > 0 && capitalOf(i) < 100) warnings.push('Capital très faible : les banques demandent souvent des apports ou des comptes courants plus importants.');
  warnings.push(...controlWarnings(i));
  return { errors, warnings };
}

const p = (text: string): Block => ({ t: 'p', text });

/** Statuts complets, prêts à être relus puis signés par tous les associés (projet pour le notaire en cas d'apport d'immeuble). */
/**
 * opts.electronic : version pour la signature électronique (paragraphe « Signatures » adapté : ni date manuscrite ni
 * mention manuscrite, la date et l'heure de chaque signature figurent sous celle-ci et au dossier de preuve).
 */
export function buildStatutes(i: SciStatutesInput, opts: { occulted?: boolean; electronic?: boolean } = {}): { title: string; subtitle: string; sections: DocSection[]; fileName: string } {
  /** Version destinée au dépôt public : adresses des personnes qui ont demandé la confidentialité masquées. */
  const home = (x: { address: string; hideAddress?: boolean }) => (opts.occulted && x.hideAddress ? '[adresse personnelle occultée – confidentialité demandée]' : x.address.trim());
  const capital = capitalOf(i);
  const total = totalParts(i);
  const lots = lotsOf(i);
  const names = (idx: number[]) => idx.map((u) => fullName(i.partners[u]!));
  const lotNames = (l: DismemberedLot) => ({ usu: names(l.usufructuaries).join(' et '), bare: fullName(i.partners[l.bareOwner]!) });
  const name = i.name.trim();
  const managers = i.managers.map((m) => m.trim()).filter(Boolean);
  const cashFull = i.partners.reduce((s, x) => s + (Number(x.cash) || 0), 0);
  const cashTotal = cashFull + lots.reduce((s, l) => s + (Number(l.cash) || 0), 0);
  const inKind = i.partners.filter((x) => x.inKind);
  const projet = inKind.length > 0;
  const majorityText = { deux_tiers: 'par des associés représentant au moins les deux tiers des parts sociales', trois_quarts: 'par des associés représentant au moins les trois quarts des parts sociales', unanimite: 'à l’unanimité des associés' }[i.majority];
  const { rows, last } = numbering(i);
  if (i.nominal > 0 && (last !== total || last * i.nominal !== Math.round(capital * 100) / 100)) throw new Error('Statuts : capital et numérotation des parts incohérents.');
  let n = 0;
  const art = (title: string, blocks: Block[]): DocSection => ({ title: `Article ${++n} – ${title}`, blocks });
  const range = (r: { from: number; to: number }) => `${fr(r.to - r.from + 1)} parts, numérotées de ${fr(r.from)} à ${fr(r.to)}`;

  const partsRows: [string, string][] = rows.map((r) => {
    if (!r.lot) return [r.label, range(r)] as [string, string];
    const nm = lotNames(r.lot);
    const indiv = r.lot.usufructuaries.length > 1;
    return [`${nm.usu} (usufruit) et ${nm.bare} (nue-propriété)`, `${range(r)}, en usufruit à ${nm.usu}${indiv ? ', indivisément et à parts égales entre eux' : ''}, et en nue-propriété à ${nm.bare}`] as [string, string];
  });

  const thirdIdentity = (t: ThirdManager) => `${personName(t)}, ${agree(t.civility, 'né', 'née')} le ${frDate(t.birthDate)} à ${t.birthPlace.trim()}, de nationalité ${t.nationality.trim() || 'française'}, demeurant ${home(t)}`;
  const third = i.thirdManager && managers.includes(personName(i.thirdManager)) ? i.thirdManager : null;
  const companyManagers = i.partners.filter((x) => isCompany(x) && managers.includes(fullName(x)));
  const partnerManagers = i.partners.filter((x) => managers.includes(fullName(x)));
  const mandate = hasPreMandate(i.preMandate) ? i.preMandate : null;
  const sp = spouses(i);
  const borrow = i.borrowLimit > 0
    ? (i.borrowBasis === 'encours'
      ? `contracter un emprunt ou consentir une sûreté dès lors que l’encours total des emprunts de la société dépasserait, après l’opération, ${eur(i.borrowLimit)}`
      : `contracter un emprunt ou consentir une sûreté pour un montant supérieur à ${eur(i.borrowLimit)} par opération`)
    : 'contracter un emprunt ou consentir une hypothèque ou toute autre sûreté sur les biens sociaux';
  const onCall = i.cashPaid === 'appel';
  const preActs = (i.preActs ?? '').split('\n').map((s) => s.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
  const annexe = [
    ...(cashTotal > 0 && !onCall ? [`Ouverture d’un compte au nom de la société en formation et dépôt des apports en numéraire (${eur(cashTotal)}).`] : []),
    ...preActs,
  ];
  const closing = firstClosing(i);

  const sections: DocSection[] = [
    ...(projet ? [{ title: 'Projet à remettre au notaire', blocks: [p('Les statuts comportent l’apport d’un bien immobilier. Le présent document est un projet : l’apport est réalisé par acte authentique reçu par un notaire et publié au service de la publicité foncière. Il ne doit pas être signé en l’état sous signature privée.')] }] : []),
    { title: 'Les soussignés', blocks: [
      ...i.partners.map((x) => p(isCompany(x)
        ? `La société ${fullName(x)}, ${x.company!.form.trim()} au capital de ${eur(x.company!.capital || 0)}, dont le siège social est situé ${x.company!.seat.trim()}, immatriculée au registre du commerce et des sociétés de ${x.company!.rcsCity.trim()} sous le numéro ${x.company!.siren.replace(/\s/g, '').replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}, représentée par ${x.company!.representative.trim()}, agissant en qualité de ${x.company!.representativeRole.trim()} et ayant tous pouvoirs à l’effet des présentes.`
        : `${fullName(x)}, ${agree(x.civility, 'né', 'née')} le ${frDate(x.birthDate)} à ${x.birthPlace.trim()}, de nationalité ${x.nationality.trim() || 'française'}, demeurant ${home(x)}, ${marital(x)}${x.spouseName?.trim() && (x.marital === 'marie_communaute' || x.marital === 'marie_separation' || x.marital === 'pacse') ? ` avec ${x.spouseName.trim()}` : ''}.`)),
      p('Ont établi ainsi qu’il suit les statuts d’une société civile qu’ils sont convenus de constituer entre eux.'),
    ] },
    ...(sp.length ? [{ title: 'Intervention du conjoint', blocks: sp.map((x) => {
      const s = x.spouseName!.trim();
      const f = x.spouseCivility ? x.spouseCivility === 'Mme' : x.civility !== 'Mme';
      return p(`Intervient aux présentes ${s}, ${f ? 'épouse' : 'époux'} de ${fullName(x)}, avec ${agree(x.civility, 'lequel', 'laquelle')} ${f ? 'elle est mariée' : 'il est marié'} sous le régime de la communauté. ${f ? 'Elle' : 'Il'} reconnaît avoir été ${f ? 'avertie' : 'averti'}, conformément à l’article 1832-2 du Code civil, de l’apport fait au moyen de biens communs. ${f ? 'Elle' : 'Il'} déclare ne pas vouloir être ${f ? 'personnellement associée' : 'personnellement associé'} et renoncer expressément à revendiquer la qualité d’associé à raison des parts souscrites par son conjoint, qui seul a la qualité d’associé. Les parties reconnaissent que ces parts demeurent communes en valeur.`);
    }) }] : []),
    art('Forme', [p('Il est formé entre les propriétaires des parts ci-après créées et de celles qui pourraient l’être ultérieurement une société civile régie par les articles 1832 et suivants du Code civil, le décret n° 78-704 du 3 juillet 1978 et les présents statuts.')]),
    art('Objet', [
      p('La société a pour objet, en France et à l’étranger :'),
      { t: 'list', items: [
        'l’acquisition, par voie d’achat ou d’apport, la propriété, la mise en valeur, la transformation, l’aménagement, l’administration et la location' + (i.taxRegime === 'ir' ? ' nue' : '') + ' de tous biens et droits immobiliers ;',
        'l’emprunt de tous fonds nécessaires à cet objet et la mise en place de toutes sûretés réelles ou personnelles, notamment hypothécaires, sur les biens de la société ;',
        'éventuellement et exceptionnellement, l’aliénation des biens devenus inutiles à la société, au moyen de vente, échange ou apport ;',
        'et plus généralement toutes opérations, de quelque nature qu’elles soient, se rattachant directement ou indirectement à cet objet, pourvu qu’elles ne modifient pas le caractère civil de la société.',
      ] },
    ]),
    art('Dénomination', [p(`La dénomination de la société est « ${name} ». Dans tous les actes et documents émanant de la société, la dénomination est précédée ou suivie des mots « société civile immobilière » ou des initiales « SCI » et de l’indication du capital social.`)]),
    art('Siège social', [p(`Le siège social est fixé au ${i.seat.trim()}. Il peut être transféré en tout autre lieu par décision de la gérance, sous réserve de ratification par la plus prochaine décision collective ordinaire des associés. La gérance est habilitée à modifier les statuts en conséquence, sous réserve de la même ratification.`)]),
    art('Durée', [p(`La durée de la société est fixée à ${i.duration} années à compter de son immatriculation au registre du commerce et des sociétés, sauf dissolution anticipée ou prorogation.`)]),
    art('Apports', [
      ...(cashFull > 0 ? [p(`Les associés apportent à la société, en pleine propriété, les sommes en numéraire suivantes, soit au total ${eur(cashFull)} :`),
        { t: 'kv' as const, rows: i.partners.filter((x) => x.cash > 0).map((x) => [fullName(x), eur(x.cash)] as [string, string]) }] : []),
      ...lots.map((l) => {
        const nm = lotNames(l);
        const several = l.usufructuaries.length > 1;
        const method = l.valuation === 'bareme' ? 'déterminée selon le barème de l’article 669 du Code général des impôts, en fonction de l’âge de l’usufruitier' : 'convenue entre les parties selon sa valeur économique';
        const funds = l.bareFunds === 'donation'
          ? `${nm.bare} déclare que les fonds ainsi apportés proviennent d’une donation consentie par ${nm.usu}, régulièrement déclarée à l’administration fiscale.`
          : `${nm.bare} déclare que les fonds ainsi apportés lui sont propres.`;
        return p(`${nm.usu} ${several ? 'apportent ensemble' : 'apporte'}, pour l’usufruit, la somme de ${eur(Number(l.usufructValue) || 0)}, représentant la valeur de l’usufruit, ${method}, et ${nm.bare} apporte, pour la nue-propriété, la somme de ${eur(Number(l.bareValue) || 0)}, représentant la valeur de la nue-propriété ; soit ensemble ${eur(l.cash)}. En rémunération de cet apport, il leur est attribué ${fr(Math.round(lotParts(i, l)))} parts sociales, en usufruit à ${nm.usu}${several ? ', indivisément et à parts égales entre eux' : ''}, et en nue-propriété à ${nm.bare}. ${funds}`);
      }),
      ...(cashTotal > 0 ? [p(onCall
        ? 'Ces sommes ne sont pas versées à la signature des présentes. Elles seront versées à la société, en une ou plusieurs fois, au fur et à mesure de ses besoins, sur appel de la gérance adressé à chaque associé par lettre recommandée avec demande d’avis de réception, ou par courrier électronique avec accusé de réception à l’associé qui l’a accepté, au moins quinze jours avant la date fixée pour le versement. Chaque appel porte sur tous les associés, à proportion de leurs apports en numéraire restant à verser.'
        : 'Ces sommes ont été déposées, avant la signature des présentes, sur un compte ouvert au nom de la société en formation, ainsi qu’il résulte d’une attestation du dépositaire. Elles seront mises à la disposition de la gérance dès l’immatriculation de la société.')] : []),
      ...inKind.map((x) => { const k = x.inKind!; return p(`${fullName(x)} apporte à la société le bien suivant : ${k.description.trim()}. Origine de propriété : ${k.origin?.trim() || '[à compléter par le notaire]'}. Charges et conditions : ${k.encumbrances?.trim() || '[à compléter]'}. Cet apport est évalué à ${eur(k.value)}, sur la base suivante : ${k.valuation?.trim() || '[à compléter]'}. Il sera réalisé par acte authentique reçu par notaire et publié au service de la publicité foncière ; la société en aura la propriété et la jouissance, et les parts qui le rémunèrent seront libérées, à compter de la signature de cet acte.`); }),
      ...(sp.length ? [p(`Les apports faits au moyen de biens communs l’ont été dans les conditions de l’article 1832-2 du Code civil, le conjoint intervenant aux présentes ainsi qu’il est dit ci-dessus.`)] : []),
      p(`Total des apports : ${eur(capital)}.`),
    ]),
    art('Capital social', [
      p(`Le capital social est fixé à la somme de ${eur(capital)}. Il est divisé en ${fr(total)} parts sociales de ${eur(i.nominal)} chacune, numérotées de 1 à ${fr(total)} et attribuées aux associés en proportion de leurs apports :`),
      { t: 'kv', rows: partsRows },
      p([
        cashTotal > 0 ? (onCall
          ? 'Les parts rémunérant des apports en numéraire sont souscrites en totalité et seront libérées sur appel de la gérance, dans les conditions prévues à l’article « Apports ». L’associé qui ne verse pas à l’échéance les sommes appelées en doit de plein droit l’intérêt au taux légal, sans préjudice de dommages et intérêts (art. 1843-3 du Code civil).'
          : (projet ? 'Les parts rémunérant des apports en numéraire sont entièrement libérées.' : 'Les parts sociales sont entièrement libérées.')) : '',
        projet ? 'Les parts rémunérant l’apport en nature seront libérées à la signature de l’acte authentique d’apport.' : '',
      ].filter(Boolean).join(' ')),
      p('Le capital peut être augmenté ou réduit par décision collective extraordinaire des associés.'),
      p('En cas d’augmentation de capital en numéraire, chaque associé a un droit de préférence à la souscription des parts nouvelles, à proportion de ses parts. Il dispose de trente jours à compter de la notification de l’augmentation pour l’exercer et peut y renoncer par écrit. Les parts non souscrites sont proposées aux autres associés, puis à des tiers agréés dans les conditions prévues à l’article « Cession et transmission des parts ».'),
    ]),
    art('Droits et obligations attachés aux parts', [
      p('Chaque part sociale donne droit à une fraction des bénéfices et de l’actif social proportionnelle au nombre de parts existantes ; elle donne droit à une voix dans les décisions collectives.'),
      p('À l’égard des tiers, les associés répondent indéfiniment des dettes sociales à proportion de leur part dans le capital social à la date de l’exigibilité ou de la cessation des paiements (art. 1857 du Code civil). Les créanciers ne peuvent poursuivre un associé qu’après avoir préalablement et vainement poursuivi la société (art. 1858).'),
      p('Les parts sont indivisibles à l’égard de la société. Les copropriétaires indivis d’une part, y compris les co-usufruitiers, sont représentés par un mandataire commun, choisi parmi eux ou en dehors d’eux, qu’ils font connaître à la société ; à défaut d’accord, il est désigné en justice à la demande du plus diligent.'),
      ...lots.filter((l) => l.usufructuaries.length > 1 && l.mandatary !== undefined).map((l) => p(`Pour les parts dont l’usufruit appartient indivisément à ${lotNames(l).usu}, le mandataire commun est ${fullName(i.partners[l.mandatary!]!)}.`)),
      p(`En cas de démembrement de parts, l’usufruitier et le nu-propriétaire sont tous deux convoqués à toutes les décisions collectives et ont le droit d’y participer, même lorsqu’ils ne disposent pas du droit de vote (art. 1844 du Code civil). ${i.dismemberVote === 'usufruitier'
        ? 'Le droit de vote appartient à l’usufruitier pour les décisions collectives ordinaires, y compris l’affectation des bénéfices, et au nu-propriétaire pour les décisions collectives extraordinaires. Le nu-propriétaire vote toutefois sur toute décision qui augmenterait ses engagements ou porterait atteinte à la substance de ses droits.'
        : 'Le droit de vote appartient au nu-propriétaire, sauf pour les décisions concernant l’affectation des bénéfices, où il est réservé à l’usufruitier.'} Les majorités sont calculées, pour chaque résolution, en fonction des voix de celui qui détient le droit de vote sur cette résolution.`),
      p('En cas de démembrement, les bénéfices courants dont la distribution est décidée reviennent à l’usufruitier. Les distributions prélevées sur les réserves ou les primes, ainsi que le boni de liquidation et le remboursement des apports, sont versés à l’usufruitier, qui en a la jouissance sous forme de quasi-usufruit (art. 587 du Code civil), à charge d’en restituer la valeur au nu-propriétaire à l’extinction de l’usufruit, sauf convention contraire entre eux notifiée à la société.'),
    ]),
    art('Cession et transmission des parts', [
      p('La cession des parts est constatée par écrit. Elle est rendue opposable à la société par sa signification ou par le dépôt d’un original de l’acte au siège social contre remise d’une attestation, et aux tiers après accomplissement de ces formalités et publication au registre du commerce et des sociétés.'),
      p({
        tous: 'Les parts ne peuvent être cédées, à quelque personne que ce soit, y compris entre associés, qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
        sauf_associes: 'Les parts sont librement cessibles entre associés. Elles ne peuvent être cédées à des tiers étrangers à la société, y compris aux conjoints, ascendants et descendants, qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
        sauf_famille: 'Les parts sont librement cessibles entre associés, ainsi qu’aux conjoints, ascendants et descendants des associés. Elles ne peuvent être cédées à d’autres personnes qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
      }[i.approval] + ' Ces règles s’appliquent à la cession de la pleine propriété, de l’usufruit ou de la nue-propriété des parts.'),
      p('Le projet de cession, indiquant le nombre de parts, le prix et l’identité du cessionnaire, est notifié à la société et à chacun des associés par lettre recommandée avec demande d’avis de réception ou par acte de commissaire de justice. La gérance fait statuer les associés dans un délai de trois mois à compter de la dernière de ces notifications et notifie la décision au cédant.'),
      p('Si l’agrément est refusé, les associés sont tenus, conformément à l’article 1862 du Code civil, d’acquérir ou de faire acquérir les parts ; la société peut également les racheter en vue de leur annulation. À défaut d’accord, le prix est fixé conformément à l’article 1843-4. Si aucune offre d’achat n’est faite au cédant dans un délai de six mois à compter de la dernière des notifications, l’agrément est réputé acquis, à moins que les autres associés ne décident, dans le même délai, la dissolution anticipée de la société ; le cédant peut alors rendre cette décision caduque en faisant connaître, dans le délai d’un mois, qu’il renonce à la cession (art. 1863 du Code civil).'),
      p(`En cas de décès d’un associé, la société continue avec ses héritiers ou légataires${i.approval === 'tous' ? ', sous réserve de leur agrément par les associés survivants dans les conditions prévues pour les cessions' : i.approval === 'sauf_associes' ? ', sous réserve de l’agrément de ceux qui ne sont pas déjà associés' : ', sous réserve de l’agrément de ceux qui ne sont ni conjoint, ni ascendant, ni descendant d’un associé'}. Les héritiers ou légataires non agréés ont droit à la valeur des parts de leur auteur, fixée conformément à l’article 1843-4. L’extinction de l’usufruit réunit de plein droit l’usufruit à la nue-propriété, sans agrément.`),
    ]),
    art('Retrait d’un associé', [p('Un associé peut se retirer totalement ou partiellement de la société avec l’autorisation des autres associés donnée par décision collective extraordinaire, ou pour justes motifs par décision de justice (art. 1869 du Code civil). Il a droit au remboursement de la valeur de ses parts, fixée à défaut d’accord conformément à l’article 1843-4.')]),
    art('Gérance', [
      p(`La société est administrée par un ou plusieurs gérants, associés ou non, personnes physiques ou morales. Les gérants sont nommés et révoqués par décision des associés représentant plus de la moitié des parts sociales, quelle que soit la majorité prévue pour les décisions extraordinaires (art. 1846 et 1851 du Code civil). ${managers.length > 1 ? 'Les premiers gérants sont' : 'Le premier gérant est'} : ${managers.join(', ')}, ${managers.length > 1 ? 'nommés' : third ? agree(third.civility, 'nommé', 'nommée') : 'nommé'} pour une durée indéterminée.`),
      ...(partnerManagers.length ? [p(`${partnerManagers.map((x) => (isCompany(x) ? `${fullName(x)}, par son représentant,` : fullName(x))).join(', ')} ${partnerManagers.length > 1 ? 'déclarent' : 'déclare'} accepter les fonctions de gérant et n’être ${partnerManagers.length > 1 ? 'frappés' : (isCompany(partnerManagers[0]!) ? 'frappée' : agree(partnerManagers[0]!.civility, 'frappé', 'frappée'))} d’aucune incompatibilité ni interdiction de les exercer.`)] : []),
      ...(third ? [p(`${thirdIdentity(third)}, gérant non associé, ${agree(third.civility, 'fils', 'fille')} de ${third.fatherName.trim()} et ${/^[aeiouyhâéèêîïôûAEIOUYHÂÉÈÊÎÏÔÛ]/.test(third.motherName.trim()) ? 'd’' : 'de '}${third.motherName.trim()}, déclare accepter ces fonctions et n’être ${agree(third.civility, 'frappé', 'frappée')} d’aucune incompatibilité ni interdiction de les exercer.`)] : []),
      p('Lorsque le gérant est une personne morale, ses dirigeants sont soumis aux mêmes conditions et obligations et encourent les mêmes responsabilités civile et pénale que s’ils étaient gérants en leur nom propre (art. 1847 du Code civil). Tout changement de son représentant légal est notifié sans délai à la société et aux associés. Le gérant personne morale ne peut prendre les décisions réservées à la collectivité des associés.'),
      ...(companyManagers.length ? [p(`${companyManagers.map((x) => `${fullName(x)} est représentée dans ses fonctions de gérant par ${x.company!.representative.trim()}, ${x.company!.representativeRole.trim()}`).join(' ; ')}.`)] : []),
      p('Dans les rapports avec les tiers, le gérant engage la société par les actes entrant dans l’objet social. Dans les rapports entre associés, il peut faire tous actes de gestion dans l’intérêt de la société.'),
      ...(managers.length > 1 ? [p('En cas de pluralité de gérants, chacun peut accomplir seul les actes de gestion courante. Les actes énumérés à l’alinéa suivant sont signés conjointement par tous les gérants. L’opposition formée par un gérant aux actes d’un autre gérant est sans effet à l’égard des tiers, sauf s’il est établi qu’ils en ont eu connaissance (art. 1849) ; en cas de désaccord entre les gérants, la question est soumise aux associés, qui statuent par décision collective ordinaire.')] : []),
      p(`À titre de mesure d’ordre interne, inopposable aux tiers, le gérant ne peut, sans y avoir été autorisé par une décision collective extraordinaire : acquérir, vendre, échanger ou apporter un immeuble ; ${borrow} ; se porter caution au nom de la société.`),
      p(i.managerPaid ? 'Le gérant peut recevoir une rémunération, dont le montant et les modalités sont fixés par une décision collective ordinaire distincte. Il a droit en outre au remboursement de ses frais sur justificatifs.' : 'Les fonctions de gérant sont exercées à titre gratuit ; le gérant a droit au remboursement de ses frais sur justificatifs.'),
      p('Le gérant peut, sous sa responsabilité, déléguer par écrit une partie de ses pouvoirs à toute personne de son choix, pour une ou plusieurs opérations déterminées et une durée limitée. La délégation ne peut porter sur une décision réservée aux associés.'),
      p('Si la révocation du gérant est décidée sans juste motif, elle peut donner lieu à des dommages et intérêts (art. 1851 du Code civil). Le gérant peut démissionner en prévenant les associés au moins trois mois à l’avance.'),
      p('Les fonctions de gérant prennent fin par le décès, l’incapacité, la démission ou la révocation et, pour une personne morale, par sa dissolution. Si la société se trouve dépourvue de gérant, tout associé peut réunir les associés afin d’en nommer un nouveau ou, à défaut, demander au président du tribunal, statuant sur requête, la désignation d’un mandataire chargé de les réunir. La nomination est décidée par les associés représentant plus de la moitié des parts sociales.'),
    ]),
    art('Décisions collectives', [
      p('Les décisions collectives sont prises en assemblée, par consultation écrite ou par un acte signé de tous les associés. L’assemblée est convoquée par la gérance quinze jours au moins avant sa réunion, par lettre recommandée avec demande d’avis de réception, avec l’ordre du jour et le texte des résolutions. La convocation peut être faite par courrier électronique aux associés qui l’ont accepté au préalable par écrit, avec demande d’accusé de réception. Les associés peuvent participer par visioconférence. Tout associé peut se faire représenter par un autre associé ou par son conjoint. L’assemblée peut toutefois se réunir sur convocation verbale et sans délai si tous les associés, ainsi que les usufruitiers et nus-propriétaires, sont présents ou représentés et acceptent de délibérer.'),
      p('En cas de consultation écrite, la gérance adresse à chaque associé, dans les mêmes formes, le texte des résolutions et les documents utiles. Les associés disposent de quinze jours à compter de la réception pour émettre leur vote par écrit ; l’associé qui n’a pas répondu dans ce délai est considéré comme s’étant abstenu.'),
      p('Sont qualifiées d’ordinaires les décisions relatives à l’approbation des comptes, à l’affectation des résultats, à la nomination, la révocation et la rémunération des gérants, et toutes celles qui ne modifient pas les statuts. Elles sont adoptées par un ou plusieurs associés représentant plus de la moitié des parts sociales.'),
      p(`Sont qualifiées d’extraordinaires les décisions modifiant les statuts, l’agrément des cessions, les opérations soumises à autorisation au titre de l’article « Gérance », la dissolution anticipée et la prorogation. Elles sont adoptées ${majorityText}. L’augmentation des engagements d’un associé exige son consentement (art. 1836 du Code civil).`),
      p('Les décisions sont constatées par des procès-verbaux signés par la gérance et établis sur un registre spécial, coté et paraphé, ou tenu sous forme électronique. Dans ce dernier cas, ils sont datés de façon électronique et signés au moyen d’une signature électronique répondant aux exigences réglementaires. Les copies et extraits sont valablement certifiés conformes par un gérant ou, pendant la liquidation, par un liquidateur.'),
    ]),
    art('Information des associés', [p('Les associés ont le droit d’obtenir, au moins une fois par an, communication des livres et documents sociaux et de poser par écrit des questions sur la gestion sociale, auxquelles il doit être répondu par écrit dans le délai d’un mois (art. 1855 du Code civil).')]),
    art('Exercice social et comptes', [
      p(`L’exercice social commence le lendemain du ${yearEndText(i.yearEnd)} et se termine le ${yearEndText(i.yearEnd)} de chaque année. Par exception, le premier exercice commence à la date d’immatriculation de la société et se termine le ${closing ? frDate(closing) : '[date]'}.`),
      p(i.taxRegime === 'is'
        ? 'La gérance tient une comptabilité conforme au plan comptable général. Elle établit chaque année les comptes annuels (bilan, compte de résultat, annexe) et un rapport écrit d’ensemble sur l’activité de la société, soumis à l’approbation des associés dans les six mois de la clôture.'
        : 'La gérance tient une comptabilité permettant de déterminer le résultat de la société et la part revenant à chaque associé. Elle rend compte de sa gestion au moins une fois par an par un rapport écrit d’ensemble sur l’activité de la société (art. 1856 du Code civil), soumis à l’approbation des associés dans les six mois de la clôture.'),
    ]),
    art('Affectation des résultats', [p(i.taxRegime === 'is'
      ? 'Le bénéfice distribuable est constitué par le bénéfice de l’exercice, diminué des pertes antérieures et augmenté du report bénéficiaire. Les associés décident, par décision collective ordinaire, de le distribuer, en tout ou partie, proportionnellement au nombre de parts de chacun, de le porter en réserve ou de le reporter à nouveau.'
      : 'Les bénéfices et les pertes sont répartis entre les associés proportionnellement au nombre de parts de chacun. Les associés peuvent décider, par décision collective ordinaire, de laisser tout ou partie des bénéfices à la disposition de la société, en réserve ou en compte courant.')]),
    art('Régime fiscal', [p(i.taxRegime === 'is'
      ? 'Les associés décident que la société opte pour l’impôt sur les sociétés en application des articles 206-3 et 239 du Code général des impôts. La gérance notifie cette option au service des impôts des entreprises avant la fin du troisième mois du premier exercice au titre duquel elle s’applique ; la société n’est soumise à l’impôt sur les sociétés qu’une fois cette notification faite dans ce délai. L’option peut être révoquée jusqu’au dernier jour du mois précédant la date limite de versement du premier acompte d’impôt sur les sociétés du cinquième exercice qui suit celui au titre duquel elle a été exercée ; à défaut, elle est irrévocable.'
      : 'La société relève du régime fiscal des sociétés de personnes prévu à l’article 8 du Code général des impôts : chaque associé est personnellement imposé sur la part des bénéfices correspondant à ses droits. La société dépose chaque année la déclaration de résultats prévue à cet effet.')]),
    art('Comptes courants d’associés', [p(`Avec l’accord de la gérance, les associés peuvent mettre à la disposition de la société les sommes dont celle-ci a besoin, en compte courant. Sauf convention particulière, ces sommes ne portent pas intérêt et sont remboursables à tout moment, sous réserve d’un préavis de ${i.currentAccountNotice} mois adressé à la gérance et dans la limite de la trésorerie disponible. La trésorerie disponible s’entend des sommes figurant sur les comptes de la société, déduction faite des dettes exigibles et des échéances d’emprunt et charges à payer dans les trois mois qui suivent.`)]),
    art('Dissolution et liquidation', [p('La société est dissoute à l’arrivée de son terme, sauf prorogation, par décision collective extraordinaire ou pour toute autre cause prévue par la loi. La dissolution n’intervient pas par le décès, l’incapacité ou la faillite personnelle d’un associé. La liquidation est faite par un ou plusieurs liquidateurs nommés par décision collective ordinaire. Après remboursement du nominal des parts, le boni de liquidation est réparti entre les associés à proportion de leurs parts. Pour les parts démembrées, le remboursement du nominal et le boni sont versés dans les conditions prévues à l’article « Droits et obligations attachés aux parts ».')]),
    art('Contestations', [p('Les contestations entre les associés, ou entre la société et les associés, relatives aux affaires sociales pendant la durée de la société ou de sa liquidation, font d’abord l’objet d’une tentative de règlement amiable, au besoin par la désignation d’un médiateur choisi d’un commun accord. À défaut d’accord dans un délai de deux mois à compter de la demande de l’une des parties, elles sont soumises aux tribunaux compétents du ressort du siège social.')]),
    art('Personnalité morale et actes antérieurs à l’immatriculation', [p(`La société jouit de la personnalité morale à compter de son immatriculation au registre du commerce et des sociétés. ${annexe.length ? 'Les actes accomplis pour son compte avant l’immatriculation figurent dans un état annexé aux présents statuts, dont la signature emporte reprise de ces engagements par la société dès son immatriculation (art. 1843 du Code civil).' : 'Aucun acte n’a été accompli pour son compte avant la signature des présentes.'} La gérance est en outre autorisée à prendre, pour le compte de la société en formation, les engagements nécessaires aux formalités de constitution ; ces engagements seront soumis à l’approbation des associés.`),
      ...(mandate ? [p(`Les associés donnent mandat à ${managers.join(' et ')} de prendre, au nom et pour le compte de la société en formation, entre la signature des présents statuts et l’immatriculation, les engagements suivants : signer l’avant-contrat portant sur le bien situé ${mandate.address.trim()}, au prix maximum de ${eur(mandate.maxPrice!)}${(mandate.loanAmount ?? 0) > 0 ? ` ; demander et accepter un prêt d’un montant maximum de ${eur(mandate.loanAmount!)}${(mandate.loanYears ?? 0) > 0 ? `, sur une durée maximale de ${fr(mandate.loanYears!)} ans` : ''}${(mandate.loanRate ?? 0) > 0 ? ` et à un taux maximal de ${String(mandate.loanRate).replace('.', ',')} % hors assurance` : ''}` : ''} ; souscrire l’assurance de ce bien. L’immatriculation de la société emporte reprise de ces engagements par la société (art. 1843 du Code civil et art. 6 du décret n° 78-704 du 3 juillet 1978).`)] : []),
    ]),
    art('Frais et formalités', [
      p('Les frais de constitution sont pris en charge par la société. Tous pouvoirs sont donnés au porteur d’un original des présentes, ainsi qu’à la gérance, pour accomplir les formalités de publicité, de dépôt et d’immatriculation, notamment auprès du guichet unique des formalités des entreprises, et pour déclarer les bénéficiaires effectifs de la société.'),
      p('Lors de la première mise à jour des statuts suivant l’immatriculation, la gérance peut supprimer les mentions relatives au premier gérant, aux actes antérieurs à l’immatriculation et aux formalités de constitution, sans décision particulière des associés.'),
    ]),
    { title: 'Signatures', blocks: [
      // version électronique, sur le modèle des actes signés en ligne : date de la dernière signature inscrite après
      // « Fait à …, le », mentions imprimées sous chaque signature, paraphe de chaque signataire sur chaque page
      ...(opts.electronic ? [
        { t: 'signdate' as const, text: `Fait à ${i.signPlace.trim()}, le` },
      ] : [
      p(`Fait à ${i.signPlace.trim()}, le ${frDate(i.signDate)}, en ${i.partners.length + 2} originaux, dont un pour chaque associé, un pour le dépôt au registre et un pour les archives de la société.`),
      p(`Chaque associé fait précéder sa signature de la mention manuscrite « Bon pour acceptation des présents statuts »${partnerManagers.length ? ', complétée pour l’associé gérant par « et des fonctions de gérant »' : ''}.${third ? ' Le gérant non associé fait précéder la sienne de la mention « Bon pour acceptation des fonctions de gérant ».' : ''}${sp.length ? ' Le conjoint intervenant fait précéder la sienne de la mention « Bon pour renonciation à la qualité d’associé ».' : ''}`),
      ]),
      { t: 'sign', parties: [
        ...i.partners.map((x) => (isCompany(x) ? `${fullName(x)}, représentée par ${x.company!.representative.trim()}, ${x.company!.representativeRole.trim()}` : fullName(x))),
        ...sp.map((x) => `${x.spouseName!.trim()}, conjoint intervenant`),
        ...(third ? [`${personName(third)}, gérant non associé`] : []),
      ], ...(opts.electronic ? { mentions: [
        ...i.partners.map((x) => (managers.includes(fullName(x)) ? 'Bon pour acceptation des présents statuts et des fonctions de gérant' : 'Bon pour acceptation des présents statuts')),
        ...sp.map(() => 'Bon pour renonciation à la qualité d’associé'),
        ...(third ? ['Bon pour acceptation des fonctions de gérant'] : []),
      ] } : {}) },
    ] },
    ...(annexe.length ? [{ title: 'Annexe – État des actes accomplis pour le compte de la société en formation', blocks: [{ t: 'list' as const, items: annexe }] }] : []),
  ];
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sci';
  return {
    title: `${projet ? 'Projet de statuts' : 'Statuts'} de la société civile immobilière ${name}`,
    subtitle: `Société civile immobilière au capital de ${eur(capital)} – Siège social : ${i.seat.trim()}`,
    sections, fileName: `${projet ? 'projet-statuts' : 'statuts'}-${slug}${opts.occulted ? '-version-occultee' : ''}.pdf`,
  };
}

export interface FormalityStep { label: string; detail: string }

/** Étapes après la signature des statuts (création en ligne). */
export function formalitySteps(i: SciStatutesInput): FormalityStep[] {
  const steps: FormalityStep[] = [
    i.cashPaid === 'appel'
      ? { label: 'Compte bancaire', detail: 'Ouvrir le compte de la SCI (le capital sera versé plus tard, sur appel du gérant) : aucun dépôt ni attestation n’est exigé pour l’immatriculation.' }
      : { label: 'Dépôt des apports', detail: 'Ouvrir un compte au nom de la société en formation et y déposer les apports en numéraire ; demander l’attestation de dépôt des fonds (facultative pour le greffe).' },
    { label: 'Signature des statuts', detail: 'Chaque associé paraphe chaque page et signe avec la mention « Bon pour acceptation des présents statuts ».' },
    { label: 'Annonce légale', detail: 'Publier l’avis de constitution dans un journal d’annonces légales du département du siège (tarif forfaitaire fixé par arrêté).' },
    { label: 'Dossier au guichet unique', detail: 'Sur formalites.entreprises.gouv.fr : statuts signés, attestation de parution, justificatif du siège, pièce d’identité et déclaration de non-condamnation du ou des gérants, déclaration des bénéficiaires effectifs.' },
    { label: 'Kbis et compte', detail: 'À réception du Kbis, la banque débloque les fonds ; reprendre les actes de l’annexe et déclarer la société dans Immo-Zen.' },
  ];
  if (i.taxRegime === 'is') steps.splice(3, 0, { label: 'Option pour l’IS', detail: 'Cocher l’option pour l’impôt sur les sociétés dans le dossier d’immatriculation (ou la notifier au service des impôts avant la fin du 3e mois du premier exercice).' });
  if (i.partners.some((x) => x.inKind)) steps.splice(1, 0, { label: 'Apport du bien chez le notaire', detail: 'L’apport d’un immeuble est constaté par acte notarié et publié au service de la publicité foncière.' });
  return steps;
}
