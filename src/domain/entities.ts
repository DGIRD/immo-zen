/**
 * Structures de détention : foyer (nom propre), indivision, SCI à l'IR ou à l'IS, SARL de famille, holding.
 * Règles simples, sans conseil personnalisé : régimes fiscaux compatibles, déclarations à déposer,
 * quotes-parts des associés et points de cohérence entre un bien et la structure qui le détient.
 */
import type { Entity, EntityKind, EntityMember, OwnershipMode, Property, TaxRegime } from '../data/types.ts';
import { OWNERSHIP_LABELS, TAX_REGIME_LABELS } from './labels.ts';

export const ENTITY_KIND_LABELS: Record<EntityKind, string> = {
  foyer: 'Foyer (nom propre)',
  indivision: 'Indivision',
  sci_ir: 'SCI à l’IR',
  sci_is: 'SCI à l’IS',
  sarl_famille: 'SARL de famille (IR)',
  holding: 'Holding (IS)',
  autre: 'Autre',
};

export const ENTITY_KIND_HINTS: Record<EntityKind, string> = {
  foyer: 'Biens au nom du foyer fiscal : location nue (foncier) ou meublée (LMNP).',
  indivision: 'Bien acheté à plusieurs sans société : chacun déclare sa quote-part.',
  sci_ir: 'Société transparente : la SCI dépose une 2072, chaque associé déclare sa part en revenus fonciers. Location nue uniquement.',
  sci_is: 'La société paie l’impôt sur les sociétés (15 % puis 25 %) et amortit les biens ; dividendes taxés à la sortie.',
  sarl_famille: 'SARL entre membres d’une même famille, ayant opté pour l’IR : location meublée, résultat réparti entre associés.',
  holding: 'Société à l’IS qui détient des biens ou des parts de SCI à l’IS ; remontées de dividendes quasi exonérées.',
  autre: 'Autre forme de détention (démembrement, SAS…).',
};

/** La structure paie-t-elle elle-même l'impôt (IS) ou ses revenus sont-ils imposés chez les associés ? */
export const isCorporate = (kind: EntityKind) => kind === 'sci_is' || kind === 'holding';

/** Mode de détention affiché sur la fiche du bien. */
export function ownershipModeFor(kind: EntityKind): OwnershipMode {
  switch (kind) {
    case 'foyer': return 'nom_propre';
    case 'indivision': return 'indivision';
    case 'sci_ir': return 'sci_ir';
    case 'sci_is': return 'sci_is';
    default: return 'autre';
  }
}

/** Régimes fiscaux possibles pour un bien détenu par ce type de structure. */
export function allowedRegimes(kind: EntityKind): TaxRegime[] {
  switch (kind) {
    case 'foyer':
    case 'indivision': return ['micro_foncier', 'reel_foncier', 'micro_bic', 'reel_bic', 'autre'];
    case 'sci_ir': return ['micro_foncier', 'reel_foncier'];
    case 'sci_is':
    case 'holding': return ['is'];
    case 'sarl_famille': return ['reel_bic'];
    default: return ['micro_foncier', 'reel_foncier', 'micro_bic', 'reel_bic', 'is', 'autre'];
  }
}

/** Régime proposé par défaut quand on rattache un bien à la structure. */
export const defaultRegime = (kind: EntityKind): TaxRegime | null =>
  isCorporate(kind) ? 'is' : kind === 'sarl_famille' ? 'reel_bic' : kind === 'sci_ir' ? 'reel_foncier' : null;

export interface Declaration { form: string; label: string; teletransmission: 'disponible' | 'prevue' | 'hors_edi' }

/** Déclarations annuelles de la structure (exercice clos le 31 décembre : dépôt en mai). */
export function entityDeclarations(kind: EntityKind, regimes: TaxRegime[] = []): Declaration[] {
  const meubleReel = regimes.includes('reel_bic');
  switch (kind) {
    case 'foyer': {
      const foncier = regimes.some((r) => r === 'micro_foncier' || r === 'reel_foncier');
      return [
        ...(foncier ? [{ form: regimes.includes('reel_foncier') ? '2042 / 2044' : '2042 (4BE)', label: 'Revenus fonciers sur la déclaration de revenus', teletransmission: 'hors_edi' as const }] : []),
        ...(regimes.includes('micro_bic') ? [{ form: '2042-C-PRO', label: 'Location meublée au micro-BIC', teletransmission: 'hors_edi' as const }] : []),
        ...(meubleReel ? [{ form: '2031 + 2033', label: 'Liasse LMNP au réel, puis report en 2042-C-PRO', teletransmission: 'disponible' as const }] : []),
      ];
    }
    case 'indivision':
      return [
        ...(meubleReel ? [{ form: '2031 + 2033', label: 'Liasse LMNP au nom de l’indivision ; chaque indivisaire reporte sa quote-part', teletransmission: 'disponible' as const }] : []),
        { form: '2044', label: 'Location nue : chaque indivisaire déclare sa quote-part des loyers et charges', teletransmission: 'hors_edi' },
      ];
    case 'sci_ir':
      return [
        { form: '2072-S', label: 'Déclaration de résultats de la SCI (obligatoire), avec la part de chaque associé', teletransmission: 'prevue' },
        { form: '2044', label: 'Chaque associé reporte sa part du résultat foncier', teletransmission: 'hors_edi' },
      ];
    case 'sarl_famille':
      return [
        { form: '2031 + 2033', label: 'Liasse BIC de la SARL ; résultat réparti entre associés (2042-C-PRO)', teletransmission: 'prevue' },
      ];
    case 'sci_is':
    case 'holding':
      return [
        { form: '2065 + 2033', label: 'Liasse d’impôt sur les sociétés (régime simplifié), après tenue de la comptabilité', teletransmission: 'prevue' },
        { form: '2572 / 2571', label: 'Relevé de solde et acomptes d’IS, sur l’espace professionnel impots.gouv', teletransmission: 'hors_edi' },
        { form: 'AG', label: 'Approbation des comptes par les associés dans les 6 mois de la clôture', teletransmission: 'hors_edi' },
      ];
    default:
      return [];
  }
}

const NEEDS_TWO: EntityKind[] = ['indivision', 'sci_ir', 'sci_is'];

/** Points à corriger dans la liste des associés ou indivisaires. */
export function memberIssues(kind: EntityKind, members: EntityMember[]): string[] {
  const out: string[] = [];
  if (kind === 'foyer') return out;
  if (!members.length) return ['Ajoutez les associés ou indivisaires et leur quote-part.'];
  if (members.some((m) => !m.name.trim())) out.push('Un associé n’a pas de nom.');
  if (members.some((m) => !(m.share > 0))) out.push('Chaque quote-part doit être supérieure à 0 %.');
  const total = Math.round(members.reduce((s, m) => s + (Number(m.share) || 0), 0) * 100) / 100;
  if (Math.abs(total - 100) > 0.01) out.push(`Les quotes-parts totalisent ${total.toLocaleString('fr-FR')} % au lieu de 100 %.`);
  if (NEEDS_TWO.includes(kind) && members.length < 2) out.push(kind === 'indivision' ? 'Une indivision compte au moins deux indivisaires.' : 'Une SCI compte au moins deux associés.');
  const names = members.map((m) => m.name.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) out.push('Un même associé figure deux fois.');
  return out;
}

export const currentAccountsTotal = (members: EntityMember[]) => members.reduce((s, m) => s + (Number(m.current_account) || 0), 0);

/** Quote-part d'un montant revenant à chaque associé (arrondi au centime, le reste sur le dernier). */
export function splitByShare(amount: number, members: EntityMember[]): { name: string; amount: number }[] {
  const total = members.reduce((s, m) => s + (Number(m.share) || 0), 0);
  if (!members.length || total <= 0) return [];
  let left = Math.round(amount * 100);
  return members.map((m, i) => {
    const cents = i === members.length - 1 ? left : Math.round((amount * 100 * (Number(m.share) || 0)) / total);
    left -= cents;
    return { name: m.name, amount: cents / 100 };
  });
}

const rented = (p: Property) => p.status === 'acquis' && (p.usage ?? 'locatif') === 'locatif';

/** Structure d'un bien : la structure rattachée, sinon le foyer. */
export const entityOf = (p: Pick<Property, 'entity_id'>, entities: Entity[]) => (p.entity_id ? entities.find((e) => e.id === p.entity_id) ?? null : null);

/** Incohérences entre un bien et sa structure (régime fiscal, mode de détention). */
export function propertyEntityIssues(p: Property, e: Entity | null): string[] {
  if (!rented(p)) return [];
  const kind: EntityKind = e?.kind ?? 'foyer';
  const out: string[] = [];
  if (p.tax_regime && !allowedRegimes(kind).includes(p.tax_regime)) {
    const where = e ? `détenu par ${e.name} (${ENTITY_KIND_LABELS[kind]})` : 'détenu en nom propre';
    out.push(kind === 'sci_ir' && (p.tax_regime === 'micro_bic' || p.tax_regime === 'reel_bic')
      ? `${p.title} : location meublée dans une SCI à l’IR. Au-delà de 10 % de recettes commerciales, la SCI devient imposable à l’IS : vérifiez avec votre expert-comptable.`
      : `${p.title} : régime « ${TAX_REGIME_LABELS[p.tax_regime]} » incompatible avec un bien ${where}.`);
  }
  if (e && p.ownership_mode && p.ownership_mode !== ownershipModeFor(kind) && ownershipModeFor(kind) !== 'autre') {
    out.push(`${p.title} : mode de détention « ${OWNERSHIP_LABELS[p.ownership_mode]} » différent de la structure (${ENTITY_KIND_LABELS[kind]}).`);
  }
  return out;
}

export const LMNP_HOUSEHOLD_CAP = 10_000;

export interface HouseholdLmnp {
  /** Meublés au réel détenus par le foyer (nom propre ou indivision). */
  count: number;
  /** Coût d'acquisition cumulé, quand il est renseigné. */
  value: number;
  /** Le plafond de 10 000 € par foyer risque de limiter l'amortissement. */
  capBinding: boolean;
  message: string | null;
}

/**
 * LMNP au réel du foyer face au plafond 2027 (2,5 % de la valeur et 10 000 € par foyer, sous réserve du texte définitif).
 * Les biens détenus par une société à l'IS, une SCI ou une SARL de famille n'entrent pas dans ce calcul.
 */
export function householdLmnp(properties: Property[], entities: Entity[]): HouseholdLmnp {
  const list = properties.filter((p) => rented(p) && p.tax_regime === 'reel_bic' && ['foyer', 'indivision'].includes(entityOf(p, entities)?.kind ?? 'foyer'));
  const value = list.reduce((s, p) => s + (p.acquisition_cost ?? 0), 0);
  // bâti ≈ 80 % du coût (terrain non amortissable), amorti à 2,5 % au plus
  const capBinding = value * 0.8 * 0.025 > LMNP_HOUSEHOLD_CAP;
  let message: string | null = null;
  if (capBinding) {
    message = `Vos ${list.length} meublés au réel représentent environ ${Math.round(value / 1000).toLocaleString('fr-FR')} k€ : à partir de 2027, l’amortissement annuel du foyer serait plafonné à ${LMNP_HOUSEHOLD_CAP.toLocaleString('fr-FR')} €. Les biens actuels gardent leur stock d’amortissements ; pour les prochains achats, comparez avec une société à l’IS.`;
  } else if (list.length >= 2) {
    message = `Le plafond de ${LMNP_HOUSEHOLD_CAP.toLocaleString('fr-FR')} € par an et par foyer (à partir de 2027) se partage entre vos ${list.length} meublés au réel. Le LMNP reste adapté tant que vous restez sous ce plafond.`;
  }
  return { count: list.length, value, capBinding, message };
}
