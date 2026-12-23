/**
 * « Partager » vers Immo-Zen (Android) : le système envoie l'annonce (lien, texte) ou des captures d'écran à
 * l'adresse `partage` de l'application (share_target du manifeste). Le service worker reçoit cet envoi, le range
 * dans le cache `immozen-partage`, puis ouvre une nouvelle fiche (`#/bien/nouveau?depuis=partage`), qui le lit ici.
 * Rien ne quitte le téléphone avant la lecture : les captures ne sont envoyées qu'à la lecture assistée.
 */
export const SHARE_CACHE = 'immozen-partage';
export const SHARE_META = 'partage/infos';
export const SHARE_IMAGE = (i: number) => `partage/capture-${i}`;

export interface SharedListing { title: string; text: string; url: string; files: File[] }

/** Premier lien http(s) d'un texte partagé (les applis d'annonces partagent souvent « Regardez cette annonce https://… »). */
export function firstUrl(...texts: string[]): string | null {
  for (const t of texts) {
    const m = /https?:\/\/[^\s<>"']+/i.exec(t ?? '');
    if (m) return m[0].replace(/[).,;!?»]+$/, '');
  }
  return null;
}

/** Lit puis efface ce qui a été partagé (une seule lecture). */
export async function takeSharedListing(): Promise<SharedListing | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const meta = await cache.match(SHARE_META);
    if (!meta) return null;
    const info = await meta.json() as { title?: string; text?: string; url?: string; count?: number };
    const files: File[] = [];
    for (let i = 0; i < Math.min(info.count ?? 0, 20); i++) {
      const r = await cache.match(SHARE_IMAGE(i));
      if (!r) continue;
      const b = await r.blob();
      files.push(new File([b], `capture-${i + 1}`, { type: b.type || r.headers.get('content-type') || 'image/jpeg' }));
    }
    await caches.delete(SHARE_CACHE);
    return { title: info.title ?? '', text: info.text ?? '', url: info.url ?? '', files };
  } catch (e) {
    console.warn('partage', e);
    return null;
  }
}
