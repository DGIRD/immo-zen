// En-tête unique du site vitrine (accueil, guides, mentions légales).
// Utilisé par scripts/guides.mjs, qui le réécrit aussi dans site/index.html et site/mentions-legales.html.
// Mêmes liens, même ordre et bouton « Espace client » toujours en haut à droite sur toutes les pages.

export const BRAND_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 17 16 6l12 11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 26h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="16" cy="19" r="2.4" fill="currentColor"/></svg>`;

/** Rubriques de l'accueil (ancres) et pages du site : sept entrées au plus. */
export const NAV_LINKS = [
  { label: 'Pour qui', page: 'profils.html' },
  { label: 'Fonctionnalités', page: 'fonctionnalites.html' },
  { label: 'Société', page: 'societe.html' },
  { label: 'Tarifs', anchor: 'tarifs' },
  { label: 'Outils', page: 'outils/' },
  { label: 'Guides', page: 'guides/' },
  { label: 'Actualités', page: 'actualites/' },
];

/**
 * @param {{ prefix?: string, home?: boolean, current?: 'guides' | 'outils' | 'actualites' | null }} o
 *   prefix : chemin vers la racine du site ('' ou '../') ; home : page d'accueil (ancres locales) ;
 *   current : rubrique de la page affichée ('guides', 'outils' ou 'actualites') (lien marqué aria-current="page").
 */
export function siteHeader({ prefix = '', home = false, current = null } = {}) {
  const links = NAV_LINKS.map((l) => {
    const href = l.page ? `${prefix}${l.page}` : home ? `#${l.anchor}` : `${prefix || './'}#${l.anchor}`;
    const isCurrent = l.page && current && (l.page === `${current}/` || l.page === current);
    return `<a href="${href}"${isCurrent ? ' aria-current="page"' : ''}>${l.label}</a>`;
  }).join('\n        ');
  return `<header class="top">
    <div class="wrap top-in">
      <a class="brand" href="${prefix || './'}" aria-label="Immo-Zen, accueil">
        ${BRAND_SVG}
        Immo-Zen
      </a>
      <nav id="nav" class="site-nav" aria-label="Navigation du site">
        ${links}
      </nav>
      <div class="top-actions">
        <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
        <a class="btn btn-espace" href="${prefix}app/">Espace client</a>
      </div>
    </div>
  </header>`;
}

/**
 * Pied de page commun : produit, ressources, société, informations légales.
 * @param {{ prefix?: string }} o prefix : chemin vers la racine du site ('' ou '../').
 */
export function siteFooter({ prefix = '' } = {}) {
  const r = prefix || './';
  return `<footer class="foot">
    <div class="wrap foot-cols">
      <div class="foot-brand">
        <a class="brand" href="${r}" aria-label="Immo-Zen, accueil">${BRAND_SVG} Immo-Zen</a>
        <p>Prospectez, investissez et gérez vos locations sereinement.</p>
        <p><a href="${prefix}contact.html">Nous contacter</a> · <a href="mailto:contact@immo-zen.fr">contact@immo-zen.fr</a></p>
      </div>
      <nav aria-label="Produit"><p class="foot-title">Produit</p><a href="${prefix}fonctionnalites.html">Fonctionnalités</a><a href="${r}#tarifs">Tarifs</a><a href="${prefix}logiciel-gestion-locative-gratuit.html">Gestion locative gratuite</a><a href="${prefix}societe.html">Investir en société</a><a href="${prefix}creer-sci-en-ligne.html">Créer une SCI en ligne</a><a href="${prefix}app/">Espace client</a></nav>
      <nav aria-label="Ressources"><p class="foot-title">Ressources</p><a href="${prefix}outils/">Outils gratuits</a><a href="${prefix}guides/">Guides</a><a href="${prefix}actualites/">Actualités</a><a href="${prefix}questions.html">Questions fréquentes</a></nav>
      <nav aria-label="Informations légales"><p class="foot-title">Informations</p><a href="${prefix}mentions-legales.html">Mentions légales</a><a href="${prefix}conditions-generales.html">Conditions générales</a><a href="${prefix}mentions-legales.html#confidentialite">Confidentialité</a><a href="https://www.linkedin.com/company/immo-zen-investissement/">LinkedIn</a></nav>
    </div>
    <div class="wrap foot-legal"><p>© 2026 Immo-Zen, SASU au capital de 500 € – RCS Créteil 132 762 634</p></div>
  </footer>`;
}
