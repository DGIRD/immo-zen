// Site vitrine : même en-tête sur toutes les pages (accueil, guides, mentions légales).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { siteHeader } from '../scripts/site-header.mjs';

const site = join(import.meta.dirname, '..', 'site');
const header = (html: string) => html.match(/<header class="top">[\s\S]*?<\/header>/)?.[0];

/** Pages de détail reliées depuis l'accueil. */
const DETAIL = ['fonctionnalites.html', 'profils.html', 'societe.html', 'questions.html', 'contact.html', 'creer-sci-en-ligne.html', 'logiciel-gestion-locative-gratuit.html'];

test('accueil court : détails sur leurs pages, au plan du site, liens et ancres valides', () => {
  const html = (f: string) => readFileSync(join(site, f), 'utf8');
  const sitemap = html('sitemap.xml');
  assert.ok((html('index.html').match(/<section/g) ?? []).length <= 8, 'huit rubriques au plus sur l’accueil');
  for (const f of DETAIL) {
    assert.ok(sitemap.includes(`https://immo-zen.fr/${f}<`), f);
    assert.equal((html(f).match(/<h1/g) ?? []).length, 1, `${f} : un seul titre principal`);
    assert.ok(html(f).includes(`<link rel="canonical" href="https://immo-zen.fr/${f}">`), f);
  }
  for (const f of ['index.html', ...DETAIL]) {
    for (const [, target, id] of html(f).matchAll(/href="((?:\.\/|[a-z-]+\.html)?)#([a-z-]+)"/g)) {
      const page = !target ? f : target === './' ? 'index.html' : target;
      assert.ok(html(page).includes(`id="${id}"`), `${f} : ancre absente ${page}#${id}`);
    }
    for (const [, page] of html(f).matchAll(/href="([a-z-]+\.html|(?:guides|outils)\/[a-z0-9-]+\.html)/g)) assert.ok(existsSync(join(site, page ?? '')), `${f} : lien cassé ${page}`);
  }
});

test('en-tête identique sur toutes les pages du site vitrine', () => {
  assert.equal(header(readFileSync(join(site, 'index.html'), 'utf8')), siteHeader({ home: true }));
  assert.equal(header(readFileSync(join(site, 'mentions-legales.html'), 'utf8')), siteHeader({}));
  for (const f of DETAIL) assert.equal(header(readFileSync(join(site, f), 'utf8')), siteHeader({ current: f as 'guides' }), f);
  const guides = readdirSync(join(site, 'guides')).filter((f) => f.endsWith('.html'));
  assert.ok(guides.length >= 10);
  for (const f of guides) assert.equal(header(readFileSync(join(site, 'guides', f), 'utf8')), siteHeader({ prefix: '../', current: 'guides' }), f);
  const outils = readdirSync(join(site, 'outils')).filter((f) => f.endsWith('.html'));
  assert.equal(outils.length, 8);
  for (const f of outils) assert.equal(header(readFileSync(join(site, 'outils', f), 'utf8')), siteHeader({ prefix: '../', current: 'outils' }), f);
  const actus = readdirSync(join(site, 'actualites')).filter((f) => f.endsWith('.html'));
  assert.ok(actus.length >= 5);
  for (const f of actus) assert.equal(header(readFileSync(join(site, 'actualites', f), 'utf8')), siteHeader({ prefix: '../', current: 'actualites' }), f);
});

test('actualités : articles datés au plan du site, liens vers guides et outils valides', () => {
  const sitemap = readFileSync(join(site, 'sitemap.xml'), 'utf8');
  const actus = readdirSync(join(site, 'actualites')).filter((f) => f.endsWith('.html'));
  for (const f of actus) assert.match(sitemap, new RegExp(`immo-zen.fr/actualites/${f === 'index.html' ? '' : f.replace('.', '\\.')}<`), f);
  for (const f of actus.filter((x) => x !== 'index.html')) {
    const html = readFileSync(join(site, 'actualites', f), 'utf8');
    assert.match(html, /"@type":"NewsArticle"/, f);
    assert.match(html, /<p class="meta">Publié le /, f);
    for (const [, dir, file] of html.matchAll(/href="\.\.\/(guides|outils)\/([a-z0-9-]+\.html)/g)) assert.ok(readdirSync(join(site, dir ?? '')).includes(file ?? ''), `${f} : lien cassé ${dir}/${file}`);
  }
  assert.match(siteHeader({ prefix: '../', current: 'actualites' }), /<a href="\.\.\/actualites\/" aria-current="page">Actualités<\/a>/);
});

test('outils gratuits : pages au plan du site, indices IRL repris de l’application', () => {
  const sitemap = readFileSync(join(site, 'sitemap.xml'), 'utf8');
  for (const p of ['outils/', 'outils/simulateur-cash-flow.html', 'outils/calcul-rentabilite-locative.html', 'outils/plafond-loyer-paris.html', 'outils/revision-loyer-irl.html', 'outils/plafonnement-amortissement-lmnp-2027.html', 'outils/calcul-plus-value-immobiliere.html']) assert.match(sitemap, new RegExp(`immo-zen.fr/${p.replace('.', '\\.')}<`));
  const irl = readFileSync(join(site, 'outils', 'irl.js'), 'utf8');
  assert.match(irl, /"2026-T3":148\.06/);
  const paris = readFileSync(join(site, 'outils', 'plafonds-paris-2026.js'), 'utf8');
  assert.match(paris, /\[72,"Chapelle",13\]/);
});

test('« Espace client » dans l’en-tête, après le bouton Menu, sur chaque page', () => {
  for (const h of [siteHeader({ home: true }), siteHeader({}), siteHeader({ prefix: '../', current: 'guides' })]) {
    assert.match(h, /<div class="top-actions">\s*<button class="menu-btn"[^>]*>Menu<\/button>\s*<a class="btn btn-espace" href="[^"]*app\/">Espace client<\/a>/);
  }
  assert.match(siteHeader({ prefix: '../', current: 'guides' }), /<a href="\.\.\/guides\/" aria-current="page">Guides<\/a>/);
  assert.doesNotMatch(siteHeader({ home: true }), /aria-current/);
});

test('inscriptions : formulaires avec case d’accord non cochée, sources reconnues par le serveur', () => {
  const sql = readFileSync(join(import.meta.dirname, '..', 'supabase', 'migrations', '20261112000200_inscriptions_site.sql'), 'utf8');
  const allowed = new Set([...(sql.match(/p_source not in \(([^)]*)\)/)?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]));
  const pages = [join(site, 'index.html'), ...DETAIL.map((f) => join(site, f)), ...['guides', 'outils', 'actualites'].flatMap((d) => readdirSync(join(site, d)).filter((f) => f.endsWith('.html')).map((f) => join(site, d, f)))];
  const seen = new Set<string>();
  for (const p of pages) {
    const html = readFileSync(p, 'utf8');
    for (const [form, src] of html.matchAll(/<form class="optin[^"]*" data-source="([a-z-]+)"[\s\S]*?<\/form>/g)) {
      const source = src ?? '';
      seen.add(source);
      assert.ok(allowed.has(source), `${p} : source ${source} inconnue du serveur`);
      const consent = form.match(/<input type="checkbox" name="marketing"[^>]*>/)?.[0] ?? '';
      assert.ok(consent && !/checked/.test(consent), `${p} : case d’accord absente ou cochée`);
      assert.match(form, /mentions-legales\.html#confidentialite/);
    }
    if (html.includes('class="optin')) assert.match(html, /<body data-supabase-url="%IMMOZEN_SUPABASE_URL%" data-supabase-key="%IMMOZEN_SUPABASE_ANON_KEY%">/, p);
  }
  for (const s of ['calcul-cash-flow', 'calcul-plafond', 'calcul-irl', 'calcul-economies', 'guide', 'checklist', 'lettre']) assert.ok(seen.has(s), `formulaire ${s} absent`);
});

test('inscriptions : documents à télécharger, page de confirmation et confidentialité', () => {
  for (const f of ['guide-10-verifications-avant-achat.pdf', 'checklist-mise-en-location.pdf']) {
    assert.equal(readFileSync(join(site, 'ressources', f)).subarray(0, 5).toString(), '%PDF-', f);
  }
  const page = readFileSync(join(site, 'inscription.html'), 'utf8');
  assert.equal(header(page), siteHeader({}));
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(readFileSync(join(site, 'sitemap.xml'), 'utf8'), /inscription\.html/);
  assert.match(readFileSync(join(site, 'mentions-legales.html'), 'utf8'), /Calculs, guide, checklist, lettre et alertes/);
});

test('calcul de rentabilité : l’exemple du guide (5,32 % brut, 3,72 % net, 2,11 % net-net)', async () => {
  const { createRequire } = await import('node:module');
  const { calcul } = createRequire(import.meta.url)(join(site, 'outils', 'rentabilite.js'));
  const base = { prix: 150000, notaire: 0.075, agence: 0, travaux: 8000, mobilier: 0, loyer: 750, vacance: 1, charges: 1950, gestion: 0, tmi: 0.3, regime: 'micro-foncier', objectif: 0.04 };
  const r = calcul(base);
  assert.equal(Math.round(r.cout), 169250);
  assert.equal((r.brutPrix * 100).toFixed(2), '6.00');
  assert.equal((r.brut * 100).toFixed(2), '5.32');
  assert.equal((r.net * 100).toFixed(2), '3.72');
  assert.equal(Math.round(r.impot), 2726);
  assert.equal((r.netNet * 100).toFixed(2), '2.11');
  assert.ok(Math.abs(r.prixMax - 139070) < 10, String(r.prixMax));
  // réel : charges déduites ; micro-BIC : 50 % d'abattement et 18,6 % de prélèvements sociaux
  assert.equal(Math.round(calcul({ ...base, regime: 'reel' }).impot), Math.round(6300 * 0.472));
  assert.equal(Math.round(calcul({ ...base, regime: 'micro-bic' }).impot), Math.round(8250 * 0.5 * 0.486));
  // gestion par une agence : frais sur les loyers encaissés
  assert.equal(Math.round(calcul({ ...base, gestion: 0.08 }).resultat), 6300 - 660);
  assert.equal(calcul({ ...base, prix: 0, travaux: 0 }).brut, 0, 'pas de division par zéro');
});

test('mentions légales et CGU : noindex et hors plan du site (la marque doit renvoyer vers l’accueil)', () => {
  const sitemap = readFileSync(join(site, 'sitemap.xml'), 'utf8');
  for (const p of ['mentions-legales.html', 'conditions-generales.html']) {
    assert.match(readFileSync(join(site, p), 'utf8'), /<meta name="robots" content="noindex, follow">/, p);
    assert.doesNotMatch(sitemap, new RegExp(p.replace('.', '\\.')), p);
  }
  assert.match(readFileSync(join(site, 'index.html'), 'utf8'), /<h1>[^<]*Immo-Zen/);
});

test('SEO : titres courts, fil d’Ariane structuré, tableaux des outils et encadré « Ce qui change »', () => {
  for (const dir of ['guides', 'outils', 'actualites']) {
    for (const f of readdirSync(join(site, dir)).filter((x) => x.endsWith('.html'))) {
      const html = readFileSync(join(site, dir, f), 'utf8');
      const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
      assert.ok(title.replace(/&[a-z#0-9]+;/g, 'x').length <= 65, `${dir}/${f} : titre de ${title.length} caractères`);
      if (f !== 'index.html') assert.match(html, /"@type":"BreadcrumbList"/, `${dir}/${f}`);
    }
  }
  assert.match(readFileSync(join(site, 'outils', 'revision-loyer-irl.html'), 'utf8'), /<td>3e trimestre 2026<\/td><td class="num">148,06<\/td>/);
  assert.match(readFileSync(join(site, 'outils', 'plafond-loyer-paris.html'), 'utf8'), /<td>Paris 20e<\/td>/);
  assert.doesNotMatch(readFileSync(join(site, 'outils', 'plafond-loyer-paris.html'), 'utf8'), /\{\{[A-Z_]+\}\}/);
  assert.match(readFileSync(join(site, 'guides', 'location-nue-ou-meublee-lmnp.html'), 'utf8'), /id="news-title">Ce qui change<\/h2>[\s\S]*?actualites\/budget-2027/);
});

test('outils 2027 : plafonnement LMNP et plus-value (exemples des pages)', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const g = globalThis as unknown as Record<string, any>;
  const load = (f: string, name: string) => { const m = req(join(site, 'outils', f)); return m?.calcul ? m : g[name]; };
  g.ImmoZenLmnp2027 = load('lmnp-2027.js', 'ImmoZenLmnp2027');
  g.ImmoZenPlusValue = load('plus-value.js', 'ImmoZenPlusValue');
  const lm = g.ImmoZenLmnp2027.calcul({ biens: [{ base: 200000, duree: 30, tourisme: false }], resultat: 9000, tmi: 0.3 });
  assert.equal(Math.round(lm.impot), 810);
  // Texte adopté le 16/12/2026 : plus d'exception pour les locations commencées avant le 1/10/2026, plafond 10 000 €.
  const ancien = g.ImmoZenLmnp2027.calcul({ biens: [{ base: 200000, duree: 30, avant: true, tourisme: false }], resultat: 9000, tmi: 0.3 });
  assert.equal(Math.round(ancien.impot), 810);
  const trois = g.ImmoZenLmnp2027.calcul({ biens: [{ base: 200000, duree: 30 }, { base: 150000, duree: 25 }, { base: 180000, duree: 25 }], resultat: 30000, tmi: 0.3 });
  assert.equal(trois.apres, 10000);
  const tourisme = g.ImmoZenLmnp2027.calcul({ biens: [{ base: 300000, duree: 25, tourisme: true }, { base: 200000, duree: 25, tourisme: true }, { base: 400000, duree: 30 }], resultat: 30000, tmi: 0.3 });
  assert.equal(tourisme.apres, 10000);
  assert.equal(g.ImmoZenLmnp2027.calcul({ biens: [{ base: 300000, duree: 25, tourisme: true }, { base: 200000, duree: 25, tourisme: true }], resultat: 30000, tmi: 0.3 }).apres, 5000);
  // Le stock d'avant 2027 couvre le résultat : pas d'impôt en plus la première année.
  const stock = g.ImmoZenLmnp2027.calcul({ biens: [{ base: 200000, duree: 30 }], resultat: 9000, stock: 5000, tmi: 0.3 });
  assert.equal(stock.impot, 0);
  assert.equal(stock.concerne, true);
  const pv = g.ImmoZenPlusValue;
  const r = pv.calcul({ prixAchat: 150000, prixVente: 250000, achat: '2012-06-01', vente: '2027-06-01' });
  assert.equal(r.annees, 15);
  assert.equal(Math.round(r.actuel.total), 14550);
  const ex = pv.calcul({ prixAchat: 150000, prixVente: 250000, achat: '2011-06-01', vente: '2026-06-02' });
  assert.equal(Math.round(ex.actuel.total), 14550);
  // La réforme du Sénat (20 % sans abattement) n'a pas été retenue dans le budget 2027 : plus de comparaison.
  assert.equal('reforme' in ex, false);
  assert.equal(pv.calcul({ prixAchat: 150000, prixVente: 250000, achat: '1996-06-01', vente: '2027-06-01' }).actuel.total, 0);
  assert.equal(pv.surtaxe(55000), 850);
  assert.equal(pv.abattementPS(22), 0.28);
  assert.equal(pv.abattementIR(22), 1);
});

test('comparateur de structures : moteur du site identique à celui de l’application', async () => {
  const src = readFileSync(join(site, 'outils', 'structures.js'), 'utf8');
  assert.match(src, /généré depuis src\/domain\/structures\.ts/);
  const engine = new Function(`${src}\nreturn ImmoZenStructures;`)();
  const app = await import('../src/domain/structures.ts');
  const fromSite = engine.compareStructures(app.STRUCTURE_DEFAULTS).map((r: { key: string; wealth: number }) => [r.key, r.wealth]);
  assert.deepEqual(fromSite, app.compareStructures(app.STRUCTURE_DEFAULTS).map((r) => [r.key, r.wealth]));
  const page = readFileSync(join(site, 'outils', 'comparateur-lmnp-sci-is.html'), 'utf8');
  assert.match(page, /<script src="structures\.js" defer><\/script>/);
  assert.match(page, /id="calc-structures"/);
});
