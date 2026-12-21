/**
 * Dossier de création d'une SCI, de la saisie au Kbis : étapes de la frise, informations exigées par le guichet
 * unique (formalites.entreprises.gouv.fr), pièces à joindre, bénéficiaires effectifs, texte de l'annonce légale.
 * Sources : guide Infogreffe « Immatriculation d'une société civile » (pièces), Code monétaire et financier
 * art. L561-2-2 et R561-1 (bénéficiaires effectifs : plus de 25 % du capital ou des droits de vote, à défaut le
 * représentant légal), décret n° 78-704 art. 22 (avis de constitution).
 */
import type { DocSection } from './leaseContract.ts';
import {
  capitalOf, checkStatutes, contribution, fullName, isCompany, lotsOf, personName, rightsOf, totalParts,
  type Civility, type SciStatutesInput,
} from './sciStatutes.ts';

export type SeatType = 'domicile' | 'local' | 'domiciliation';
export const SEAT_LABELS: Record<SeatType, string> = {
  domicile: 'Au domicile d’un gérant',
  local: 'Dans un local (propriété ou bail)',
  domiciliation: 'Chez une société de domiciliation',
};

/** Réponses du dossier (statuts + informations du guichet unique + suivi des formalités). */
export interface SciDossier extends SciStatutesInput {
  /** Statuts types Immo-Zen, ou statuts déjà rédigés (avocat, notaire) déposés par le client. */
  mode: 'modele' | 'propres';
  ownStatutes?: { docId: string; title: string } | null;
  seatType?: SeatType;
  /** Nom de la société de domiciliation. */
  domiciliataire?: string;
  /** Début d'activité (souvent la date d'immatriculation ou du premier achat). */
  startDate?: string;
  /** Option pour la TVA (location de locaux professionnels nus) ; sinon non assujettie. */
  vatOption?: boolean;
  email?: string;
  phone?: string;
  /** Étapes de formalités faites : clé → date (AAAA-MM-JJ). */
  done?: Record<string, string>;
  /** Pièces réunies (clé → vrai). */
  pieces?: Record<string, boolean>;
  siren?: string;
  /** Horodatage de la dernière modification (synchronisation entre appareils). */
  savedAt?: number;
}

export type StepKey =
  | 'depart' | 'societe' | 'siege' | 'associes' | 'gerance' | 'regles' | 'beneficiaires' | 'statuts'
  | 'apports' | 'notaire' | 'signature' | 'annonce' | 'guichet' | 'kbis';
export interface DossierStep { key: StepKey; label: string; phase: 'saisie' | 'formalites' }

/** Étapes de la frise, selon les réponses (règles des statuts seulement avec le modèle, notaire si apport d'immeuble). */
export function dossierSteps(d: SciDossier): DossierStep[] {
  const inKind = d.partners.some((p) => p.inKind);
  const steps: (DossierStep | false)[] = [
    { key: 'depart', label: 'Votre projet', phase: 'saisie' },
    { key: 'societe', label: 'La société', phase: 'saisie' },
    { key: 'siege', label: 'Siège et activité', phase: 'saisie' },
    { key: 'associes', label: 'Associés et apports', phase: 'saisie' },
    { key: 'gerance', label: 'Gérance', phase: 'saisie' },
    d.mode === 'modele' && { key: 'regles', label: 'Règles de fonctionnement', phase: 'saisie' },
    { key: 'beneficiaires', label: 'Bénéficiaires effectifs', phase: 'saisie' },
    { key: 'statuts', label: d.mode === 'modele' ? 'Statuts' : 'Vos statuts', phase: 'saisie' },
    { key: 'apports', label: 'Dépôt des apports', phase: 'formalites' },
    inKind && { key: 'notaire', label: 'Apport du bien chez le notaire', phase: 'formalites' },
    { key: 'signature', label: 'Signature des statuts', phase: 'formalites' },
    { key: 'annonce', label: 'Annonce légale', phase: 'formalites' },
    { key: 'guichet', label: 'Dépôt au guichet unique', phase: 'formalites' },
    { key: 'kbis', label: 'Kbis reçu', phase: 'formalites' },
  ];
  return steps.filter((s): s is DossierStep => !!s);
}

const STATUTE_STEP: [RegExp, StepKey][] = [
  [/dénomination de la société|siège social|durée|clôture/i, 'societe'],
  [/gérant/i, 'gerance'],
  [/lieu et la date de signature/i, 'statuts'],
];

/** Informations manquantes, rangées par étape (bloquent la génération des statuts ou le dossier). */
export function dossierErrors(d: SciDossier): Partial<Record<StepKey, string[]>> {
  const out: Partial<Record<StepKey, string[]>> = {};
  const add = (k: StepKey, e: string) => { (out[k] ??= []).push(e); };
  for (const e of checkStatutes(d).errors) add(STATUTE_STEP.find(([re]) => re.test(e))?.[1] ?? 'associes', e);
  if (!d.seatType) add('siege', 'Indiquez où est installé le siège (justificatif à joindre au dossier).');
  if (d.seatType === 'domiciliation' && !d.domiciliataire?.trim()) add('siege', 'Indiquez la société de domiciliation.');
  if (!d.startDate) add('siege', 'Indiquez la date de début d’activité.');
  if (!d.email?.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email.trim())) add('siege', 'Indiquez l’adresse e-mail de la société (demandée par le guichet unique).');
  for (const g of managerPeople(d)) {
    if (g.partner === null) continue; // gérant non associé : contrôlé avec les statuts
    if (!g.fatherName?.trim() || !g.motherName?.trim()) add('gerance', `${g.name} : noms et prénoms du père et de la mère (déclaration de non-condamnation et de filiation).`);
  }
  d.partners.forEach((p) => {
    if (!isCompany(p) || !p.controllers) return;
    p.controllers.forEach((c, k) => {
      if (!c.name.trim() || !c.birthDate || !c.birthPlace.trim() || !c.address.trim()) add('beneficiaires', `${fullName(p)}, personne ${k + 1} : nom, date et lieu de naissance et adresse obligatoires.`);
    });
  });
  if (d.partners.some((p) => isCompany(p) && !(p.controllers ?? []).length)) add('beneficiaires', 'Indiquez les personnes physiques qui détiennent plus de 25 % de chaque société associée (ou son dirigeant si personne ne dépasse 25 %).');
  if (d.mode === 'propres' && !d.ownStatutes) add('statuts', 'Déposez vos statuts (PDF) pour les joindre au dossier.');
  return out;
}

/** Gérants personnes physiques, avec leur filiation. */
export function managerPeople(d: SciDossier): { name: string; fatherName?: string; motherName?: string; partner: number | null }[] {
  const out: { name: string; fatherName?: string; motherName?: string; partner: number | null }[] = [];
  d.managers.forEach((m) => {
    const k = d.partners.findIndex((p) => fullName(p) === m);
    const p = d.partners[k];
    if (p && !isCompany(p)) out.push({ name: m, fatherName: p.fatherName, motherName: p.motherName, partner: k });
    else if (!p && d.thirdManager && personName(d.thirdManager) === m) out.push({ name: m, fatherName: d.thirdManager.fatherName, motherName: d.thirdManager.motherName, partner: null });
  });
  return out;
}

export interface BeneficialOwner { name: string; full: number; usufruct: number; bare: number; indirect: number; reason: string }

/**
 * Bénéficiaires effectifs : personnes physiques qui détiennent, directement ou indirectement, plus de 25 % du capital
 * ou des droits de vote. En cas de démembrement, usufruitier et nu-propriétaire sont tous deux retenus (approche
 * prudente recommandée, la loi ne tranchant pas). À défaut, le ou les gérants (représentants légaux).
 */
export function beneficialOwners(d: SciDossier): BeneficialOwner[] {
  const total = totalParts(d);
  if (!total) return [];
  const pct = (n: number) => Math.round((n / total) * 10000) / 100;
  const map = new Map<string, BeneficialOwner>();
  const get = (name: string) => { let b = map.get(name); if (!b) { b = { name, full: 0, usufruct: 0, bare: 0, indirect: 0, reason: '' }; map.set(name, b); } return b; };
  d.partners.forEach((p, k) => {
    const r = rightsOf(d, k);
    if (isCompany(p)) {
      const share = r.full + r.bare + r.usufruct;
      for (const c of p.controllers ?? []) if (c.name.trim()) get(c.name.trim()).indirect += pct(share) * (Number(c.pct) || 0) / 100;
      return;
    }
    const b = get(fullName(p));
    b.full += pct(r.full); b.usufruct += pct(r.usufruct); b.bare += pct(r.bare);
  });
  const round = (n: number) => Math.round(n * 100) / 100;
  const list = [...map.values()].map((b) => ({ ...b, full: round(b.full), usufruct: round(b.usufruct), bare: round(b.bare), indirect: round(b.indirect) }))
    .filter((b) => b.full + b.bare + b.indirect > 25 || b.full + b.usufruct + b.indirect > 25)
    .map((b) => ({ ...b, reason: [b.full && `${b.full} % en pleine propriété`, b.bare && `${b.bare} % en nue-propriété`, b.usufruct && `${b.usufruct} % en usufruit`, b.indirect && `${b.indirect} % indirectement`].filter(Boolean).join(', ') }));
  if (list.length) return list;
  return managerPeople(d).map((g) => ({ name: g.name, full: 0, usufruct: 0, bare: 0, indirect: 0, reason: 'représentant légal (aucun associé ne dépasse 25 %)' }));
}

export interface Piece { key: string; label: string; detail?: string }

/** Pièces à réunir pour le dépôt au guichet unique (guide Infogreffe, sociétés civiles). */
export function requiredPieces(d: SciDossier): Piece[] {
  const out: Piece[] = [];
  out.push(d.partners.some((p) => p.inKind)
    ? { key: 'statuts', label: 'Statuts signés par tous les associés', detail: 'Apport d’un immeuble : statuts établis ou déposés par acte notarié (copie authentique).' }
    : { key: 'statuts', label: 'Statuts paraphés, datés et signés par tous les associés' });
  out.push({ key: 'siege', label: 'Justificatif d’occupation du siège', detail: d.seatType === 'domiciliation' ? 'Contrat de domiciliation.' : d.seatType === 'local' ? 'Titre de propriété ou bail du local.' : 'Facture d’énergie, d’eau ou de téléphone de moins de 3 mois au nom du gérant.' });
  out.push({ key: 'annonce', label: 'Attestation de parution de l’annonce légale' });
  for (const g of managerPeople(d)) {
    out.push({ key: `id-g-${g.name}`, label: `Pièce d’identité de ${g.name} (gérant)`, detail: 'Carte d’identité ou passeport en cours de validité ; titre de séjour recto verso le cas échéant.' });
    out.push({ key: `dnc-${g.name}`, label: `Déclaration de non-condamnation et de filiation de ${g.name}`, detail: 'Signée et datée ; remplie en ligne lors du dépôt.' });
  }
  const managers = new Set(managerPeople(d).map((g) => g.name));
  d.partners.forEach((p) => {
    const n = fullName(p);
    if (isCompany(p)) out.push({ key: `kbis-${n}`, label: `Extrait Kbis de moins de 3 mois de ${n} (associée)` });
    else if (!managers.has(n)) out.push({ key: `id-a-${n}`, label: `Pièce d’identité de ${n} (associé)` });
  });
  if (d.partners.some((p) => p.cash > 0) || lotsOf(d).length) out.push({ key: 'fonds', label: 'Attestation de dépôt des apports en numéraire', detail: 'Non exigée par le greffe pour une SCI, mais citée par les statuts types et demandée par la banque.' });
  return out;
}

const fr = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, ' ');

/** Texte de l'avis de constitution à publier dans un journal d'annonces légales (décret n° 78-704, art. 22). */
export function legalNotice(d: SciDossier): string {
  const city = d.seat.split(',').pop()?.replace(/\d{5}/, '').trim() || '[ville du greffe]';
  const managers = d.managers.map((m) => {
    const k = d.partners.findIndex((p) => fullName(p) === m);
    const addr = k >= 0 ? (isCompany(d.partners[k]!) ? d.partners[k]!.company?.seat : d.partners[k]!.address) : d.thirdManager?.address;
    return `${m}${addr?.trim() ? `, demeurant ${addr.trim()}` : ''}`;
  });
  const approval = { tous: 'agrément des associés pour toute cession', sauf_associes: 'libres entre associés, agrément des associés pour les tiers', sauf_famille: 'libres entre associés, conjoints, ascendants et descendants, agrément des associés pour les autres' }[d.approval];
  const inKind = d.partners.filter((p) => p.inKind).reduce((s, p) => s + (p.inKind?.value || 0), 0);
  const cash = capitalOf(d) - inKind;
  return [
    `Avis de constitution. Par acte sous seing privé en date à ${d.signPlace.trim() || '[lieu]'} du ${d.signDate || '[date]'}, il a été constitué une société présentant les caractéristiques suivantes :`,
    'Forme : société civile immobilière.',
    `Dénomination : ${d.name.trim() || '[dénomination]'}.`,
    `Siège social : ${d.seat.trim() || '[adresse]'}.`,
    'Objet : l’acquisition, la gestion, l’administration et la location de tous biens et droits immobiliers.',
    `Durée : ${d.duration} ans à compter de son immatriculation au RCS.`,
    `Capital : ${fr(capitalOf(d))} euros${inKind ? ` (apports en numéraire : ${fr(cash)} euros ; apports en nature : ${fr(inKind)} euros)` : ', apports en numéraire'}.`,
    `Gérance : ${managers.join(' ; ') || '[gérant]'}.`,
    `Cessions de parts : ${d.mode === 'modele' ? approval : '[clause d’agrément de vos statuts]'}.`,
    `Immatriculation au RCS de ${city}.`,
  ].join('\n');
}

/** Fiche récapitulative du dossier (toutes les informations à reporter sur le guichet unique). */
export function dossierSheet(d: SciDossier): { title: string; subtitle: string; sections: DocSection[]; fileName: string } {
  const rows = (r: [string, string | undefined | null][]): DocSection['blocks'][number] => ({ t: 'kv', rows: r.map(([k, v]) => [k, v?.toString().trim() || '—'] as [string, string]) });
  const person = (x: { civility: Civility; firstName: string; lastName: string; birthName?: string; birthDate: string; birthPlace: string; nationality: string; address: string; fatherName?: string; motherName?: string }) => rows([
    ['Nom, prénoms', personName(x)], ['Nom de naissance', x.birthName || x.lastName], ['Né(e) le, à', `${x.birthDate} à ${x.birthPlace}`],
    ['Nationalité', x.nationality], ['Domicile', x.address], ['Père', x.fatherName], ['Mère', x.motherName],
  ]);
  const total = totalParts(d);
  const sections: DocSection[] = [
    { title: 'Société', blocks: [rows([
      ['Dénomination', d.name], ['Forme', 'Société civile immobilière'], ['Capital', `${fr(capitalOf(d))} € (${fr(total)} parts de ${fr(d.nominal)} €)`],
      ['Siège', d.seat], ['Siège installé', d.seatType ? SEAT_LABELS[d.seatType] + (d.domiciliataire ? ` (${d.domiciliataire})` : '') : undefined],
      ['Objet', 'Acquisition, gestion et location de biens immobiliers'], ['Activité principale', d.taxRegime === 'ir' ? 'Location nue de biens immobiliers (code APE 68.20B)' : 'Location de biens immobiliers (code APE 68.20A ou 68.20B selon l’activité)'],
      ['Durée', `${d.duration} ans`], ['Clôture de l’exercice', d.yearEnd], ['Premier exercice clos le', d.firstYearEnd],
      ['Début d’activité', d.startDate], ['Imposition des bénéfices', d.taxRegime === 'is' ? 'Option pour l’impôt sur les sociétés' : 'Impôt sur le revenu (art. 8 du CGI)'],
      ['TVA', d.vatOption ? 'Option pour la TVA (locaux professionnels)' : 'Non assujettie (location nue d’habitation)'],
      ['Contact', [d.email, d.phone].filter(Boolean).join(' · ')], ['Statuts', d.mode === 'modele' ? 'Statuts types Immo-Zen' : `Statuts fournis : ${d.ownStatutes?.title ?? '—'}`],
      ['Signés à, le', `${d.signPlace} ${d.signDate}`],
    ])] },
    { title: 'Associés', blocks: d.partners.flatMap((p, k) => {
      const r = rightsOf(d, k);
      const parts = [r.full && `${fr(r.full)} parts en pleine propriété`, r.usufruct && `${fr(r.usufruct)} en usufruit`, r.bare && `${fr(r.bare)} en nue-propriété`].filter(Boolean).join(', ');
      if (isCompany(p)) {
        const c = p.company!;
        return [rows([['Associé', fullName(p)], ['Forme, capital', `${c.form} au capital de ${fr(c.capital || 0)} €`], ['Siège', c.seat], ['RCS', `${c.rcsCity} ${c.siren}`], ['Représentant', `${c.representative} (${c.representativeRole})`], ['Apport', `${fr(contribution(p))} €`], ['Parts', parts]])];
      }
      return [person(p), rows([['Situation familiale', p.marital + (p.spouseName ? ` (${p.spouseName})` : '')], ['Apport', `${fr(contribution(p))} €${p.inKind ? ` dont bien : ${p.inKind.description}` : ''}`], ['Parts', parts]])];
    }) },
    { title: 'Gérance', blocks: [
      ...managerPeople(d).map((g) => (g.partner !== null ? person(d.partners[g.partner]!) : person(d.thirdManager!))),
      ...d.managers.filter((m) => d.partners.some((p) => isCompany(p) && fullName(p) === m)).map((m) => rows([['Gérant personne morale', m]])),
      rows([['Rémunération', d.managerPaid ? 'Possible (décision collective)' : 'Gratuite']]),
    ] },
    { title: 'Bénéficiaires effectifs', blocks: [
      { t: 'list', items: beneficialOwners(d).map((b) => `${b.name} : ${b.reason}`) },
      ...d.partners.filter(isCompany).flatMap((p) => (p.controllers ?? []).map((c) => rows([['Contrôle ' + fullName(p), c.name], ['Né(e) le, à', `${c.birthDate} à ${c.birthPlace}`], ['Nationalité', c.nationality], ['Domicile', c.address], ['Détention', `${fr(c.pct)} %`]]))),
    ] },
    { title: 'Pièces à joindre', blocks: [{ t: 'list', items: requiredPieces(d).map((x) => (x.detail ? `${x.label} – ${x.detail}` : x.label)) }] },
    { title: 'Texte de l’annonce légale', blocks: legalNotice(d).split('\n').map((text) => ({ t: 'p' as const, text })) },
  ];
  const slug = d.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sci';
  return { title: `Dossier d’immatriculation – ${d.name.trim() || 'SCI'}`, subtitle: 'Informations à reporter sur formalites.entreprises.gouv.fr', sections, fileName: `dossier-immatriculation-${slug}.pdf` };
}

/** Avancement : étapes de saisie complètes et formalités faites, sur le total. */
export function dossierProgress(d: SciDossier): { done: number; total: number; next: DossierStep | null } {
  const steps = dossierSteps(d);
  const errs = dossierErrors(d);
  const isDone = (s: DossierStep) => (s.phase === 'saisie' ? !errs[s.key]?.length && (s.key !== 'statuts' || !!d.done?.statuts) : !!d.done?.[s.key]);
  const done = steps.filter(isDone).length;
  return { done, total: steps.length, next: steps.find((s) => !isDone(s)) ?? null };
}
