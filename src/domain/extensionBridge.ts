// Immo-Zen – dialogue avec l'extension de navigateur « Immo-Zen : ajout d'annonces » (dossier extension/).
// Installée, l'extension ouvre le lien de l'annonce dans le navigateur de l'utilisateur et renvoie un extrait de
// la page (même format que le favori « Envoyer à Immo-Zen »). Les portails qui refusent la lecture par le
// serveur (SeLoger, Leboncoin…) sont ainsi lus comme lors d'une visite normale.

/** Adresse de l'extension sur le Chrome Web Store (à renseigner une fois publiée ; vide : lien non affiché). */
export const EXTENSION_STORE_URL = 'https://chromewebstore.google.com/detail/immo-zen-ajout-dannonces/lenjjcdfcclkidiknhpjaaomhhjmapof';

const REASONS = ['unsupported', 'captcha', 'empty', 'invalid', 'error', 'timeout'] as const;
type Reason = typeof REASONS[number];
export type ExtensionReply = { ok: true; html: string; url: string } | { ok: false; reason: Reason };

/** Version de l'extension installée (marque posée sur la page par l'extension), sinon null. */
export function extensionVersion(): string | null {
  if (typeof document === 'undefined') return null;
  return document.documentElement.dataset.immozenExtension ?? null;
}

/** Demande à l'extension de lire une annonce. Délai : le temps d'une vérification anti-robot faite par l'utilisateur. */
export function readViaExtension(url: string, timeoutMs = 150_000): Promise<ExtensionReply> {
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const finish = (r: ExtensionReply) => { clearTimeout(timer); removeEventListener('message', on); resolve(r); };
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const d = e.data as { type?: string; id?: string; ok?: boolean; html?: unknown; url?: unknown; reason?: string };
      if (!d || d.type !== 'immozen:ext:result' || d.id !== id) return;
      if (d.ok === true && typeof d.html === 'string') finish({ ok: true, html: d.html.slice(0, 60_000), url: typeof d.url === 'string' ? d.url : url });
      else finish({ ok: false, reason: (REASONS as readonly string[]).includes(d.reason ?? '') ? d.reason as Reason : 'error' });
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeoutMs);
    addEventListener('message', on);
    postMessage({ type: 'immozen:ext:read', id, url }, location.origin);
  });
}

/** Téléphone ou tablette (écran tactile sans survol) : pas d'extension de navigateur possible. */
export function isTouchDevice(): boolean {
  try { return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches; } catch { return false; }
}
