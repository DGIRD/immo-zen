// Immo-Zen – quota quotidien de l'assistant IA selon la formule (assistant, lecture d'annonces, lecture de justificatifs).
// Partagé entre les fonctions serveur (Deno), l'application (affichage des formules) et les tests.

/** Questions (et lectures automatiques d'annonces ou de justificatifs) par jour, selon la formule. */
export const ASSISTANT_DAILY: Record<'decouverte' | 'essentiel' | 'patrimoine' | 'pro', number> = {
  decouverte: 10, essentiel: 30, patrimoine: 60, pro: 100,
};
/** Phase de lancement (formules pas encore appliquées) : même plafond pour tous (l'ancien plafond unique). */
export const ASSISTANT_LAUNCH_DAILY = 40;

/**
 * Plafond quotidien du compte. `plan` : réponse de iz_my_plan() (null si indisponible).
 * `override` : secret ASSISTANT_DAILY_LIMIT, plafond unique qui remplace la grille (tests, incident de coût).
 */
export function assistantDailyLimit(plan: { tier?: unknown; enforce?: unknown } | null, override?: string | null): number {
  const forced = Number(override);
  if (override && Number.isFinite(forced) && forced >= 0) return Math.floor(forced);
  if (!plan || plan.enforce !== true) return ASSISTANT_LAUNCH_DAILY;
  return ASSISTANT_DAILY[plan.tier as keyof typeof ASSISTANT_DAILY] ?? ASSISTANT_DAILY.decouverte;
}
