import type { Receipt, Scenario } from '../data/types.ts';
import { effectiveRent, normalizeInputs } from './simulator.ts';

/**
 * Demande d'avis Trustpilot sur le tableau de bord. Règles de Trustpilot : la même demande pour tous, au même moment
 * du parcours, en termes neutres, sans contrepartie et sans tri selon la satisfaction. Ne pas ajouter de question
 * préalable (« Êtes-vous satisfait ? ») ni de condition liée à l'opinion ou à la formule de l'utilisateur.
 */
export const TRUSTPILOT_REVIEW_URL = 'https://fr.trustpilot.com/evaluate/immo-zen.fr';
/** Réponse gardée dans les préférences du compte (tous appareils) : « oui », « non » ou « plus-tard:AAAA-MM-JJ ». */
export const REVIEW_PREF = 'avis_trustpilot';
const LATER = 'plus-tard:';
const LATER_DAYS = 30;

export const reviewLater = (today: string) => `${LATER}${today}`;

/** Première quittance émise, ou première simulation chiffrée (prix et loyer renseignés). */
export function reviewMilestone(d: { receipts: Pick<Receipt, 'kind' | 'cancelled_at'>[]; scenarios: Pick<Scenario, 'inputs'>[] }): boolean {
  if (d.receipts.some((r) => r.kind === 'quittance' && !r.cancelled_at)) return true;
  return d.scenarios.some((s) => {
    const i = normalizeInputs(s.inputs);
    return i.price > 0 && effectiveRent(i) > 0;
  });
}

/** `isAdmin` : compte de l'éditeur, qui ne doit pas noter son propre service (null : droits pas encore chargés). */
export function shouldAskReview(a: { mode: string; isAdmin: boolean | null; answer: unknown; milestone: boolean; today: string }): boolean {
  if (a.mode !== 'supabase' || a.isAdmin !== false || !a.milestone) return false;
  if (a.answer === undefined || a.answer === null) return true;
  if (typeof a.answer !== 'string' || !a.answer.startsWith(LATER)) return false;
  const since = Date.parse(a.today) - Date.parse(a.answer.slice(LATER.length));
  return since >= LATER_DAYS * 86_400_000;
}
