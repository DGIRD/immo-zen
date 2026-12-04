/**
 * Complément de loyer (encadrement du niveau des loyers, article 140 de la loi ELAN) : somme ajoutée au loyer de base
 * pour un logement aux caractéristiques de localisation ou de confort exceptionnelles par rapport aux logements
 * comparables du même secteur. Règles (service-public.fr, F34413, vérifié le 24/11/2026) :
 * - le loyer de base doit être égal au loyer de référence majoré (il ne peut pas le dépasser) ;
 * - les caractéristiques ne doivent pas être déjà prises en compte par le loyer de référence (nombre de pièces, époque
 *   de construction) ni donner lieu à récupération de charges ;
 * - interdit (baux signés depuis le 18 août 2022) si le logement présente un seul des défauts de COMPLEMENT_BLOCKERS ;
 * - le bail indique le montant du complément et les caractéristiques qui le justifient.
 * Fonctions pures : tests/rentComplement.test.ts.
 */
type Dpe = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';

/** Défauts qui interdisent tout complément de loyer (un seul suffit). */
export const COMPLEMENT_BLOCKERS = [
  'Sanitaires (toilettes, salle d’eau) sur le palier',
  'Signes d’humidité sur certains murs',
  'Diagnostic de performance énergétique classé F ou G',
  'Fenêtres laissant anormalement passer l’air (hors grilles de ventilation)',
  'Vis-à-vis à moins de 10 mètres',
  'Infiltrations ou inondations provenant de l’extérieur',
  'Problèmes d’évacuation d’eau au cours des trois derniers mois',
  'Installation électrique dégradée',
  'Mauvaise exposition de la pièce principale',
] as const;

/** Exemples de caractéristiques retenues par la jurisprudence, à adapter au logement. */
export const COMPLEMENT_EXAMPLES = 'vue exceptionnelle (monument, Seine, panorama), grande terrasse ou jardin privatif, hauteur sous plafond ou volumes hors normes, prestations de très haut standing';

export interface ComplementInput {
  complement: number | null | undefined;
  reason: string | null | undefined;
  /** Loyer hors charges total (loyer de base + complément). */
  rentHc: number | null | undefined;
  /** Plafond légal hors charges (loyer de référence majoré × surface) ; null : inconnu ou commune non encadrée. */
  capHc: number | null | undefined;
  dpe?: Dpe | string | null;
}
export interface ComplementCheck { errors: string[]; warnings: string[]; base: number | null }

const eur = (x: number) => `${Math.round(x).toLocaleString('fr-FR')} €`;

export function complementIssues(i: ComplementInput): ComplementCheck {
  const c = i.complement && i.complement > 0 ? i.complement : 0;
  const base = i.rentHc != null && i.rentHc > 0 ? Math.round((i.rentHc - c) * 100) / 100 : null;
  const out: ComplementCheck = { errors: [], warnings: [], base };
  if (!c) return out;
  if (i.dpe === 'F' || i.dpe === 'G') out.errors.push('Complément de loyer interdit : logement classé F ou G au diagnostic de performance énergétique.');
  if (!i.reason?.trim()) out.errors.push('Indiquez les caractéristiques qui justifient le complément : le bail doit les mentionner.');
  if (i.capHc == null) {
    out.warnings.push('Plafond légal non déterminé : le complément de loyer n’existe que dans les communes où les loyers sont encadrés, au-delà du loyer de référence majoré.');
    return out;
  }
  if (base != null && base > i.capHc + 0.5) out.errors.push(`Loyer de base (${eur(base)}) au-dessus du plafond légal (${eur(i.capHc)}) : même avec un complément, le loyer de base ne peut pas dépasser le loyer de référence majoré.`);
  else if (base != null && base < i.capHc - 0.5) out.warnings.push(`Le complément de loyer n’est possible que si le loyer de base est fixé au plafond (${eur(i.capHc)}) : loyer de base actuel ${eur(base)}.`);
  return out;
}

/** Loyer hors charges total avec un loyer de base au plafond. */
export const rentWithComplement = (capHc: number, complement: number) => Math.round((capHc + Math.max(0, complement)) * 100) / 100;
