/**
 * Application Android (Google Play) : l'application web est publiée sur le Play Store dans une
 * « Trusted Web Activity » (android/twa-manifest.json), qui ouvre https://immo-zen.fr/app/?source=android.
 *
 * Règle Google Play sur les paiements : une application Play ne doit ni vendre un abonnement numérique
 * par un autre moyen que la facturation Google Play, ni renvoyer l'utilisateur vers un paiement externe
 * (hors programmes « billing choice » auxquels Immo-Zen n'est pas inscrit). Dans l'application Android,
 * les boutons d'achat (Stripe) et les liens vers les formules sont donc masqués : on s'abonne sur le site.
 */
export const ANDROID_PACKAGE = 'fr.immozen.app';
const KEY = 'immozen:android-app';

/** Mémorise l'ouverture depuis l'application Android (paramètre de l'URL de démarrage ou référent android-app://). */
export function detectAndroidApp(search: string = location.search, referrer: string = document.referrer): boolean {
  const fromStart = new URLSearchParams(search).get('source') === 'android';
  const fromReferrer = referrer.startsWith(`android-app://${ANDROID_PACKAGE}`);
  try {
    if (fromStart || fromReferrer) sessionStorage.setItem(KEY, '1');
    return fromStart || fromReferrer || sessionStorage.getItem(KEY) === '1';
  } catch {
    return fromStart || fromReferrer;
  }
}

let cached: boolean | null = null;

/** Vrai dans l'application Android du Play Store : pas d'achat dans l'application. */
export function isAndroidApp(): boolean {
  if (cached === null) cached = typeof window !== 'undefined' && typeof location !== 'undefined' ? detectAndroidApp() : false;
  return cached;
}
