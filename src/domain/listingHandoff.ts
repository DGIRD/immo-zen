// Immo-Zen – annonce transmise à l'application : lien saisi dans Prospection, ou page envoyée par le favori
// « Envoyer à Immo-Zen » depuis le navigateur de l'utilisateur (la page est lue chez lui : les portails qui
// refusent la lecture par le serveur, comme SeLoger ou Leboncoin, fonctionnent aussi).
// Le favori ouvre #/bien/nouveau?annonce=<lien>&page=<extrait de la page>. L'extrait est mis de côté dans
// sessionStorage dès le démarrage, puis retiré de l'adresse (historique, partage, connexion).

const KEY = 'immozen:annonce-recue';
/** Taille maximale de l'extrait conservé (caractères). */
export const HANDOFF_MAX = 60_000;

export interface ListingHandoff {
  url: string | null;
  /** Extrait HTML de la page (titre, données structurées, balises, texte visible), à analyser comme une page. */
  html: string;
}

/** Lien d'annonce acceptable : adresse web http(s), sans identifiants. */
export function cleanListingUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return u.toString().slice(0, 2000);
  } catch { return null; }
}

/**
 * Lit l'adresse (partie après #) : si elle porte un extrait de page envoyé par le favori, renvoie l'annonce et
 * l'adresse nettoyée (sans l'extrait). Sinon null.
 */
export function readHandoffFromHash(hash: string): { handoff: ListingHandoff; cleanHash: string } | null {
  const raw = hash.replace(/^#\/?/, '');
  const i = raw.indexOf('?');
  if (i < 0) return null;
  const path = raw.slice(0, i);
  if (path !== 'bien/nouveau') return null;
  const q = new URLSearchParams(raw.slice(i + 1));
  const page = q.get('page');
  if (!page) return null;
  const url = cleanListingUrl(q.get('annonce'));
  q.delete('page');
  q.delete('annonce');
  if (url) q.set('annonce', url);
  q.set('depuis', 'favori');
  return { handoff: { url, html: page.slice(0, HANDOFF_MAX) }, cleanHash: `#/${path}?${q.toString()}` };
}

/** Au démarrage : met de côté l'annonce envoyée par le favori et retire l'extrait de l'adresse. */
export function stashHandoffFromLocation(): void {
  try {
    const r = readHandoffFromHash(location.hash);
    if (!r) return;
    sessionStorage.setItem(KEY, JSON.stringify(r.handoff));
    history.replaceState(history.state, '', location.pathname + location.search + r.cleanHash);
  } catch { /* stockage indisponible : l'utilisateur pourra coller le texte */ }
}

/** Annonce envoyée par le favori, en attente d'analyse (lue sans être effacée : voir clearHandoff). */
export function peekHandoff(): ListingHandoff | null {
  try {
    const v = sessionStorage.getItem(KEY);
    if (!v) return null;
    const o = JSON.parse(v) as Partial<ListingHandoff>;
    return typeof o.html === 'string' && o.html ? { url: cleanListingUrl(o.url ?? null), html: o.html.slice(0, HANDOFF_MAX) } : null;
  } catch { return null; }
}

/** Annonce analysée : elle n'est plus proposée. */
export function clearHandoff(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* facultatif */ }
}

/**
 * Code du favori « Envoyer à Immo-Zen » : sur la page d'une annonce, il rassemble le titre, les données
 * structurées (JSON-LD), les balises de description et le texte visible, puis ouvre Immo-Zen avec cet extrait.
 * `appUrl` : adresse de l'application (ex. https://immo-zen.fr/app/).
 */
export function bookmarkletCode(appUrl: string): string {
  const base = appUrl.replace(/#.*$/, '');
  const js = `(()=>{const d=document,q=s=>[...d.querySelectorAll(s)],x=t=>String(t||'').replace(/</g,' ');`
    + `let h='<title>'+x(d.title)+'</title>';`
    + `h+=q('script[type="application/ld+json"]').map(e=>'<script type="application/ld+json">'+e.textContent.slice(0,15000).replace(/<\\//g,'<\\\\/')+'</'+'script>').join('').slice(0,25000);`
    + `h+=q('meta[property^="og:"],meta[name="description"]').map(e=>e.outerHTML).join('').slice(0,4000);`
    + `h+='<body>'+x(d.body&&d.body.innerText).slice(0,${HANDOFF_MAX - 30_000})+'</body>';`
    + `window.open(${JSON.stringify(base)}+'#/bien/nouveau?annonce='+encodeURIComponent(location.href)+'&page='+encodeURIComponent(h),'_blank')})()`;
  return `javascript:${encodeURIComponent(js)}`;
}
