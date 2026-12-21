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

export const STATUTES_MODEL_VERSION = '2026-12-19 (validé par avocat)';
/**
 * Clauses ajoutées le 21/12/2026 (associé personne morale, parts démembrées, droit de vote en cas de démembrement) :
 * pas encore validées par l'avocat. Tant que ce drapeau est vrai, des statuts qui les utilisent ne sont générés
 * que pour l'administrateur (exemples à soumettre à l'avocat). Le passer à faux une fois le texte validé.
 */
export const EXTENDED_CLAUSES_PENDING = true;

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
  /** Apport en numéraire, en euros. */
  cash: number;
  /** Apport en nature (bien immobilier) : description et valeur. */
  inKind?: { description: string; value: number } | null;
  /** Filiation, demandée pour la déclaration de non-condamnation des gérants. */
  fatherName?: string;
  motherName?: string;
}

/** Gérant non associé (personne physique). */
export interface ThirdManager {
  civility: Civility; firstName: string; lastName: string; birthName?: string; birthDate: string; birthPlace: string;
  nationality: string; address: string; fatherName: string; motherName: string;
}

/**
 * Parts souscrites en démembrement : un apport en numéraire fait conjointement par le ou les usufruitiers et le
 * nu-propriétaire (indices dans la liste des associés).
 */
export interface DismemberedLot { usufructuaries: number[]; bareOwner: number; cash: number }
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
  approval: Approval;
  majority: Majority;
  /** Préavis de remboursement des comptes courants, en mois. */
  currentAccountNotice: number;
  signPlace: string;
  signDate: string;
}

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
  return out;
}

export interface StatutesCheck { errors: string[]; warnings: string[] }

/** Points bloquants (le document n'est pas généré) et points à vérifier. */
export function checkStatutes(i: SciStatutesInput): StatutesCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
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
    if (p.inKind && (!p.inKind.description.trim() || !(p.inKind.value > 0))) errors.push(`${who} : décrivez le bien apporté et sa valeur.`);
    if (i.nominal > 0 && !Number.isInteger(Math.round(partsOf(i, p) * 1e6) / 1e6)) errors.push(`${who} : l’apport (${eur(contribution(p))}) doit être un multiple de la valeur d’une part (${eur(i.nominal)}).`);
    if (!company && p.marital === 'marie_communaute') {
      warnings.push(`${who} est marié(e) sous un régime de communauté : si l’apport provient de biens communs, le conjoint${p.spouseName ? ` (${p.spouseName})` : ''} doit en être averti et peut revendiquer la qualité d’associé (art. 1832-2 du Code civil). Une clause l’indique dans les statuts.`);
      if (!p.spouseName?.trim()) errors.push(`${who} : indiquez le nom du conjoint.`);
      if (p.spouseClaims) errors.push(`${who} : le conjoint revendique la qualité d’associé. Ajoutez-le comme associé et répartissez l’apport entre vous (moitié chacun).`);
    }
    if (p.inKind) warnings.push(`${who} apporte un bien immobilier : l’apport doit être constaté par un notaire (publicité foncière) et peut entraîner des droits et une plus-value. Faites-le chiffrer avant de signer.`);
  });
  lotsOf(i).forEach((l, k) => {
    const who = `Parts démembrées n° ${k + 1}`;
    if (!l.usufructuaries.length) errors.push(`${who} : choisissez l’usufruitier.`);
    if (!i.partners[l.bareOwner]) errors.push(`${who} : choisissez le nu-propriétaire.`);
    if (l.usufructuaries.includes(l.bareOwner)) errors.push(`${who} : l’usufruitier et le nu-propriétaire sont des personnes différentes.`);
    if (l.usufructuaries.some((u) => isCompany(i.partners[u] ?? emptyPartner()))) errors.push(`${who} : l’usufruit est réservé ici à une personne physique.`);
    if (!(l.cash > 0)) errors.push(`${who} : indiquez le montant de l’apport.`);
    else if (i.nominal > 0 && !Number.isInteger(Math.round(lotParts(i, l) * 1e6) / 1e6)) errors.push(`${who} : l’apport (${eur(l.cash)}) doit être un multiple de la valeur d’une part (${eur(i.nominal)}).`);
  });
  if (lotsOf(i).length) warnings.push('Parts démembrées : chaque partie paie sa quote-part de l’apport selon la valeur de l’usufruit et de la nue-propriété (barème de l’article 669 du CGI selon l’âge de l’usufruitier). Si l’argent du nu-propriétaire vient d’une donation de l’usufruitier, elle doit être déclarée. Faites valider le montage par un notaire.');
  if (i.partners.some(isCompany)) warnings.push('Associé personne morale : joindre au dossier un extrait Kbis de moins de 3 mois de la société associée, et déclarer comme bénéficiaires effectifs les personnes physiques qui la contrôlent.');
  if (i.thirdManager) {
    const t = i.thirdManager;
    if (!t.firstName.trim() || !t.lastName.trim() || !t.birthDate || !t.birthPlace.trim() || !t.address.trim()) errors.push('Gérant non associé : nom, prénom, date et lieu de naissance et adresse obligatoires.');
  }
  if (!(i.nominal > 0)) errors.push('Indiquez la valeur nominale d’une part.');
  if (!i.managers.filter((m) => m.trim()).length) errors.push('Désignez au moins un gérant.');
  if (!i.signPlace.trim() || !i.signDate) errors.push('Indiquez le lieu et la date de signature.');
  if (i.taxRegime === 'ir') warnings.push('SCI à l’IR : l’objet social est limité à la location nue. Une activité de location meublée habituelle rendrait la société imposable à l’IS.');
  if (i.taxRegime === 'is') warnings.push('Option pour l’IS : à notifier au service des impôts avant la fin du 3e mois du premier exercice (case à cocher lors de l’immatriculation). Elle est révocable jusqu’à la fin du 5e exercice qui suit, puis définitive.');
  if (capitalOf(i) > 0 && capitalOf(i) < 100) warnings.push('Capital très faible : les banques demandent souvent des apports ou des comptes courants plus importants.');
  return { errors, warnings };
}

const p = (text: string): Block => ({ t: 'p', text });

/** Statuts complets, prêts à être relus puis signés par tous les associés. */
export function buildStatutes(i: SciStatutesInput): { title: string; subtitle: string; sections: DocSection[]; fileName: string } {
  const capital = capitalOf(i);
  const total = totalParts(i);
  const lots = lotsOf(i);
  const lotNames = (l: DismemberedLot) => ({ usu: l.usufructuaries.map((u) => fullName(i.partners[u]!)).join(' et '), bare: fullName(i.partners[l.bareOwner]!) });
  const name = i.name.trim();
  const managers = i.managers.map((m) => m.trim()).filter(Boolean);
  const cashTotal = i.partners.reduce((s, x) => s + (Number(x.cash) || 0), 0) + lots.reduce((s, l) => s + (Number(l.cash) || 0), 0);
  const inKind = i.partners.filter((x) => x.inKind);
  const majorityText = { deux_tiers: 'par des associés représentant au moins les deux tiers des parts sociales', trois_quarts: 'par des associés représentant au moins les trois quarts des parts sociales', unanimite: 'à l’unanimité des associés' }[i.majority];
  let n = 0;
  const art = (title: string, blocks: Block[]): DocSection => ({ title: `Article ${++n} – ${title}`, blocks });

  let first = 0;
  const partsRows: [string, string][] = i.partners.map((x) => {
    const k = Math.round(partsOf(i, x));
    const from = first + 1; first += k;
    return [fullName(x), `${fr(k)} parts, numérotées de ${fr(from)} à ${fr(first)}`] as [string, string];
  }).filter((_, k) => partsOf(i, i.partners[k]!) > 0);
  for (const l of lots) {
    const k = Math.round(lotParts(i, l));
    const from = first + 1; first += k;
    const nm = lotNames(l);
    partsRows.push([`${nm.usu} (usufruit) et ${nm.bare} (nue-propriété)`, `${fr(k)} parts, numérotées de ${fr(from)} à ${fr(first)}, ${l.usufructuaries.length > 1 ? 'l’usufruit appartenant indivisément à ' + nm.usu : 'en usufruit à ' + nm.usu} et en nue-propriété à ${nm.bare}`]);
  }

  const sections: DocSection[] = [
    { title: 'Les soussignés', blocks: [
      ...i.partners.map((x) => p(isCompany(x)
        ? `La société ${fullName(x)}, ${x.company!.form.trim()} au capital de ${eur(x.company!.capital || 0)}, dont le siège social est situé ${x.company!.seat.trim()}, immatriculée au registre du commerce et des sociétés de ${x.company!.rcsCity.trim()} sous le numéro ${x.company!.siren.replace(/\s/g, '').replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}, représentée par ${x.company!.representative.trim()}, en sa qualité de ${x.company!.representativeRole.trim()}, dûment habilité(e) à l’effet des présentes.`
        : `${fullName(x)}, né(e) le ${frDate(x.birthDate)} à ${x.birthPlace.trim()}, de nationalité ${x.nationality.trim() || 'française'}, demeurant ${x.address.trim()}, ${MARITAL_LABELS[x.marital]}${x.spouseName?.trim() && (x.marital === 'marie_communaute' || x.marital === 'marie_separation' || x.marital === 'pacse') ? ` avec ${x.spouseName.trim()}` : ''}.`)),
      p('Ont établi ainsi qu’il suit les statuts d’une société civile qu’ils sont convenus de constituer entre eux.'),
    ] },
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
    art('Siège social', [p(`Le siège social est fixé au ${i.seat.trim()}. Il peut être transféré en tout autre lieu par décision de la gérance, sous réserve de ratification par la plus prochaine décision collective ordinaire des associés.`)]),
    art('Durée', [p(`La durée de la société est fixée à ${i.duration} années à compter de son immatriculation au registre du commerce et des sociétés, sauf dissolution anticipée ou prorogation.`)]),
    art('Apports', [
      ...(cashTotal > 0 ? [p(`Les associés apportent à la société les sommes en numéraire suivantes, soit au total ${eur(cashTotal)} :`),
        { t: 'kv' as const, rows: i.partners.filter((x) => x.cash > 0).map((x) => [fullName(x), eur(x.cash)] as [string, string]) },
        ...lots.map((l) => { const nm = lotNames(l); return p(`${nm.usu}, pour l’usufruit, et ${nm.bare}, pour la nue-propriété, apportent conjointement la somme de ${eur(l.cash)}, en contrepartie de laquelle leur sont attribuées des parts sociales démembrées, dans la proportion convenue entre eux de la valeur de l’usufruit et de la nue-propriété.`); }),
        p('Ces sommes ont été déposées, avant la signature des présentes, sur un compte ouvert au nom de la société en formation, ainsi qu’il résulte d’une attestation du dépositaire. Elles seront mises à la disposition de la gérance dès l’immatriculation de la société.')] : []),
      ...inKind.map((x) => p(`${fullName(x)} apporte à la société le bien suivant : ${x.inKind!.description.trim()}. Cet apport est évalué à ${eur(x.inKind!.value)}. Il fera l’objet d’un acte notarié et de la publicité foncière ; la société en aura la propriété et la jouissance à compter de la signature de cet acte.`)),
      ...i.partners.filter((x) => x.marital === 'marie_communaute').map((x) => p(`Conformément à l’article 1832-2 du Code civil, ${x.spouseName?.trim() || '[nom du conjoint]'}, conjoint de ${fullName(x)}, a été averti de l’apport fait au moyen de biens communs et ${x.spouseClaims ? 'déclare revendiquer la qualité d’associé pour la moitié des parts souscrites' : 'déclare ne pas vouloir être personnellement associé et renonce à revendiquer cette qualité'}. Il intervient aux présentes à cet effet.`)),
      p(`Total des apports : ${eur(capital)}.`),
    ]),
    art('Capital social', [
      p(`Le capital social est fixé à la somme de ${eur(capital)}. Il est divisé en ${fr(total)} parts sociales de ${eur(i.nominal)} chacune, entièrement libérées, numérotées de 1 à ${fr(total)} et attribuées aux associés en proportion de leurs apports :`),
      { t: 'kv', rows: partsRows },
      p('Le capital peut être augmenté ou réduit par décision collective extraordinaire des associés.'),
    ]),
    art('Droits et obligations attachés aux parts', [
      p('Chaque part sociale donne droit à une fraction des bénéfices et de l’actif social proportionnelle au nombre de parts existantes ; elle donne droit à une voix dans les décisions collectives.'),
      p('À l’égard des tiers, les associés répondent indéfiniment des dettes sociales à proportion de leur part dans le capital social à la date de l’exigibilité ou de la cessation des paiements (art. 1857 du Code civil). Les créanciers ne peuvent poursuivre un associé qu’après avoir préalablement et vainement poursuivi la société (art. 1858).'),
      p(i.dismemberVote === 'usufruitier' && lots.length
        ? 'Les parts sont indivisibles à l’égard de la société. Les copropriétaires indivis sont représentés par un mandataire unique. En cas de démembrement, le droit de vote appartient à l’usufruitier pour les décisions collectives ordinaires et au nu-propriétaire pour les décisions collectives extraordinaires. L’usufruitier et le nu-propriétaire sont tous deux convoqués à toutes les décisions collectives et ont le droit d’y participer (art. 1844 du Code civil).'
        : 'Les parts sont indivisibles à l’égard de la société. Les copropriétaires indivis sont représentés par un mandataire unique. En cas de démembrement, le droit de vote appartient au nu-propriétaire, sauf pour les décisions relatives à l’affectation des bénéfices, où il est réservé à l’usufruitier ; l’usufruitier est convoqué à toutes les décisions collectives.'),
      ...(lots.length ? [p('En cas de démembrement, les bénéfices distribués reviennent à l’usufruitier ; les réserves et le prix de cession des parts reviennent au nu-propriétaire, sous réserve des droits de l’usufruitier tels que fixés par la loi ou convenus entre eux.')] : []),
    ]),
    art('Cession et transmission des parts', [
      p('La cession des parts est constatée par écrit. Elle est rendue opposable à la société par sa signification ou par le dépôt d’un original de l’acte au siège social contre remise d’une attestation, et aux tiers après accomplissement de ces formalités et publication au registre du commerce et des sociétés.'),
      p({
        tous: 'Les parts ne peuvent être cédées, à quelque personne que ce soit, y compris entre associés, qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
        sauf_associes: 'Les parts sont librement cessibles entre associés. Elles ne peuvent être cédées à des tiers étrangers à la société, y compris aux conjoints, ascendants et descendants, qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
        sauf_famille: 'Les parts sont librement cessibles entre associés, ainsi qu’aux conjoints, ascendants et descendants des associés. Elles ne peuvent être cédées à d’autres personnes qu’avec l’agrément préalable des associés donné par décision collective extraordinaire.',
      }[i.approval]),
      p('Le projet de cession est notifié à la société et à chacun des associés. Si l’agrément est refusé, les associés, ou la société, sont tenus d’acquérir ou de faire acquérir les parts dans les conditions des articles 1862 et 1863 du Code civil, le prix étant fixé, à défaut d’accord, conformément à l’article 1843-4. Si aucune décision n’est notifiée dans un délai de six mois à compter de la dernière notification, l’agrément est réputé acquis.'),
      p(`En cas de décès d’un associé, la société continue avec ses héritiers ou légataires${i.approval === 'tous' ? ', sous réserve de leur agrément par les associés survivants dans les conditions prévues pour les cessions' : i.approval === 'sauf_associes' ? ', sous réserve de l’agrément de ceux qui ne sont pas déjà associés' : ', sous réserve de l’agrément de ceux qui ne sont ni conjoint, ni ascendant, ni descendant d’un associé'}. Les héritiers ou légataires non agréés ont droit à la valeur des parts de leur auteur, fixée conformément à l’article 1843-4.`),
    ]),
    art('Retrait d’un associé', [p('Un associé peut se retirer totalement ou partiellement de la société avec l’autorisation des autres associés donnée par décision collective extraordinaire, ou pour justes motifs par décision de justice (art. 1869 du Code civil). Il a droit au remboursement de la valeur de ses parts, fixée à défaut d’accord conformément à l’article 1843-4.')]),
    art('Gérance', [
      p(`La société est administrée par un ou plusieurs gérants, associés ou non, personnes physiques ou morales, nommés par décision collective ordinaire. ${managers.length > 1 ? 'Les premiers gérants sont' : 'Le premier gérant est'} : ${managers.join(', ')}, nommé${managers.length > 1 ? 's' : ''} pour une durée indéterminée.`),
      p('Dans les rapports avec les tiers, le gérant engage la société par les actes entrant dans l’objet social. Dans les rapports entre associés, il peut faire tous actes de gestion dans l’intérêt de la société. En cas de pluralité de gérants, chacun exerce séparément ces pouvoirs, sauf le droit pour chacun de s’opposer à une opération avant qu’elle soit conclue.'),
      p(`À titre de mesure d’ordre interne, inopposable aux tiers, le gérant ne peut, sans y avoir été autorisé par une décision collective extraordinaire : acquérir, vendre, échanger ou apporter un immeuble ; ${i.borrowLimit > 0 ? `contracter un emprunt ou consentir une sûreté pour un montant supérieur à ${eur(i.borrowLimit)}` : 'contracter un emprunt ou consentir une hypothèque ou toute autre sûreté sur les biens sociaux'} ; se porter caution au nom de la société.`),
      p(i.managerPaid ? 'Le gérant peut recevoir une rémunération, dont le montant et les modalités sont fixés par décision collective ordinaire. Il a droit en outre au remboursement de ses frais sur justificatifs.' : 'Les fonctions de gérant sont exercées à titre gratuit ; le gérant a droit au remboursement de ses frais sur justificatifs.'),
      p('Le gérant est révocable par décision des associés représentant plus de la moitié des parts sociales ; si la révocation est décidée sans juste motif, elle peut donner lieu à des dommages et intérêts (art. 1851 du Code civil). Il peut démissionner en prévenant les associés au moins trois mois à l’avance.'),
    ]),
    art('Décisions collectives', [
      p('Les décisions collectives sont prises en assemblée, par consultation écrite ou par un acte signé de tous les associés. L’assemblée est convoquée par la gérance quinze jours au moins avant sa réunion, par lettre recommandée ou courrier électronique, avec l’ordre du jour et le texte des résolutions. Les associés peuvent participer par visioconférence. Tout associé peut se faire représenter par un autre associé ou par son conjoint.'),
      p('Sont qualifiées d’ordinaires les décisions relatives à l’approbation des comptes, à l’affectation des résultats, à la nomination, la révocation et la rémunération des gérants, et toutes celles qui ne modifient pas les statuts. Elles sont adoptées par un ou plusieurs associés représentant plus de la moitié des parts sociales.'),
      p(`Sont qualifiées d’extraordinaires les décisions modifiant les statuts, l’agrément des cessions, les opérations soumises à autorisation au titre de l’article « Gérance », la dissolution anticipée et la prorogation. Elles sont adoptées ${majorityText}. L’augmentation des engagements d’un associé exige son consentement (art. 1836 du Code civil).`),
      p('Les décisions sont constatées par des procès-verbaux signés par la gérance et établis sur un registre spécial, coté et paraphé.'),
    ]),
    art('Information des associés', [p('Les associés ont le droit d’obtenir, au moins une fois par an, communication des livres et documents sociaux et de poser par écrit des questions sur la gestion sociale, auxquelles il doit être répondu par écrit dans le délai d’un mois (art. 1855 du Code civil).')]),
    art('Exercice social et comptes', [
      p(`L’exercice social commence le lendemain du ${yearEndText(i.yearEnd)} et se termine le ${yearEndText(i.yearEnd)} de chaque année. ${i.firstYearEnd ? `Par exception, le premier exercice commence à l’immatriculation et se termine le ${frDate(i.firstYearEnd)}.` : 'Par exception, le premier exercice commence à l’immatriculation de la société.'}`),
      p(i.taxRegime === 'is'
        ? 'La gérance tient une comptabilité conforme au plan comptable général. Elle établit chaque année les comptes annuels (bilan, compte de résultat, annexe) et un rapport écrit d’ensemble sur l’activité de la société, soumis à l’approbation des associés dans les six mois de la clôture.'
        : 'La gérance tient une comptabilité permettant de déterminer le résultat de la société et la part revenant à chaque associé. Elle rend compte de sa gestion au moins une fois par an par un rapport écrit d’ensemble sur l’activité de la société (art. 1856 du Code civil), soumis à l’approbation des associés dans les six mois de la clôture.'),
    ]),
    art('Affectation des résultats', [p(i.taxRegime === 'is'
      ? 'Le bénéfice distribuable est constitué par le bénéfice de l’exercice, diminué des pertes antérieures et augmenté du report bénéficiaire. Les associés décident, par décision collective ordinaire, de le distribuer, en tout ou partie, proportionnellement au nombre de parts de chacun, de le porter en réserve ou de le reporter à nouveau.'
      : 'Les bénéfices et les pertes sont répartis entre les associés proportionnellement au nombre de parts de chacun. Les associés peuvent décider, par décision collective ordinaire, de laisser tout ou partie des bénéfices à la disposition de la société, en réserve ou en compte courant.')]),
    art('Régime fiscal', [p(i.taxRegime === 'is'
      ? 'Les associés décident que la société opte pour l’impôt sur les sociétés en application des articles 206-3 et 239 du Code général des impôts. Cette option est notifiée au service des impôts des entreprises dans les délais légaux. Elle peut être révoquée jusqu’au dernier jour du mois précédant la date limite de versement du premier acompte d’impôt sur les sociétés du cinquième exercice qui suit celui au titre duquel elle a été exercée ; à défaut, elle est irrévocable.'
      : 'La société relève du régime fiscal des sociétés de personnes prévu à l’article 8 du Code général des impôts : chaque associé est personnellement imposé sur la part des bénéfices correspondant à ses droits. La société dépose chaque année la déclaration de résultats prévue à cet effet.')]),
    art('Comptes courants d’associés', [p(`Avec l’accord de la gérance, les associés peuvent mettre à la disposition de la société les sommes dont celle-ci a besoin, en compte courant. Sauf convention particulière, ces sommes ne portent pas intérêt et sont remboursables à tout moment, sous réserve d’un préavis de ${i.currentAccountNotice} mois adressé à la gérance et de la trésorerie disponible de la société.`)]),
    art('Dissolution et liquidation', [p('La société est dissoute à l’arrivée de son terme, sauf prorogation, par décision collective extraordinaire ou pour toute autre cause prévue par la loi. La dissolution n’intervient pas par le décès, l’incapacité ou la faillite personnelle d’un associé. La liquidation est faite par un ou plusieurs liquidateurs nommés par décision collective ordinaire. Après remboursement du nominal des parts, le boni de liquidation est réparti entre les associés à proportion de leurs parts.')]),
    art('Contestations', [p('Les contestations entre les associés, ou entre la société et les associés, relatives aux affaires sociales pendant la durée de la société ou de sa liquidation, sont soumises aux tribunaux compétents du siège social.')]),
    art('Personnalité morale et actes antérieurs à l’immatriculation', [p('La société jouit de la personnalité morale à compter de son immatriculation au registre du commerce et des sociétés. Les actes accomplis pour son compte avant l’immatriculation figurent dans un état annexé aux présents statuts, dont la signature emporte reprise de ces engagements par la société dès son immatriculation (art. 1843 du Code civil). La gérance est en outre autorisée à prendre, pour le compte de la société en formation, les engagements nécessaires à l’ouverture du compte bancaire et aux formalités de constitution.')]),
    art('Frais et formalités', [p('Les frais de constitution sont pris en charge par la société. Tous pouvoirs sont donnés au porteur d’un original des présentes, ainsi qu’à la gérance, pour accomplir les formalités de publicité, de dépôt et d’immatriculation, notamment auprès du guichet unique des formalités des entreprises, et pour déclarer les bénéficiaires effectifs de la société.')]),
    { title: 'Signatures', blocks: [
      p(`Fait à ${i.signPlace.trim()}, le ${frDate(i.signDate)}, en ${i.partners.length + 2} originaux, dont un pour chaque associé, un pour le dépôt au registre et un pour les archives de la société.`),
      p('Chaque associé fait précéder sa signature de la mention manuscrite « Bon pour acceptation des présents statuts ». Les gérants non associés font précéder la leur de la mention « Bon pour acceptation des fonctions de gérant ».'),
      { t: 'sign', parties: [...i.partners.map((x) => (isCompany(x) ? `${fullName(x)}, représentée par ${x.company!.representative.trim()}` : fullName(x))), ...managers.filter((m) => !i.partners.some((x) => fullName(x) === m))] },
    ] },
    { title: 'Annexe – État des actes accomplis pour le compte de la société en formation', blocks: [
      { t: 'list', items: [`Ouverture d’un compte au nom de la société en formation et dépôt des apports en numéraire (${eur(cashTotal)}).`, 'Publication de l’avis de constitution dans un support habilité à recevoir les annonces légales.', '[Autres actes, le cas échéant : signature d’un compromis de vente avec faculté de substitution…]'] },
    ] },
  ];
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sci';
  return {
    title: `Statuts de la société civile immobilière ${name}`,
    subtitle: `Société civile immobilière au capital de ${eur(capital)} – Siège social : ${i.seat.trim()}`,
    sections, fileName: `statuts-${slug}.pdf`,
  };
}

export interface FormalityStep { label: string; detail: string }

/** Étapes après la signature des statuts (création en ligne). */
export function formalitySteps(i: SciStatutesInput): FormalityStep[] {
  const steps: FormalityStep[] = [
    { label: 'Dépôt des apports', detail: 'Ouvrir un compte au nom de la société en formation et y déposer les apports en numéraire ; demander l’attestation de dépôt des fonds.' },
    { label: 'Signature des statuts', detail: 'Chaque associé paraphe chaque page et signe avec la mention « Bon pour acceptation des présents statuts ».' },
    { label: 'Annonce légale', detail: 'Publier l’avis de constitution dans un journal d’annonces légales du département du siège (tarif forfaitaire fixé par arrêté).' },
    { label: 'Dossier au guichet unique', detail: 'Sur formalites.entreprises.gouv.fr : statuts signés, attestation de parution, justificatif du siège, pièce d’identité et déclaration de non-condamnation du ou des gérants, déclaration des bénéficiaires effectifs.' },
    { label: 'Kbis et compte', detail: 'À réception du Kbis, la banque débloque les fonds ; reprendre les actes de l’annexe et déclarer la société dans Immo-Zen.' },
  ];
  if (i.taxRegime === 'is') steps.splice(3, 0, { label: 'Option pour l’IS', detail: 'Cocher l’option pour l’impôt sur les sociétés dans le dossier d’immatriculation (ou la notifier au service des impôts avant la fin du 3e mois du premier exercice).' });
  if (i.partners.some((x) => x.inKind)) steps.splice(1, 0, { label: 'Apport du bien chez le notaire', detail: 'L’apport d’un immeuble est constaté par acte notarié et publié au service de la publicité foncière.' });
  return steps;
}
