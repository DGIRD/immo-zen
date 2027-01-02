/**
 * Parcours de bout en bout dans un vrai navigateur (Chromium), en mode démonstration.
 * Prérequis : `npm run build` (sans projet Supabase configuré → mode démonstration).
 * Usage : npm run test:e2e   — captures d'écran dans test-results/
 */
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { chromium, type Page } from 'playwright';
import { csv, salesAround } from '../fixtures/dvf.ts';
import { DECLA_2025 } from '../fixtures/liasseDecla.ts';
import { TDFC_CAMPAIGNS } from '../../src/domain/edi/tdfc.ts';

const root = join(import.meta.dirname, '..', '..');
const dist = join(root, 'dist');
const out = join(root, 'test-results');

/** Ancienne recette « Loyer » de Dépenses (plus saisissable depuis le 09/11/2026), injectée dans les données de démonstration. */
async function injectLegacyRent(page: import('playwright').Page, propertyTitle: string, day: string, amount: number, label: string) {
  await page.evaluate(({ propertyTitle, day, amount, label }) => {
    const db = JSON.parse(localStorage.getItem('immozen:demo:v1')!);
    const prop = db.properties.find((p: { title: string }) => p.title === propertyTitle);
    db.expenses.push({ ...db.expenses[0], id: crypto.randomUUID(), property_id: prop.id, category: 'loyer', nature: 'tresorerie', amount, recoverable_amount: 0,
      expense_date: day, paid_on: day, payment_status: 'paye', label, supplier: null, import_ref: null, document_id: null, amortization_years: null, version: 1 });
    localStorage.setItem('immozen:demo:v1', JSON.stringify(db));
  }, { propertyTitle, day, amount, label });
  await page.reload();
}
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.pdf': 'application/pdf', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function serve(): Promise<{ url: string; close: () => void }> {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    const file = join(dist, path.endsWith('/') ? `${path}index.html` : path);
    if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('serveur');
  return { url: `http://127.0.0.1:${addr.port}/`, close: () => server.close() };
}

const results: { name: string; ok: boolean; error?: string }[] = [];
/** Capture d'écran prise à l'échec d'une étape (diagnostic). */
let failShot: (n: number) => Promise<void> = async () => undefined;
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`OK   ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: String(e) });
    await failShot(results.length);
    console.log(`ÉCHEC ${name}\n     ${String(e).split('\n').slice(0, 4).join('\n     ')}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Test navigateur::${name} – ${String(e).split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 400)}`);
  }
}

/** Barre unique de l'en-tête, puis « Ouvrir l'assistant ». */
async function openAssistant(p: Page) {
  await p.getByRole('button', { name: 'Cherchez, ajoutez ou demandez' }).click();
  await p.getByRole('button', { name: 'Ouvrir l’assistant' }).click();
}

async function noHorizontalScroll(page: Page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert.ok(sw <= iw + 1, `défilement horizontal : ${sw}px > ${iw}px`);
}

async function main() {
  if (!existsSync(join(dist, 'app', 'index.html'))) throw new Error('Lancez d’abord npm run build');
  await mkdir(out, { recursive: true });
  const { url: siteUrl, close } = await serve();
  // l'application est publiée sous /app/, le site vitrine à la racine
  const url = siteUrl + 'app/';
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  // tests écrits pour la saisie complète des biens détenus et des baux (la saisie essentielle est testée à part)
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('immozen:saisie-simple')) localStorage.setItem('immozen:saisie-simple', '0'); if (!localStorage.getItem('immozen:accueil-chiffres')) localStorage.setItem('immozen:accueil-chiffres', '1'); } catch { /* page sans stockage */ } });
  // services d'adresses publics simulés (aucun appel réseau pendant les tests)
  await ctx.route('https://data.geopf.fr/geocodage/**', (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ features: [
    { geometry: { coordinates: [2.441, 48.861] }, properties: { label: '12 Rue de Paris 93100 Montreuil', name: '12 Rue de Paris', postcode: '93100', city: 'Montreuil', citycode: '93048', type: 'housenumber' } },
    { geometry: { coordinates: [2.39, 48.84] }, properties: { label: '12 Rue de Paris 75012 Paris', name: '12 Rue de Paris', postcode: '75012', city: 'Paris', citycode: '75112', type: 'housenumber' } },
  ] }) }));
  // ventes DVF simulées : 18 appartements autour du 12 rue de Paris à Montreuil, 5 000 €/m² en médiane
  const dvfFiles: string[] = [];
  await ctx.route('https://files.data.gouv.fr/geo-dvf/**', (r) => {
    const u = r.request().url();
    dvfFiles.push(u);
    return u.endsWith('/2025/communes/93/93048.csv')
      ? r.fulfill({ contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: csv(salesAround(18, 5000, { lat: 48.861, lon: 2.441, date: '2025-04-10' })) })
      : r.fulfill({ contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: csv([]) }); // aucune vente ces années-là
  });
  await ctx.route('https://geo.api.gouv.fr/communes**', (r) => {
    const zip = new URL(r.request().url()).searchParams.get('codePostal');
    const list = zip === '93100' ? [{ nom: 'Montreuil' }] : zip === '75018' ? [{ nom: 'Paris' }] : [];
    return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(list) });
  });
  const page = await ctx.newPage();
  failShot = (n) => page.screenshot({ path: join(out, `echec-${n}.png`), fullPage: true }).then(() => undefined).catch(() => undefined);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  /** Simulation : ouvre toutes les rubriques repliées, pour atteindre les réglages précis. */
  const openAll = (p = page) => p.evaluate(() => document.querySelectorAll('main details.section-collapsible, main details.more-fields').forEach((d) => { (d as HTMLDetailsElement).open = true; }));

  await step('site vitrine : raison d’être, calculateur, contact, lien vers l’espace client', async () => {
    await page.goto(siteUrl);
    await page.getByRole('heading', { level: 1, name: /^Immo-Zen, le logiciel qui suit votre investissement locatif/ }).waitFor();
    const fig = page.locator('#cf');
    const before = await fig.innerText();
    await page.getByLabel('Loyer hors charges').fill('1200');
    assert.notEqual(await fig.innerText(), before, 'le calculateur se met à jour');
    assert.match((await fig.innerText()).replace(/[\u202f\u00a0]/g, ' '), /^[+−]\d[\d ]* €$/);
    // quatre prix visibles, le détail des formules se déplie
    assert.equal(await page.getByText('pour toujours, sans carte bancaire', { exact: true }).isVisible(), false, 'détail des formules replié');
    await page.getByText('Comparer les formules en détail').click();
    await page.getByText('Sans limite de durée', { exact: true }).waitFor();
    await page.getByText('pour toujours, sans carte bancaire', { exact: true }).waitFor();
    await page.getByText(/s’autofinance|Effort d’épargne/).first().waitFor();
    // accueil raccourci : les rubriques détaillées sont sur la page Fonctionnalités
    for (const l of ['Voir comment estimer un bien →', 'Voir la gestion des locations →', 'Voir la déclaration →', 'Voir l’offre société →', 'Toutes les fonctionnalités']) await page.locator('#parcours').getByRole('link', { name: l }).waitFor();
    await page.getByRole('link', { name: 'Découvrir l\'assistant →' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Faire le calcul, sans inscription' }).getAttribute('href'), 'outils/plafonnement-amortissement-lmnp-2027.html', 'bandeau LMNP 2027');
    assert.equal(await page.locator('#declarer, #gerer, #decider').count(), 0, 'rubriques détaillées hors de l’accueil');
    await page.screenshot({ path: join(out, '29-site.png'), fullPage: true });
    // l'accueil mène au bon profil, à l'offre société, au contact et aux ressources, chacun sur sa page
    await page.goto(siteUrl + 'profils.html#p-expert');
    await page.getByRole('heading', { name: /Investisseur expert/ }).waitFor();
    await page.goto(siteUrl);
    await page.getByRole('link', { name: 'Trouver mon profil d\'investisseur' }).click();
    await page.getByRole('heading', { name: /Investisseur débutant/ }).waitFor();
    assert.equal(await page.getByRole('heading', { name: /Investisseur expert/ }).isVisible(), false, 'un seul profil affiché');
    await page.getByRole('tab', { name: /investis en société/ }).click();
    await page.getByRole('heading', { name: /Investir en société : continuer/ }).waitFor();
    await page.getByRole('tab', { name: /Je pilote un patrimoine/ }).click();
    await page.getByRole('heading', { name: /Investisseur expert/ }).waitFor();
    assert.equal(await page.getByRole('heading', { name: /Investisseur débutant/ }).isVisible(), false, 'changement de profil');
    await page.goto(siteUrl);
    await page.locator('#parcours').getByRole('link', { name: 'Voir l’offre société →' }).click();
    await page.getByRole('heading', { name: /Plafond LMNP de 2027 : passez en société/ }).waitFor();
    await page.locator('#societe').getByRole('link', { name: 'Créer ma SCI' }).waitFor();
    await page.locator('#societe').getByRole('link', { name: 'Demander un bilan' }).click();
    await page.getByRole('button', { name: 'Envoyer ma demande' }).click();
    await page.getByText('Indiquez votre nom.').waitFor();
    await page.getByLabel('Votre nom').fill('Marie Test');
    await page.locator('#contact').getByLabel('E-mail').fill('marie@example.test');
    await page.getByRole('button', { name: 'Envoyer ma demande' }).click();
    await page.getByText(/Formulaire indisponible pour le moment/).waitFor();
    // ancienne adresse des ressources gratuites : la page des guides
    await page.goto(siteUrl + '#ressources');
    await page.waitForURL(/\/guides\/$/);
    // ressources gratuites : case d'accord non cochée, lien direct vers le document si l'envoi est indisponible
    const guideForm = page.locator('form.optin[data-source="guide"]');
    assert.equal(await guideForm.locator('[name="marketing"]').isChecked(), false, 'case d’accord non cochée');
    await guideForm.getByRole('button', { name: 'Recevoir le guide' }).click();
    await guideForm.getByText('Indiquez une adresse e-mail valide.').waitFor();
    await guideForm.getByLabel('Adresse e-mail').fill('marie@example.test');
    await guideForm.getByRole('button', { name: 'Recevoir le guide' }).click();
    await guideForm.getByRole('link', { name: 'Ouvrir le document maintenant' }).waitFor();
    await page.goto(siteUrl);
    await page.locator('#parcours').getByRole('link', { name: 'Voir la déclaration →' }).click();
    await page.getByRole('heading', { name: 'Votre déclaration, case par case' }).waitFor();
    await page.getByText('Un espace pour vos locataires').waitFor();
    // ancien lien vers une rubrique de l'accueil : redirigé vers la page Fonctionnalités
    await page.goto(siteUrl + '#gerer');
    await page.waitForURL(/fonctionnalites\.html#gerer$/);
    for (const [ancre, but] of [['pour-qui', /profils\.html$/], ['fonctionnalites', /fonctionnalites\.html$/], ['apercu', /fonctionnalites\.html#apercu$/], ['profils', /profils\.html$/], ['societe', /societe\.html$/], ['accompagnement', /contact\.html$/]] as const) { await page.goto(siteUrl + 'mentions-legales.html'); await page.goto(siteUrl + '#' + ancre); await page.waitForURL(but); }
    await page.goto(siteUrl);
    await page.getByRole('link', { name: 'Mentions légales' }).click();
    await page.getByRole('heading', { name: 'Confidentialité et données personnelles' }).waitFor();
    await page.getByRole('link', { name: 'Espace client' }).first().click();
    await page.waitForURL(/\/app\/$/);
    const m = await browser.newContext({ locale: 'fr-FR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mp = await m.newPage();
    await mp.goto(siteUrl);
    await noHorizontalScroll(mp);
    // « Espace client » visible sans ouvrir le menu ; le menu liste les rubriques
    await mp.getByRole('banner').getByRole('link', { name: 'Espace client' }).waitFor();
    await mp.getByRole('button', { name: 'Menu' }).click();
    await mp.getByLabel('Navigation du site').getByRole('link', { name: 'Tarifs' }).waitFor();
    await mp.screenshot({ path: join(out, '30-site-mobile.png'), fullPage: true });
    await m.close();
  });

  await step('ouverture en mode démonstration, bannière visible', async () => {
    await page.goto(url);
    await page.getByRole('heading', { name: /^Bonjour/ }).waitFor();
    await page.getByText('Mode démonstration').first().waitFor();
    // listes de biens en affichage Tableau pour les étapes suivantes (l'affichage Cartes a sa propre étape)
    await page.evaluate(() => { localStorage.setItem('immozen:vue:prospection', 'tableau'); localStorage.setItem('immozen:vue:mes-biens', 'tableau'); });
    await page.screenshot({ path: join(out, '01-tableau-de-bord-vide.png') });
  });

  await step('menu complet, sans états des lieux', async () => {
    // cinq menus (quatre pour un abonné : la gestion déléguée est réservée à l'administrateur)
    await page.locator('#main-nav a', { hasText: 'Impôts' }).first().waitFor({ state: 'attached' });
    const main = await page.locator('#main-nav .nav-group:not(.nav-mobile-only) a').allTextContents();
    // démonstration : compte administrateur, la gestion déléguée apparaît
    assert.deepEqual(main.map((x) => x.trim()).filter((x) => x !== 'Gestion déléguée'), ['Accueil', 'Mes biens', 'Locataires', 'Loyers et dépenses', 'Impôts']);
    assert.ok(main.length <= 6, `menus : ${main.join(', ')}`);
    // Mon compte et Paramètres : sous le nom du compte, en haut à droite
    assert.ok(!(await page.locator('#main-nav a').allInnerTexts()).some((x) => /Mon compte|Paramètres/.test(x)), 'compte et paramètres hors du menu');
    await page.locator('.account-toggle').click();
    for (const l of ['Mon compte', 'Contacts', 'Paramètres']) await page.getByRole('menuitem', { name: l }).waitFor();
    await page.locator('.account-toggle').click();
    await page.getByRole('menuitem', { name: 'Paramètres' }).waitFor({ state: 'detached' });
    // sous-onglets
    await page.locator('#main-nav').getByRole('link', { name: 'Mes biens' }).click();
    await page.locator('.section-tabs a', { hasText: 'Documents' }).waitFor();
    assert.deepEqual((await page.locator('.section-tabs a').allInnerTexts()).map((x) => x.trim()), ['Biens détenus', 'Projets d’achat', 'Sociétés', 'Documents']);
    // pages rattachées à un onglet : anciennes adresses conservées, menu et onglet actifs
    for (const [path, tab, subs] of [
      ['#/structures', 'Sociétés', ['Mes sociétés', 'Choisir la structure', 'Créer une SCI']], ['#/creer-sci', 'Sociétés', ['Mes sociétés', 'Choisir la structure', 'Créer une SCI']],
      ['#/signatures', 'Documents', ['Mes documents', 'Signatures']],
    ] as [string, string, string[]][]) {
      await page.goto(url + path);
      await page.locator('.sub-tabs a.active').waitFor();
      assert.equal((await page.locator('.section-tabs a.active').innerText()).trim(), tab, path);
      assert.deepEqual((await page.locator('.sub-tabs a').allInnerTexts()).map((x) => x.trim()), subs, path);
      assert.equal((await page.locator('#main-nav .nav-group:not(.nav-mobile-only) a[aria-current=page]').innerText()).trim(), 'Mes biens', path);
    }
    await page.locator('#main-nav .nav-group:not(.nav-mobile-only)').getByRole('link', { name: 'Locataires' }).click();
    await page.locator('.section-tabs a', { hasText: 'Candidatures' }).waitFor();
    assert.deepEqual((await page.locator('.section-tabs a').allInnerTexts()).map((x) => x.trim()), ['Locataires et baux', 'Candidatures']);
    await page.locator('#main-nav').getByRole('link', { name: 'Loyers et dépenses' }).click();
    await page.locator('.section-tabs a', { hasText: 'Loyers et paiements' }).waitFor();
    assert.deepEqual((await page.locator('.section-tabs a').allInnerTexts()).map((x) => x.trim()), ['Loyers et paiements', 'Dépenses']);
    await page.locator('.section-tabs').getByRole('link', { name: 'Dépenses' }).click();
    await page.getByRole('heading', { name: 'Dépenses' }).first().waitFor();
    assert.equal(await page.locator('#main-nav a[aria-current=page]').innerText(), 'Loyers et dépenses');
    await page.locator('.brand').click();
    await page.getByRole('heading', { name: /^Bonjour/ }).waitFor();
    assert.ok(!(await page.locator('#main-nav a').allInnerTexts()).some((x) => x.includes('Simulateur')), 'plus de menu Simulateur : la simulation est celle de chaque bien');
    const js = await page.evaluate(async () => {
      const src = (document.querySelector('script[type=module]') as HTMLScriptElement).src;
      return (await fetch(src)).text();
    });
    assert.ok(!/[ée]tats? des lieux/i.test(js), 'aucune mention des états des lieux dans le code livré');
    assert.ok(!/etat-des-lieux|etats-des-lieux|edl/i.test(await page.content()), 'aucune route états des lieux');
  });

  await step('prospection et simulation en une seule saisie : fiche, suivi, estimation DVF', async () => {
    await page.goto(url + '#/prospection');
    await page.getByRole('button', { name: 'Ajouter un premier bien' }).click();
    await page.getByRole('heading', { name: 'L’essentiel' }).waitFor();
    await openAll();
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Donnez un titre au bien, ou indiquez sa ville.').waitFor();
    await page.getByLabel('Titre du bien').fill('T3 test balcon');
    await page.getByRole('combobox', { name: 'Adresse' }).fill('12 rue de Par');
    await page.getByRole('option', { name: '12 Rue de Paris 93100 Montreuil' }).click();
    assert.equal(await page.getByLabel('Code postal').inputValue(), '93100', 'code postal rempli par la saisie automatique');
    assert.equal(await page.getByLabel('Ville').inputValue(), 'Montreuil');
    assert.equal(await page.getByRole('combobox', { name: 'Adresse' }).inputValue(), '12 Rue de Paris');
    await page.getByLabel('Lien de l’annonce').fill('ftp://x');
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText(/Le lien de l’annonce doit commencer/).waitFor();
    await page.getByLabel('Lien de l’annonce').fill('');
    await page.getByLabel('Prix demandé').fill('320 000');
    await page.getByLabel('Surface', { exact: true }).fill('62,5');
    await page.getByLabel('Le prix proposé est').selectOption('hors_honoraires');
    await page.getByLabel('Frais d’agence', { exact: true }).fill('10000');
    await page.getByLabel('Prix proposé', { exact: true }).fill('300000');
    await page.getByLabel('Loyer possible', { exact: true }).fill('1350');
    // estimation par les ventes publiques DVF
    await page.getByRole('button', { name: 'Estimer avec les ventes DVF' }).click();
    await page.getByText(/DVF 2025–2025, 18 ventes d'appartements à moins de 300 m/).waitFor();
    const est = (await page.locator('.estimate').innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(est, /\d[\d ]* € – \d[\d ]* €/, `fourchette affichée : ${est}`);
    assert.match(est, /au-dessus de l’estimation médiane \(309 000 €\)/, `écart prix proposé / estimation : ${est}`);
    assert.ok(dvfFiles.some((u) => u.endsWith('/2025/communes/93/93048.csv')), 'fichier DVF de la commune lu');
    await page.getByRole('button', { name: /Voir les ventes comparables/ }).click();
    assert.equal(await page.locator('.estimate tbody tr').count(), 10, '10 ventes comparables');
    // suivi saisi au même endroit
    await page.getByLabel('Agence', { exact: true }).selectOption({ label: '+ Nouvelle agence…' });
    await page.getByLabel('Nom de la nouvelle agence').fill('Agence Test');
    await page.getByLabel('Date de relance').fill('2020-01-01');
    await page.getByLabel('Points de vigilance (un par ligne)').fill('Toiture à vérifier');
    await page.screenshot({ path: join(out, '31-fiche-unique-estimation.png'), fullPage: true });
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Bien « T3 test balcon » ajouté à vos projets d’achat avec sa simulation.').waitFor();
    // la fiche du bien reprend tout, sans second formulaire
    await page.goto(url + '#/prospection');
    await page.getByRole('button', { name: 'T3 test balcon' }).first().click();
    await page.getByRole('heading', { name: 'T3 test balcon' }).waitFor();
    const fig = (await page.locator('.figures').first().innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(fig, /Prix affiché, frais d’agence inclus[\s\S]*320 000 €[\s\S]*300 000 €[\s\S]*Estimation DVF/, fig);
    await page.getByText('Agence Test').first().waitFor();
    await page.getByText('Toiture à vérifier').first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Modifier', exact: true }).count(), 0, 'plus de formulaire séparé pour un bien en prospection');
    await page.getByRole('button', { name: 'Modifier la fiche et la simulation' }).click();
    await page.getByRole('heading', { name: 'Le bien' }).waitFor();
    await openAll();
    assert.equal(await page.getByLabel('Titre du bien').inputValue(), 'T3 test balcon');
    assert.equal(await page.getByLabel('Date de relance').inputValue(), '2020-01-01');
    assert.equal(await page.getByLabel('Agence', { exact: true }).locator('option:checked').innerText(), 'Agence Test');
    await page.goto(url + '#/bien/' + (await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((p: { title: string }) => p.title === 'T3 test balcon').id)));
    await page.getByRole('tab', { name: /Historique/ }).click();
    await page.getByText('Bien ajouté aux projets d’achat').first().waitFor();
  });

  await step('annonce : surface dans la fiche, caractéristiques reprises depuis le texte de l’annonce', async () => {
    await page.goto(url + '#/bien/nouveau');
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    await openAll();
    const bien = page.locator('section', { has: page.getByRole('heading', { name: 'L’essentiel' }) });
    await bien.getByLabel('Surface', { exact: true }).waitFor();
    await bien.getByLabel('Prix demandé').waitFor();
    const order = await page.locator('h2').allInnerTexts();
    assert.ok(order.indexOf('Suivi des actions') > order.indexOf('Loyers et charges'), `suivi après la simulation : ${order.join(' > ')}`);
    await page.getByLabel('Lien de l’annonce').fill('https://www.exemple-annonces.fr/annonce/123');
    await page.getByRole('button', { name: 'Remplir depuis l’annonce' }).click();
    await page.getByText(/Collez le texte de l’annonce/).first().waitFor();
    // capture d'écran : proposée avec le texte collé (mode démonstration : lecture assistée indisponible)
    await page.getByLabel('Captures d’écran de l’annonce').setInputFiles(join(root, 'public', 'icon-192.png'));
    await page.getByRole('img', { name: 'Capture 1' }).waitFor();
    await page.getByRole('button', { name: 'Analyser la capture' }).click();
    await page.getByText('La lecture des captures n’est pas disponible ici').waitFor();
    await page.getByRole('button', { name: 'Retirer la capture 1' }).click();
    await page.getByLabel('Texte de l’annonce').fill(['Appartement 3 pièces 62 m²', 'Lyon 7e (69007)', '285 000 €', '2 chambres, 3e étage.',
      'Charges de copropriété : 150 € par mois', 'Taxe foncière : 1 100 €', 'DPE : C'].join('\n'));
    await page.getByRole('button', { name: 'Analyser le texte' }).click();
    const box = page.getByRole('region', { name: 'Remplir depuis l’annonce' });
    await box.getByText('Dans l’annonce').waitFor();
    assert.match((await box.innerText()).replace(/[\u202f\u00a0]/g, ' '), /1 800/, 'charges mensuelles converties en annuel');
    await box.getByRole('button', { name: /^Reprendre dans la fiche \(\d+\)$/ }).click();
    await page.getByText(/reprises? de l’annonce/).first().waitFor();
    assert.equal(await page.getByLabel('Titre du bien').inputValue(), 'Appartement 3 pièces 62 m²');
    assert.equal(await bien.getByLabel('Surface', { exact: true }).inputValue(), '62');
    assert.equal(await page.getByLabel('Pièces').inputValue(), '3');
    assert.equal(await page.getByLabel('Code postal').inputValue(), '69007');
    assert.equal(await page.getByLabel('DPE').inputValue(), 'C');
    assert.match((await page.getByLabel('Prix demandé').inputValue()).replace(/\s/g, ''), /^285000/);
    assert.match((await page.getByLabel('Taxe foncière', { exact: true }).inputValue()).replace(/\s/g, ''), /^1100/);
    assert.match(await page.getByLabel('Commentaires').inputValue(), /2 chambres, 3e étage/);
    await page.screenshot({ path: join(out, '37-annonce.png'), fullPage: true });
    // enregistrement automatique : le bien est créé sans clic dès qu'il a un titre
    await page.locator('.autosave', { hasText: /Enregistré à/ }).first().waitFor();
  });

  await step('ajout depuis une annonce : lien saisi dans Prospection, puis favori « Envoyer à Immo-Zen »', async () => {
    await page.goto(url + '#/prospection');
    await page.getByRole('button', { name: 'Ajouter depuis une annonce' }).click();
    const dlg = page.getByRole('dialog', { name: 'Ajouter depuis une annonce' });
    assert.match(await dlg.locator('a.bookmarklet').getAttribute('href') ?? '', /^javascript:/, 'favori à glisser');
    await dlg.getByLabel('Lien de l’annonce').fill('https://www.exemple-annonces.fr/annonce/456');
    await dlg.getByRole('button', { name: 'Lire l’annonce' }).click();
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    assert.equal(await page.getByLabel('Lien de l’annonce').inputValue(), 'https://www.exemple-annonces.fr/annonce/456');
    // mode démonstration : pas de lecture par le serveur, le texte collé est proposé
    await page.getByLabel('Texte de l’annonce').waitFor();
    // favori : la page lue dans le navigateur arrive dans l'adresse ; la fiche est remplie à l'ouverture
    const html = '<title>Maison 5 pièces</title><script type="application/ld+json">{"@type":"House","name":"Maison 5 pièces avec jardin",'
      + '"numberOfRooms":5,"floorSize":{"value":110},"address":{"postalCode":"72400","addressLocality":"La Ferté-Bernard"},"offers":{"price":"189000"}}</script>'
      + '<body>Maison 5 pièces 110 m²\nDPE : D\nTaxe foncière : 1 450 €</body>';
    await page.goto(url + '?favori=1#/bien/nouveau?annonce=' + encodeURIComponent('https://www.exemple-annonces.fr/annonce/789') + '&page=' + encodeURIComponent(html));
    await page.getByText(/reprises? de l’annonce/).first().waitFor();
    assert.ok(!(await page.evaluate(() => location.hash)).includes('page='), 'extrait retiré de l’adresse');
    await openAll();
    assert.equal(await page.getByLabel('Titre du bien').inputValue(), 'Maison 5 pièces avec jardin');
    assert.equal(await page.getByLabel('Lien de l’annonce').inputValue(), 'https://www.exemple-annonces.fr/annonce/789');
    assert.equal(await page.getByLabel('Code postal').inputValue(), '72400');
    assert.equal(await page.getByLabel('Pièces').inputValue(), '5');
    assert.equal(await page.getByLabel('DPE').inputValue(), 'D');
    assert.match((await page.getByLabel('Prix demandé').inputValue()).replace(/\s/g, ''), /^189000/);
    assert.equal(await page.getByLabel('Type', { exact: true }).inputValue(), 'maison');
    await page.screenshot({ path: join(out, '37b-annonce-favori.png'), fullPage: true });
    await page.locator('.autosave', { hasText: /Enregistré à/ }).first().waitFor();
  });

  await step('une seule simulation par bien, modifiable depuis la fiche', async () => {
    await page.goto(url + '#/prospection');
    await page.getByRole('button', { name: 'T3 test balcon' }).first().click();
    await page.getByRole('button', { name: 'Modifier la fiche et la simulation' }).click();
    await page.getByLabel('Apport', { exact: true }).fill('40000');
    await openAll();
    await page.getByLabel('Taxe foncière').fill('1100');
    const cash = await page.locator('.cashflow strong').innerText();
    assert.match(cash, /€/);
    await page.screenshot({ path: join(out, '02-simulateur.png'), fullPage: true });
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Bien et simulation enregistrés.').waitFor();
    assert.equal(await page.getByRole('button', { name: /nouveau scénario/i }).count(), 0, 'pas de second scénario');
    assert.equal(await page.getByLabel('Nom du scénario').count(), 0);
    const d = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!));
    const t3 = d.properties.find((p: { title: string }) => p.title === 'T3 test balcon');
    assert.equal(d.scenarios.filter((x: { property_id: string }) => x.property_id === t3.id).length, 1, 'une seule simulation enregistrée pour le bien');
    await page.getByRole('button', { name: 'Par année' }).click();
    assert.ok(await page.locator('table.compact tbody tr').count() === 20, '20 lignes annuelles');
    await page.getByRole('button', { name: 'Voir la fiche' }).click();
    await page.getByRole('tab', { name: 'Simulation', exact: true }).click();
    await page.getByRole('button', { name: 'Modifier la simulation' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Nouvelle simulation' }).count(), 0, 'pas de nouvelle simulation possible');
    await page.getByRole('button', { name: 'Modifier la simulation' }).click();
    await page.getByRole('heading', { name: 'Modifier « T3 test balcon »' }).waitFor();
  });

  await step('valeurs invalides bloquent l’enregistrement', async () => {
    await openAll();
    await page.getByLabel('Durée').fill('0');
    await page.getByText('Durée entière entre 1 et 40 ans.').first().waitFor();
    assert.ok(await page.getByRole('button', { name: 'Enregistrer', exact: true }).isDisabled());
    await page.getByLabel('Durée').fill('20');
  });

  await step('scénarios d’offre : jusqu’à 4, comparés, puis retenus dans la simulation', async () => {
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Bien et simulation enregistrés.').waitFor();
    await page.getByRole('button', { name: 'Voir la fiche' }).click();
    await page.getByRole('tab', { name: 'Simulation', exact: true }).click();
    await page.getByText('Aucun scénario.').waitFor();
    for (let i = 1; i <= 3; i++) {
      await page.getByRole('button', { name: 'Ajouter un scénario' }).click();
      const dlg = page.getByRole('dialog', { name: 'Nouveau scénario d’offre' });
      assert.equal(await dlg.getByLabel('Nom').inputValue(), `Offre ${i}`);
      await dlg.getByRole('button', { name: 'Enregistrer' }).click();
      await page.getByText(`Scénario « Offre ${i} » ajouté.`).waitFor();
    }
    const table = page.locator('table.offer-scenarios');
    assert.equal(await table.locator('thead th').count(), 4, '3 scénarios + colonne des critères');
    assert.equal(await table.locator('thead th.retained').count(), 1, 'le premier reprend la simulation');
    await table.getByText('meilleur cash-flow').waitFor();
    await page.getByRole('button', { name: 'Ajouter un scénario' }).click();
    await page.getByRole('dialog', { name: 'Nouveau scénario d’offre' }).getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Scénario « Offre 4 » ajouté.').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Ajouter un scénario' }).isDisabled(), '4 au plus');
    await page.screenshot({ path: join(out, '02b-scenarios-offre.png'), fullPage: true });
    await page.getByRole('button', { name: 'Retenir « Offre 3 »' }).click();
    await page.getByText('« Offre 3 » retenu').waitFor();
    const d = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!));
    const t3 = d.properties.find((p: { title: string }) => p.title === 'T3 test balcon');
    assert.equal(t3.offer_scenarios.length, 4);
    const o3 = t3.offer_scenarios.find((x: { name: string }) => x.name === 'Offre 3');
    const sc = d.scenarios.find((x: { id: string }) => x.id === t3.primary_scenario_id);
    assert.equal(sc.inputs.price + (sc.inputs.priceMode === 'honoraires_inclus' ? 0 : sc.inputs.agencyFees), o3.price, 'simulation mise à jour');
    assert.equal(await table.locator('thead th.retained').count(), 1);
    await table.getByRole('button', { name: 'Offre d’achat (PDF)' }).waitFor();
    // retour à la simulation d'origine (les étapes suivantes s'appuient sur ses chiffres)
    await page.getByRole('button', { name: 'Retenir « Offre 1 »' }).click();
    await page.getByText('« Offre 1 » retenu').waitFor();
    await page.getByRole('button', { name: 'Modifier « Offre 4 »' }).click();
    const edit = page.getByRole('dialog', { name: 'Modifier le scénario d’offre' });
    await edit.getByRole('button', { name: 'Supprimer' }).click();
    await page.getByText('Scénario « Offre 4 » supprimé.').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Ajouter un scénario' }).isEnabled());
    await page.goto(url + '#/prospection');
    await page.getByRole('columnheader', { name: /Scénarios d’offre/ }).first().waitFor();
    await page.getByRole('link', { name: /^3 scénarios, / }).first().click();
    await page.locator('table.offer-scenarios').waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Simulation', exact: true }).getAttribute('aria-selected'), 'true', 'la fiche s’ouvre sur l’onglet Simulation');
    await page.getByRole('button', { name: 'Modifier la fiche et la simulation' }).click();
    await page.getByRole('button', { name: 'Scénarios d’offre' }).click();
    await page.locator('table.offer-scenarios').waitFor();
  });

  await step('simulation : négociation, loyer au m² bas/haut, charges de copropriété à 80 %', async () => {
    await page.goto(url + '#/bien/nouveau');
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    await openAll();
    const val = async (label: string, expected?: string) => {
      // attend que la valeur proposée soit affichée (machines lentes)
      const field = page.getByLabel(label, { exact: true });
      for (let i = 0; expected !== undefined && i < 50 && (await field.inputValue()) !== expected; i++) await page.waitForTimeout(100);
      return field.inputValue();
    };
    const shown = async (id: string) => (await page.locator(`output[aria-labelledby="${id}"]`).innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.equal(await val('Assurance du propriétaire'), '99', 'PNO à 99 € par défaut');
    await page.getByLabel('Prix demandé').fill('250000');
    await page.getByLabel('Surface', { exact: true }).fill('40');
    await page.getByLabel('Le prix proposé est').selectOption('hors_honoraires');
    await page.getByLabel('Frais d’agence', { exact: true }).fill('10000');
    await page.getByLabel('Prix proposé', { exact: true }).fill('220000');
    const nego = await shown('nego');
    assert.match(nego, /20 000 €\s*soit 8,00 %/, `négociation en montant et en % : ${nego}`);
    // pas de cash-flow négatif « charges seules » tant que le loyer au m² n'est pas saisi
    await page.locator('.cashflow.pending').getByText(/réglez le loyer possible/).waitFor();
    assert.equal(await page.locator('.sim-results').getByText('Rendement brut').count(), 0, 'rendements masqués sans loyer');
    await page.getByLabel('Loyer au m² bas').fill('20');
    await page.getByLabel('Loyer au m² haut').fill('25');
    assert.match(await shown('rent-hc'), /800,00 €/);
    assert.equal(await page.locator('.cashflow.pending').count(), 0, 'simulation du cash-flow lancée dès le loyer au m²');
    await page.getByRole('radio', { name: 'Haut' }).click();
    assert.match(await shown('rent-hc'), /1 000,00 €/);
    await page.getByLabel('Charges de copropriété').fill('1000');
    assert.equal(await val('dont récupérables', '800'), '800');
    assert.equal(await val('Provision sur charges', '67'), '67');
    assert.match(await shown('rent-cc'), /1 067,00 €/, 'loyer charges comprises');
    await page.getByLabel('Provision sur charges').fill('50');
    await page.getByLabel('Charges de copropriété').fill('1200');
    assert.equal(await val('dont récupérables', '960'), '960', 'part récupérable recalculée');
    assert.equal(await val('Provision sur charges', '50'), '50', 'valeur modifiée à la main conservée');
    await page.screenshot({ path: join(out, '19-simulateur-loyer-m2.png'), fullPage: true });
    // dossier de financement pour la banque : endettement calculé, PDF téléchargé
    await page.getByRole('button', { name: /^Documents/ }).click(); // dossiers banque et offre d’achat : menu « Documents »
    await page.getByRole('button', { name: 'Dossier banque particulier' }).click();
    const bank = page.getByRole('dialog', { name: 'Dossier de financement · particulier' });
    await bank.getByLabel('Emprunteur(s)').fill('Alex Test');
    await bank.getByText('Pas de taux d’endettement dans le dossier').waitFor(); // par défaut : pas de taux
    await bank.getByLabel('Taux d’endettement', { exact: true }).selectOption({ label: 'Loyers pondérés (pourcentage retenu par la banque)' });
    await bank.getByLabel('Revenus nets mensuels du foyer').fill('5000');
    await bank.getByLabel('Crédits en cours').fill('500');
    await bank.getByText(/Taux d’endettement après le projet/).waitFor();
    await page.screenshot({ path: join(out, '19b-dossier-banque.png'), fullPage: false });
    const [bankPdf] = await Promise.all([page.waitForEvent('download'), bank.getByRole('button', { name: 'Télécharger le PDF' }).click()]);
    assert.match(bankPdf.suggestedFilename(), /^dossier-particulier-.*\.pdf$/);
    const bankFile = join(out, 'dossier-financement.pdf');
    await bankPdf.saveAs(bankFile);
    assert.equal((await readFile(bankFile)).subarray(0, 5).toString(), '%PDF-');
    // dossier SCI à l'IS : bouton et document distincts
    await page.getByRole('button', { name: /^Documents/ }).click(); // dossiers banque et offre d’achat : menu « Documents »
    await page.getByRole('button', { name: 'Dossier banque SCI à l’IS' }).click();
    const sci = page.getByRole('dialog', { name: 'Dossier de financement · SCI à l’IS' });
    await sci.getByLabel('Dénomination').fill('Exemple Invest');
    await sci.getByLabel('Privilège de prêteur de deniers (hypothèque légale spéciale) sur le bien').check();
    await sci.getByText(/Couverture de la dette/).waitFor();
    const [sciPdf] = await Promise.all([page.waitForEvent('download'), sci.getByRole('button', { name: 'Télécharger le PDF' }).click()]);
    assert.match(sciPdf.suggestedFilename(), /^dossier-sci-.*\.pdf$/);
    // la simulation alimente la prospection
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Donnez un titre au bien').last().waitFor();
    await page.getByLabel('Titre du bien').fill('Studio simulé');
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('ajouté à vos projets d’achat').first().waitFor();
    await page.goto(url + '#/prospection');
    const row = page.locator('tbody tr', { hasText: 'Studio simulé' });
    await row.waitFor();
    assert.match((await row.innerText()).replace(/[\u202f\u00a0]/g, ' '), /250 000 €/, 'prix de présentation repris dans la prospection');
  });

  await step('loyer de marché et taux : fourchette automatique, zone encadrée, plafond légal, reprise dans la simulation, taux de référence et usure', async () => {
    await page.goto(url + '#/bien/nouveau');
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    await openAll();
    const panel = page.locator('.market-rent');
    const txt = async (l = panel) => (await l.innerText()).replace(/[  ]/g, ' ');
    await page.getByLabel('Titre du bien').fill('T2 Montreuil encadré');
    await page.getByRole('combobox', { name: 'Adresse' }).fill('12 rue de Par');
    await page.getByRole('option', { name: '12 Rue de Paris 93100 Montreuil' }).click();
    await page.getByLabel('Surface', { exact: true }).fill('45');
    await page.getByLabel('Pièces').fill('2');
    await page.getByLabel('Provision sur charges').fill('50');
    // calcul automatique dès que commune et surface sont connues ; deux zones d'encadrement à Montreuil (démonstration)
    await panel.getByText('Commune encadrée : choisissez la zone d’encadrement du logement').waitFor();
    // calcul relancé après chaque saisie (pièces, provision) : la dernière valeur s'affiche
    for (let i = 0; i < 50 && !/855 €\s*·\s*1 044 €\s*·\s*1 272 €/.test(await txt()); i++) await page.waitForTimeout(100);
    assert.match(await txt(), /855 €\s*·\s*1 044 €\s*·\s*1 272 €/, `fourchette Carte des loyers × 45 m² : ${(await txt()).slice(0, 400)}`);
    await panel.getByLabel('Zone d’encadrement').selectOption('1');
    await panel.getByText(/renseignez l’année de construction/).waitFor();
    await panel.getByLabel('Année de construction').fill('1930');
    await panel.getByText('Plafond légal', { exact: true }).waitFor();
    for (let i = 0; i < 50 && !/1 310 €/.test(await txt()); i++) await page.waitForTimeout(100);
    const t = await txt();
    assert.match(t, /1 260 € hors charges \/ mois \(Est Ensemble/, `plafond légal = loyer majoré × surface : ${t}`);
    assert.match(t, /855 €\s*·\s*1 044 €\s*·\s*1 310 €/, 'le plafond (+ charges) devient le loyer haut');
    assert.match(t, /Hors charges : 805 € · 994 € · 1 260 €/, 'conversion hors charges avec la provision');
    assert.match(t, /Estimations ANIL, à partir des données du Groupe SeLoger et de leboncoin/, 'mention de source');
    // jamais repris sans clic
    assert.equal(await page.getByLabel('Loyer au m² bas').inputValue(), '0', 'loyer de la simulation non modifié sans action');
    await panel.getByRole('button', { name: 'Reprendre bas et haut dans la simulation' }).click();
    assert.equal(await page.getByLabel('Loyer au m² bas').inputValue(), '17,89');
    assert.equal(await page.getByLabel('Loyer au m² haut').inputValue(), '28');
    await panel.getByRole('button', { name: 'Utiliser le loyer central' }).click();
    assert.equal(await page.getByLabel('Loyer possible', { exact: true }).inputValue(), '994');
    await panel.getByText('Loyer de la simulation dans la fourchette de marché.').waitFor();
    await page.getByLabel('Loyer possible', { exact: true }).fill('1300');
    await panel.getByText(/Loyer de la simulation au-dessus du plafond légal/).waitFor();
    // meublé : coefficient 1,15 par défaut
    await panel.getByLabel('Location envisagée').selectOption('meuble');
    assert.equal(await panel.getByLabel('Coefficient meublé').inputValue(), '1,15');
    await page.getByLabel('Loyer possible', { exact: true }).fill('900');
    // taux de référence selon la durée, contrôle du taux d'usure
    await page.getByLabel('Durée', { exact: true }).fill('22');
    const hint = page.locator('.loan-hint');
    await hint.getByText(/Taux de référence sur 22 ans/).waitFor();
    assert.match(await txt(hint), /3,61 %/, 'barème interpolé entre 20 et 25 ans');
    await hint.getByRole('button', { name: 'Utiliser ce taux' }).click();
    assert.equal(await page.getByLabel('Taux du crédit').inputValue(), '3,61');
    const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()));
    if (today <= '2027-03-31') {
      const [pp, pm] = today <= '2026-12-31' ? ['5,40', '5,83'] : ['5,53', '5,99'];
      assert.match(await txt(hint), new RegExp(`TAEG estimé : \\d,\\d\\d % · taux d’usure ${pp} %`), await txt(hint));
      await hint.getByText('sous le plafond').waitFor();
      await page.getByLabel('Emprunteur', { exact: true }).selectOption('personne_morale');
      assert.match(await txt(hint), new RegExp(`taux d’usure ${pm} %`), 'tranche des personnes morales (SCI)');
    } else await hint.getByText(/Plafond non à jour/).waitFor();
    // scénarios : loyer bas / central / haut de marché, taux bas / référence / haut
    const sens = page.locator('.sensitivity');
    for (const l of ['Loyer bas de marché', 'Loyer central de marché', 'Loyer haut de marché', 'Taux bas', 'Taux de référence', 'Taux haut']) await sens.getByText(l, { exact: true }).waitFor();
    await page.screenshot({ path: join(out, '40-loyer-marche-taux.png'), fullPage: true });
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.getByText('Bien « T2 Montreuil encadré » ajouté à vos projets d’achat avec sa simulation.').waitFor();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((p: { title: string }) => p.title === 'T2 Montreuil encadré'));
    assert.equal(saved.rent_zone, '1');
    assert.equal(saved.construction_year, 1930);
    assert.equal(saved.furnished, true);
    assert.equal(saved.market_rent.source, 'auto');
    assert.ok(saved.market_rent.cap_hc > 0, 'fourchette et plafond enregistrés avec le bien');
  });

  await step('tableau prospection : rendement, cash-flow, relance', async () => {
    await page.goto(url + '#/prospection');
    const row = page.locator('tbody tr', { hasText: 'T3 test balcon' });
    await row.waitFor();
    const text = (await row.innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(text, /4,87 %/, 'rendement brut affiché (16 200 / 332 500)');
    assert.match(text, /4 800 €/, 'prix au m² (300 000 / 62,5)');
    assert.match(text, /[-+]\d+,\d+ %/, `écart prix proposé / estimation DVF : ${text}`);
    await page.getByLabel(/Relances à faire/).check();
    assert.ok(await page.locator('tbody tr', { hasText: 'T3 test balcon' }).count() === 1);
    await page.getByLabel(/Relances à faire/).uncheck();
    await page.screenshot({ path: join(out, '03-prospection.png') });
  });

  await step('colonnes personnalisables et tri', async () => {
    await page.getByText('Colonnes', { exact: true }).click();
    await page.locator('.menu-columns').getByLabel('Agence').check();
    await page.locator('thead').getByText('Agence').waitFor();
    await page.getByText('Colonnes', { exact: true }).click();
    await page.locator('thead').getByRole('button', { name: /Prix affiché/ }).click();
    assert.equal(await page.locator('thead th[aria-sort="ascending"]').count(), 1);
  });

  let duplicateOk = false;
  await step('duplication et comparaison', async () => {
    const row = page.locator('tbody tr', { hasText: 'T3 test balcon' }).first();
    await row.getByLabel('Actions').click();
    await row.getByRole('menuitem', { name: 'Dupliquer' }).click();
    await page.getByRole('heading', { name: 'T3 test balcon (copie)' }).waitFor();
    await page.goto(url + '#/prospection');
    await page.getByLabel('Tout sélectionner sur cette page').check();
    // les biens des étapes « annonce » (enregistrés automatiquement) n'entrent pas dans la comparaison (4 biens au plus)
    await page.locator('tbody tr', { hasText: 'Appartement 3 pièces' }).getByRole('checkbox').uncheck();
    await page.locator('tbody tr', { hasText: 'Maison 5 pièces avec jardin' }).getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Comparer' }).click();
    await page.getByRole('heading', { name: 'Comparer les biens' }).waitFor();
    await page.screenshot({ path: join(out, '04-comparaison.png') });
    await page.locator('dialog[open]').getByRole('button', { name: 'Fermer' }).click();
    duplicateOk = true;
  });

  await step('export Excel réel (.xlsx) et CSV', async () => {
    const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Exporter la liste/ }).click().then(() => page.getByRole('menuitem', { name: 'Excel (.xlsx)' }).click())]);
    assert.match(xlsx.suggestedFilename(), /\.xlsx$/);
    const buf = await readFile((await xlsx.path())!);
    const zip = await JSZip.loadAsync(buf);
    assert.ok(zip.file('xl/workbook.xml') && zip.file('xl/worksheets/sheet1.xml'), 'structure OOXML');
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    assert.ok(sheet.includes('T3 test balcon'));
    assert.ok(!buf.subarray(0, 100).toString().includes('<html'), 'pas un HTML renommé');
    await xlsx.saveAs(join(out, 'export-prospection.xlsx'));
    const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('.export-row').getByRole('button', { name: /Exporter la liste/ }).click().then(() => page.locator('.export-row').getByRole('menuitem', { name: 'CSV' }).click())]);
    const text = await readFile((await csv.path())!, 'utf8');
    assert.ok(text.startsWith('﻿Titre;'), 'CSV UTF-8 avec en-tête');
    assert.match(text, /300000,00/);
  });

  let propertyId = '';
  await step('passage à « Acquis » : transfert vers Mes biens sans duplication', async () => {
    await page.goto(url + '#/prospection');
    await page.getByRole('button', { name: 'T3 test balcon', exact: true }).first().click();
    propertyId = page.url().split('/bien/')[1]!;
    await page.getByRole('button', { name: 'Marquer comme acquis' }).click();
    await page.getByLabel('Qui achète ?').waitFor();
    assert.match(await page.getByLabel('Qui achète ?').innerText(), /Le foyer/);
    await page.getByRole('button', { name: 'Transférer dans Mes biens' }).click();
    await page.getByText('est maintenant dans Mes biens').waitFor();
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.length);
    await page.goto(url + '#/prospection');
    await page.locator('.datatable').waitFor();
    assert.equal(await page.locator('tbody tr', { hasText: /^T3 test balcon$/ }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'T3 test balcon', exact: true }).count(), 0, 'absent de la prospection');
    await page.goto(url + '#/biens');
    await page.getByRole('button', { name: 'T3 test balcon', exact: true }).first().click();
    assert.equal(page.url().split('/bien/')[1], propertyId, 'même identifiant');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.length);
    assert.equal(after, before, 'aucun bien créé');
    await page.getByRole('tab', { name: 'Finances' }).click();
    await page.getByText('Photographie à l’acquisition').waitFor();
    await page.getByRole('tab', { name: /Historique/ }).click();
    await page.getByText('Bien acquis : transféré dans Mes biens').waitFor();
    await page.getByText('Bien ajouté aux projets d’achat').waitFor();
    await page.screenshot({ path: join(out, '05-fiche-bien-acquis.png'), fullPage: true });
    // Mes biens : fourchette d'estimation du prix actuel à la place des prix affiché et proposé
    await page.getByRole('tab', { name: /Synthèse/ }).click().catch(() => undefined);
    const figs = (await page.locator('.figures').first().innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.ok(!/Prix de présentation|Prix proposé|Prix affiché/.test(figs), `plus de prix affiché ni proposé : ${figs}`);
    assert.match(figs, /Estimation du prix actuel/);
    await page.getByRole('tab', { name: 'Estimation' }).click();
    await page.getByRole('heading', { name: 'Estimation du prix actuel' }).waitFor();
    await page.getByRole('button', { name: 'Recalculer avec les ventes DVF' }).click();
    await page.getByText(/calculée le/).first().waitFor();
    await page.goto(url + '#/biens');
    const ownedRow = page.locator('tbody tr', { hasText: 'T3 test balcon' });
    assert.match((await ownedRow.innerText()).replace(/[\u202f\u00a0]/g, ' '), /\d[\d ]* € – \d[\d ]* €/, 'fourchette dans le tableau Mes biens');
    assert.equal(await page.locator('thead').getByText(/Prix affiché|Prix proposé|Prix de présentation/).count(), 0);
    // un ancien lien vers le simulateur ouvre la simulation du bien, sans liste de biens à choisir
    await page.goto(url + '#/simulateur');
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    assert.equal(await page.getByLabel('Bien', { exact: true }).count(), 0, 'plus de choix du bien dans la simulation');
  });

  await step('sociétés et indivisions : SCI déclarée, associés contrôlés, choix sur la fiche du bien', async () => {
    await page.goto(url + '#/societes');
    await page.getByRole('heading', { name: 'Sociétés et indivisions' }).waitFor();
    await page.getByText('Le foyer (nom propre)').first().waitFor();
    await page.getByRole('button', { name: 'Ajouter une structure' }).click();
    await page.getByLabel('Nom *').fill('SCI Test famille');
    await page.getByLabel('Type').selectOption('sci_ir');
    await page.getByLabel('Nom de l’associé 1').fill('Alice');
    await page.getByLabel('Nom de l’associé 2').fill('Bruno');
    await page.getByLabel('Quote-part de l’associé 2').fill('40');
    await page.getByText(/totalisent 90 %/).waitFor();
    await page.getByLabel('Quote-part de l’associé 1').fill('60');
    assert.equal(await page.getByText(/totalisent/).count(), 0, 'quotes-parts à 100 %');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Structure enregistrée.').waitFor();
    await page.getByText('2072-S').waitFor();
    await page.screenshot({ path: join(out, '05b-societes.png'), fullPage: true });
    await page.goto(url + `#/bien/${propertyId}/modifier`);
    await page.getByText('Détention', { exact: true }).first().click().catch(() => undefined);
    await page.getByLabel('Détenu par').waitFor();
    assert.match(await page.getByLabel('Détenu par').innerText(), /SCI Test famille/);
  });

  await step('création de SCI : dossier en écrans, frise jusqu’au Kbis, statuts et fiche PDF, ajout aux sociétés', async () => {
    await page.goto(url + '#/creer-sci');
    await page.getByRole('heading', { name: 'Créer une SCI' }).waitFor();
    const frise = page.getByRole('navigation', { name: 'Avancement du dossier' });
    await frise.getByText('Kbis reçu').waitFor();
    await page.getByText('J’ai déjà mes statuts').waitFor();
    const next = () => page.getByRole('button', { name: 'Continuer' }).click();
    // pièces obligatoires de l'étape affichée : toutes déposées avant de générer les statuts
    const piecePdf = { name: 'piece.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
    const depositRequired = async () => {
      const todo = page.locator('.sci-pieces li', { hasText: '(obligatoire)' });
      while (await todo.count() > 0) {
        const before = await page.locator('.sci-pieces li.ok').count();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), todo.first().getByRole('button', { name: 'Déposer', exact: true }).click()]);
        await chooser.setFiles(piecePdf);
        await page.waitForFunction((n) => document.querySelectorAll('.sci-pieces li.ok').length > n, before);
      }
    };
    await next();
    await page.getByLabel('Dénomination *').fill('SCI Les Tilleuls');
    await page.getByLabel('Régime fiscal').selectOption('is');
    await next();
    await page.getByLabel('Adresse du siège social').fill('12 rue des Lilas, 94120 Fontenay-sous-Bois');
    await page.getByLabel('Le siège est installé').selectOption('domicile');
    await page.getByLabel('Début d’activité').fill('2027-02-01');
    await page.getByLabel('E-mail de contact de la société').fill('sci@exemple.fr');
    await page.getByText(/Pièce à déposer : Justificatif d’occupation du siège/).waitFor();
    await depositRequired();
    await page.getByText(/Pièce à déposer/).waitFor({ state: 'detached' });
    await next();
    const people = [['Jean', 'Martin', 'Paris', '950'], ['Anne', 'Martin', 'Lyon', '50']];
    for (const [k, [first, last, born, cash]] of people.entries()) {
      const box = page.locator('fieldset.partner').nth(k);
      await box.getByLabel('Prénom').fill(first!);
      await box.getByLabel('Nom', { exact: true }).fill(last!);
      await box.getByLabel('Date de naissance').fill('1980-05-01');
      await box.getByLabel('Lieu de naissance').fill(born!);
      await box.getByLabel('Adresse').fill('1 rue A, 75011 Paris');
      await box.getByLabel('Apport en numéraire').fill(cash!);
    }
    // lecture d'une pièce d'identité : bouton présent ; en démonstration, message clair et champs inchangés
    const first = page.locator('fieldset.partner').first();
    await first.getByRole('button', { name: 'Remplir depuis une pièce d’identité ou un justificatif de domicile' }).waitFor();
    await first.getByLabel('Pièce à lire').setInputFiles({ name: 'cni.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    await first.getByText('Mode démonstration : pas de lecture automatique des documents').waitFor();
    assert.equal(await first.getByLabel('Prénom').inputValue(), 'Jean');
    await depositRequired();
    await page.getByLabel('Type d’associé').first().waitFor();
    // démembrement : question d'abord, champs et explications seulement si « Oui »
    await page.getByText('Souhaitez-vous démembrer des parts').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Ajouter un autre groupe de parts démembrées' }).count(), 0, 'pas de champs de démembrement avant « Oui »');
    await page.locator('label.choice-card').filter({ hasText: 'Oui' }).click();
    await page.getByText('Comment ça marche ?').waitFor();
    await page.getByRole('button', { name: 'Ajouter un autre groupe de parts démembrées' }).waitFor();
    await page.locator('label.choice-card').filter({ hasText: /^Non/ }).click();
    await page.getByRole('button', { name: 'Ajouter un autre groupe de parts démembrées' }).waitFor({ state: 'detached' });
    await next();
    await page.getByLabel('M. Jean MARTIN').check();
    await page.getByLabel('Nom et prénom du père').fill('Paul Martin');
    await page.getByLabel('Nom de naissance et prénom de la mère').fill('Marie Durand');
    // pièces demandées au fil des étapes : pouvoir et déclaration du gérant dès la gérance, avec leur modèle
    await page.getByRole('heading', { name: /Pièces à déposer/ }).waitFor();
    await page.getByText('Pouvoir signé par le ou les gérants', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Modèle prérempli (PDF)' }).count(), 1);
    // signature électronique du pouvoir : envoi au gérant, qui signe depuis son lien (code affiché en démonstration)
    const pouvoirLi = page.locator('.sci-pieces li', { hasText: 'Pouvoir signé par le ou les gérants' });
    await pouvoirLi.getByRole('button', { name: 'Signer électroniquement' }).click();
    const es = page.getByRole('dialog', { name: /Signature électronique : Pouvoir/ });
    await es.getByLabel('Vous signez en tant que').selectOption('');
    await es.getByLabel('E-mail de M. Jean MARTIN').fill('jean.martin@example.test');
    await es.getByLabel(/J’ai relu le document avant/).check();
    await es.getByRole('button', { name: 'Envoyer pour signature' }).click();
    const slink = await es.getByRole('textbox', { name: /Lien de signature de/ }).inputValue();
    await es.getByRole('button', { name: 'Terminer' }).click();
    await pouvoirLi.getByText('En cours').waitFor();
    const sp = await ctx.newPage();
    await sp.goto(slink);
    const [spop] = await Promise.all([sp.waitForEvent('popup'), sp.getByRole('button', { name: 'Ouvrir le document' }).click()]);
    await spop.close();
    await sp.getByRole('button', { name: 'Recevoir mon code' }).click();
    const scode = /(\d{6})/.exec(await sp.getByText(/Mode démonstration : votre code est \d{6}/).innerText())![1]!;
    await sp.getByLabel('Code reçu par e-mail').fill(scode);
    const pad = (await sp.locator('.sign-pad canvas').boundingBox())!;
    await sp.mouse.move(pad.x + 30, pad.y + pad.height * 0.6);
    await sp.mouse.down();
    for (let k = 1; k <= 20; k++) await sp.mouse.move(pad.x + 30 + k * 12, pad.y + pad.height * (0.5 + 0.25 * Math.sin(k / 2)));
    await sp.mouse.up();
    await sp.getByLabel(/J’ai lu l’intégralité du document/).check();
    await sp.getByRole('button', { name: 'Signer le document' }).click();
    await sp.getByText(/Document signé par tous les signataires/).waitFor();
    await sp.close();
    await page.reload();
    await pouvoirLi.getByText('Déposée', { exact: true }).waitFor();
    await pouvoirLi.getByText('Signé par tous').waitFor();
    await depositRequired();
    await next();
    await next();
    await page.getByText(/95 % en pleine propriété/).waitFor();
    await next();
    await page.getByLabel('Lieu de signature').fill('Paris');
    await page.getByLabel('Date de signature').fill('2027-01-15');
    assert.equal(await page.getByText('À compléter').count(), 0, 'dossier complet');
    await page.getByText(/Option pour l’IS/).first().waitFor();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger les statuts (PDF)' }).click()]);
    assert.equal(dl.suggestedFilename(), 'statuts-sci-les-tilleuls.pdf');
    const [sheet] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Fiche du dossier (PDF)' }).click()]);
    assert.equal(sheet.suggestedFilename(), 'dossier-immatriculation-sci-les-tilleuls.pdf');
    await page.screenshot({ path: join(out, '05c-creer-sci.png'), fullPage: true });
    // accès rapide : messagerie avec Immo-Zen et documents de la SCI
    await page.getByRole('button', { name: '💬 Contact' }).click();
    const chat = page.getByRole('dialog', { name: 'Contacter Immo-Zen' });
    await chat.getByLabel('Votre message').fill('Bonjour, le siège au domicile convient-il ?');
    await chat.getByRole('button', { name: 'Envoyer', exact: true }).click();
    await chat.getByText('Bonjour, le siège au domicile convient-il ?').waitFor();
    await chat.getByRole('button', { name: 'Fermer' }).click();
    await page.getByRole('button', { name: '📁 Documents' }).click();
    const docs = page.getByRole('dialog', { name: 'Documents de SCI Les Tilleuls' });
    await docs.getByText('Pouvoir à signer par le ou les gérants').waitFor();
    assert.ok(await docs.getByText('Justificatif d’occupation du siège').count() > 0, 'pièces déposées listées');
    await docs.getByRole('button', { name: 'Fermer' }).click();
    await next();
    await page.getByRole('button', { name: 'Apports déposés' }).click();
    await page.getByText(/Fait le/).waitFor();
    // création clé en main : pièces signées, envoi (sans paiement en démonstration), suivi par l'administrateur
    await frise.getByRole('button', { name: /Envoi du dossier à Immo-Zen/ }).click();
    const [pouvoir] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Modèle à signer (PDF)' }).click()]);
    assert.equal(pouvoir.suggestedFilename(), 'pouvoir-formalites-sci-les-tilleuls.pdf');
    assert.ok(await page.getByRole('button', { name: 'Payer et envoyer le dossier' }).isDisabled(), 'pièces manquantes : envoi bloqué');
    const pdf = piecePdf;
    while (await page.getByRole('button', { name: 'Déposer', exact: true }).count() > 1) {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Déposer', exact: true }).first().click()]);
      const before = await page.getByText('Déposée', { exact: true }).count();
      await chooser.setFiles(pdf);
      await page.waitForFunction((n) => document.querySelectorAll('.sci-pieces li.ok').length > n, before);
    }
    await page.screenshot({ path: join(out, '05c-creer-sci-envoi.png'), fullPage: true });
    await frise.getByRole('button', { name: /Signature des statuts/ }).click();
    await page.getByRole('button', { name: 'Statuts signés' }).click();
    await frise.getByRole('button', { name: /Envoi du dossier à Immo-Zen/ }).click();
    await page.getByRole('button', { name: 'Payer et envoyer le dossier' }).click();
    await page.getByText('Reçu, en relecture').first().waitFor();
    await page.goto(url + '#/admin');
    await page.locator('.admin-todo li', { hasText: 'Dossier SCI Les Tilleuls' }).waitFor();
    await page.locator('.admin-todo li', { hasText: 'Répondre au client de SCI Les Tilleuls' }).waitFor();
    await page.getByRole('tab', { name: 'Dossiers et achats' }).click();
    await page.getByRole('tab', { name: 'Dossiers SCI' }).click();
    await page.getByText('SCI Les Tilleuls').first().waitFor();
    await page.getByRole('button', { name: 'Ouvrir' }).first().click();
    await page.getByText('Bonjour, le siège au domicile convient-il ?').waitFor();
    // lien des e-mails au support : le dossier s'ouvre directement, sur l'annonce légale
    const dossierId = (await page.locator('.sci-admin-detail').getAttribute('id'))!.replace('dossier-', '');
    await page.goto(url + '#/tableau-de-bord');
    await page.goto(url + `#/admin?onglet=dossiers&dossier=${dossierId}`);
    await page.getByRole('heading', { name: 'Annonce légale' }).waitFor();
    await page.getByText('Bonjour, le siège au domicile convient-il ?').waitFor();
    // dossier pour le guichet unique : fiche, annonce et pièces en un zip
    const [zipDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Dossier INPI (zip)' }).click()]);
    assert.match(zipDl.suggestedFilename(), /^dossier-inpi-sci-les-tilleuls\.zip$/);
    const zipBytes = await readFile((await zipDl.path())!);
    assert.equal(zipBytes.subarray(0, 2).toString(), 'PK', 'archive zip');
    // préparation du dépôt INPI : contrôle, codes des pièces, données au format de l'API (rien n'est envoyé)
    await page.getByRole('button', { name: 'Vérifier avant dépôt' }).click();
    await page.getByText(/À régler avant le dépôt/).waitFor();
    await page.locator('.inpi-prep').getByText('PJ_51 · PJPM0034').waitFor();
    await page.locator('.inpi-prep').screenshot({ path: join(out, '05c-depot-inpi.png') });
    const [inpiDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Données INPI (JSON)' }).click()]);
    const inpiData = JSON.parse(await readFile((await inpiDl.path())!, 'utf8')) as { formalite: { typeFormalite: string; content: { natureCreation: { formeJuridique: string } } } };
    assert.equal(inpiData.formalite.content.natureCreation.formeJuridique, '6540');
    // pièce refusée : motif envoyé au client, qui en dépose une nouvelle version sur le dossier envoyé
    const siegeLi = page.locator('.sci-admin-detail li', { hasText: 'Justificatif d’occupation du siège' });
    await siegeLi.getByRole('button', { name: 'Refuser' }).click();
    await page.getByLabel('Motif du refus (envoyé au client)').fill('Facture de plus de 3 mois.');
    await page.getByRole('button', { name: 'Refuser la pièce' }).click();
    await page.getByText('Pièce refusée : client prévenu, nouveau dépôt possible.').first().waitFor();
    await siegeLi.getByText(/refusée : Facture de plus de 3 mois/).waitFor();
    await page.goto(url + '#/creer-sci');
    await frise.getByRole('button', { name: /Envoi du dossier à Immo-Zen/ }).click();
    const siegeClient = page.locator('.sci-pieces li', { hasText: 'Justificatif d’occupation du siège' });
    await siegeClient.getByText(/Pièce refusée par Immo-Zen : Facture de plus de 3 mois/).waitFor();
    const [redepot] = await Promise.all([page.waitForEvent('filechooser'), siegeClient.getByRole('button', { name: 'Remplacer' }).click()]);
    await redepot.setFiles({ name: 'facture-recente.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    await page.getByText('Nouvelle pièce transmise à Immo-Zen.').first().waitFor();
    await siegeClient.getByText(/Pièce refusée par Immo-Zen/).waitFor({ state: 'detached' });
    await page.goto(url + `#/admin?onglet=dossiers&dossier=${dossierId}`);
    await page.getByRole('heading', { name: 'Annonce légale' }).waitFor();
    await page.getByLabel('Répondre au client (envoyé par e-mail)').fill('Oui, c’est possible pour une SCI.');
    await page.getByRole('button', { name: 'Envoyer la réponse' }).click();
    await page.getByText('Réponse envoyée au client.').first().waitFor();
    await page.getByLabel('Nouveau statut').selectOption('immatricule');
    await page.getByLabel('SIREN').fill('123456789');
    await page.getByRole('button', { name: 'Enregistrer l’étape' }).click();
    await page.getByText('Étape enregistrée, client prévenu.').first().waitFor();
    await page.goto(url + '#/creer-sci');
    await frise.getByRole('button', { name: /Kbis reçu/ }).click();
    await page.getByText('123 456 789').waitFor();
    await page.screenshot({ path: join(out, '05c-creer-sci-kbis.png'), fullPage: true });
    await page.getByRole('button', { name: 'Ajouter la SCI à mes sociétés' }).click();
    await page.getByText('SCI ajoutée à vos sociétés').waitFor();
    await page.goto(url + '#/societes');
    await page.getByText('SCI Les Tilleuls').first().waitFor();
    await page.getByText(/Jean Martin \(95 %\)/).waitFor();
    // comparatif fait sur le site, repris dans l'application
    await page.goto(url + '#/structures?prix=250000&tmi=41&sortie=revente');
    await page.getByText('Chiffres repris du comparateur du site').waitFor();
    await page.getByRole('heading', { name: 'Ensuite' }).waitFor();
    await page.getByRole('tab', { name: 'Sortir l’argent de la société' }).click();
    await page.getByRole('heading', { name: 'Votre situation' }).waitFor();
    await page.getByText('Dividendes (prélèvement forfaitaire de 31,4 %)').first().waitFor();
    await page.goto(url + '#/declaration');
    await page.getByText('Une déclaration par structure').waitFor();
    await page.getByText(/SCI Test famille \(SCI à l’IR\)/).waitFor();
  });

  await step('ajout direct d’un bien déjà détenu', async () => {
    await page.goto(url + '#/biens');
    await page.getByRole('button', { name: 'Ajouter un bien détenu' }).first().click();
    await page.getByLabel('Titre *').fill('Parking détenu');
    for (const absent of ['Lien de l’annonce', 'Prix affiché', 'Prix proposé', 'Budget travaux']) {
      assert.equal(await page.getByLabel(absent).count(), 0, `champ absent : ${absent}`);
    }
    await page.getByRole('heading', { name: 'Loyer', exact: true }).waitFor();
    await page.getByLabel('Loyer hors charges').fill('780');
    await page.getByLabel('Provision sur charges').fill('45,50');
    const cc = (await page.locator('output[aria-labelledby="loyer-cc"]').innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(cc, /825,50 €/, 'loyer charges comprises calculé');
    await page.getByLabel('Taxe foncière').fill('900');
    await page.getByLabel('Charges de copropriété').fill('1200');
    await page.getByLabel('Assurance du propriétaire').fill('99');
    assert.match((await page.locator('output[aria-labelledby="charges-total"]').innerText()).replace(/[\u202f\u00a0]/g, ' '), /2 199,00 €/, 'total des charges annuelles');
    await page.getByLabel('Montant emprunté').fill('100000');
    await page.getByLabel('Durée').fill('15');
    await page.getByLabel('Assurance emprunteur').fill('20');
    await page.getByLabel('Mensualité hors assurance').fill('500');
    assert.match((await page.locator('output[aria-labelledby="loan-total"]').innerText()).replace(/[\u202f\u00a0]/g, ' '), /520,00 €/, 'mensualité assurance comprise');
    await page.getByLabel('Mode de détention').selectOption('nom_propre');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.getByRole('heading', { name: 'Parking détenu' }).waitFor();
    await page.getByText('Loyer charges comprises').waitFor();
    assert.match((await page.locator('.kv').innerText()).replace(/[\u202f\u00a0]/g, ' '), /825,50 € \/ mois/);
    // cash-flow = 825,50 − 2 199 / 12 − 520 = 122,25 €
    assert.match((await page.locator('.figures').first().innerText()).replace(/[\u202f\u00a0]/g, ' '), /122 €/, 'cash-flow du bien avec crédit');
    await page.goto(url + '#/biens');
    await page.getByRole('button', { name: 'Parking détenu' }).waitFor();
    assert.match((await page.locator('tbody tr', { hasText: 'Parking détenu' }).innerText()).replace(/[\u202f\u00a0]/g, ' '), /122 €/);
    await page.screenshot({ path: join(out, '06-mes-biens.png') });
    await page.goto(url + '#/');
    const fig = (await page.locator('.figure', { hasText: 'Cash-flow prévisionnel' }).innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(fig, /-?\d[\d ]* €/, `cash-flow du tableau de bord calculé : ${fig}`);
    assert.doesNotMatch(fig, /sans loyer/, 'tous les biens détenus ont un cash-flow');
    await page.screenshot({ path: join(out, '20-tableau-de-bord.png') });
  });

  await step('conflit : une modification concurrente n’écrase rien en silence', async () => {
    await page.goto(url + `#/bien/${propertyId}/modifier`);
    await page.getByLabel('Titre *').fill('Titre local');
    // modification « depuis un autre appareil »
    await page.evaluate((id) => {
      const db = JSON.parse(localStorage.getItem('immozen:demo:v1')!);
      const p = db.properties.find((x: { id: string }) => x.id === id);
      p.title = 'Titre distant'; p.version += 1;
      localStorage.setItem('immozen:demo:v1', JSON.stringify(db));
    }, propertyId);
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.getByRole('heading', { name: 'Modification concurrente' }).waitFor();
    await page.getByRole('button', { name: 'Recharger la version enregistrée' }).click();
    const title = await page.evaluate((id) => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((x: { id: string }) => x.id === id).title, propertyId);
    assert.equal(title, 'Titre distant');
  });

  await step('contacts : agence créée depuis le bien, échanges', async () => {
    await page.goto(url + '#/contacts');
    await page.getByRole('button', { name: 'Agence Test' }).click();
    await page.getByText(/Biens liés \(\d\)/).waitFor();
    await page.getByLabel('Compte rendu').fill('Appel : dossier complet envoyé');
    await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await page.getByText('Appel : dossier complet envoyé').waitFor();
  });

  await step('sauvegarde JSON puis réimport sans doublon', async () => {
    await page.goto(url + '#/parametres');
    await page.getByRole('heading', { name: 'Paramètres', exact: true }).waitFor();
    await page.evaluate(() => document.querySelectorAll('details.section-collapsible').forEach((d) => { (d as HTMLDetailsElement).open = true; }));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger une sauvegarde (.json)' }).click()]);
    const file = join(out, 'sauvegarde.json');
    await dl.saveAs(file);
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('heading', { name: /Importer/ }).waitFor();
    const cells = await page.locator('.modal tbody tr').first().locator('td').allInnerTexts();
    assert.equal(cells[1], '0', 'aucun bien ajouté');
    assert.notEqual(cells[2], '0', 'doublons détectés');
    await page.getByRole('button', { name: 'Annuler' }).click();
  });

  await step('reprise des simulations de l’ancienne version restées dans le navigateur', async () => {
    await page.evaluate(() => localStorage.setItem('idf-invest-v6:abc', JSON.stringify({ simulations: [{ id: '9b2c1f00-0000-4000-8000-000000000001', number: 'SIM-2026-0007', title: 'Ancienne simulation', status: 'Offre en cours', surface: 30, offerPrice: 140000, loanYears: 20, rentLevel: 'Personnalisé', customRent: 700, agency: 'agence test', archived: false }] })));
    await page.reload();
    await page.getByRole('heading', { name: 'Paramètres', exact: true }).waitFor();
    await page.evaluate(() => document.querySelectorAll('details.section-collapsible').forEach((d) => { (d as HTMLDetailsElement).open = true; }));
    await page.getByText('1 simulation(s) de l’ancienne version').waitFor();
    page.once('download', () => undefined);
    await page.getByRole('button', { name: 'Reprendre ces simulations' }).click();
    await page.getByRole('button', { name: 'Reprendre', exact: true }).click();
    await page.getByText('1 simulation(s) de l’ancienne version reprise(s).').waitFor();
    const db = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!));
    const p = db.properties.find((x: { title: string }) => x.title === 'Ancienne simulation');
    assert.equal(p.status, 'offre_transmise');
    assert.equal(db.pro_contacts.filter((c: { kind: string }) => c.kind === 'agence').length, 1, 'agence dédoublonnée');
    await page.getByRole('heading', { name: 'Simulations de l’ancienne version' }).waitFor({ state: 'detached' });
  });

  let leaseUrl = '';
  /** Mois du bail de test : M-2, M-1 et le mois en cours (AAAA-MM). */
  let months: [string, string, string] = ['', '', ''];
  const mm = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
  /** Assistant de création d'un bail : étape suivante, ou fin de l'assistant (« Créer le bail »). */
  const leaseNext = () => page.getByRole('button', { name: 'Suivant' }).click();
  const leaseFinish = async () => {
    while (await page.getByRole('button', { name: 'Suivant' }).count()) await leaseNext();
    await page.getByRole('button', { name: 'Créer le bail' }).click();
  };
  const rowOf = (m: string) => page.locator('table.dt-table tbody tr').filter({ hasText: new RegExp(`^\\s*${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`, 'm') }).first();
  await step('bail : création avec nouveau locataire, une ligne par mois, reste dû reporté', async () => {
    await page.goto(url + '#/locataires');
    await page.getByRole('button', { name: 'Nouveau bail' }).click();
    await page.getByLabel('Bien', { exact: true }).selectOption({ label: 'Parking détenu' });
    await page.getByRole('button', { name: '+ Nouveau locataire' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Prénom').fill('Léa');
    await dlg.getByLabel('Nom *').fill('Martin');
    await dlg.getByLabel('E-mail').fill('lea@example.test');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.locator('.chip.on', { hasText: 'Léa Martin' }).waitFor();
    await page.getByRole('list', { name: 'Étapes de création du bail' }).waitFor();
    await leaseNext();
    const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()));
    const [y, m] = today.split('-').map(Number) as [number, number];
    const mo = (k: number) => { const d = new Date(Date.UTC(y, m - 1 - k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
    months = [mo(2), mo(1), mo(0)];
    await page.getByLabel('Début du bail *').fill(`${months[0]}-01`);
    // bien ajouté sans date d'achat (posée au jour de l'ajout) : signalé, puis corrigé dans le formulaire
    await page.getByText(/Bail antérieur à l’achat du bien .* : les loyers et quittances commencent en/).waitFor();
    await page.screenshot({ path: join(out, '62b-bail-logement-occupe.png'), fullPage: true });
    await page.getByLabel('Date d’achat du bien *').fill(`${months[0]}-01`);
    await page.getByLabel('Jour de paiement').fill('1');
    assert.match((await page.locator('output.computed').innerText()).replace(/[  ]/g, ' '), /825,50 €/, 'loyer CC repris du bien');
    await page.screenshot({ path: join(out, '62-bail-assistant.png'), fullPage: true });
    await leaseFinish();
    await page.getByRole('tab', { name: /^Loyers et paiements \(3 mois/ }).waitFor();
    leaseUrl = page.url();
    // aucun paiement : le reste dû de chaque mois échu est reporté sur le mois suivant, en cascade
    const reported = page.locator('table.dt-table tbody tr .status', { hasText: /^Impayé reporté$/ });
    await reported.first().waitFor();
    assert.equal(await reported.count(), 2);
    const cur = (await rowOf(months[2]).innerText()).replace(/[  ]/g, ' ');
    assert.match(cur, new RegExp(`Reste dû ${mm(months[0])} à ${mm(months[1])} 1 651,00 €`), 'cumul reporté dans « Autre somme due » du mois en cours');
    assert.match(cur, /2 476,50 €/, 'total dû du mois en cours');
    await page.screenshot({ path: join(out, '13-bail.png'), fullPage: true });
  });

  await step('paiement : rattaché au mois choisi, plusieurs paiements additionnés, reste dû reporté', async () => {
    await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Montant reçu').fill('825,50');
    await dlg.getByLabel('Mois concerné').selectOption(months[0]);
    await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await page.getByText(/^Paiement enregistré sur/).first().waitFor();
    await rowOf(months[0]).locator('.status', { hasText: /^Réglé$/ }).waitFor();
    // deux paiements partiels du même mois s'additionnent dans « Réglé »
    for (const amount of ['100', '200']) {
      await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
      await dlg.getByLabel('Montant reçu').fill(amount);
      await dlg.getByLabel('Mois concerné').selectOption(months[1]);
      await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
      await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 2000 }).catch(() => undefined);
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
    }
    const prev = rowOf(months[1]);
    await prev.locator('.status', { hasText: /^Partiel reporté$/ }).waitFor();
    assert.match((await prev.innerText()).replace(/[  ]/g, ' '), /300,00 €/, 'réglé = somme des paiements du mois');
    assert.match((await rowOf(months[2]).innerText()).replace(/[  ]/g, ' '), new RegExp(`Reste dû ${mm(months[1])} 525,50 €`), 'seul le reste dû du mois précédent est reporté');
    assert.equal(await page.getByRole('button', { name: 'Émettre la quittance' }).count(), 1, 'quittance proposée uniquement pour le mois réglé');
  });

  await step('quittance : émission unique, aperçu et PDF réel', async () => {
    await page.getByRole('button', { name: 'Émettre la quittance' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: /Quittance Q-\d{4}-0001/ }).waitFor();
    await dlg.locator('iframe.pdf-frame').waitFor();
    const [pdf] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: 'Télécharger le PDF' }).click()]);
    const buf = await readFile((await pdf.path())!);
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    await pdf.saveAs(join(out, 'quittance.pdf'));
    await dlg.getByRole('button', { name: 'Envoyer au locataire' }).click();
    await page.getByText(/aucun e-mail n’est envoyé/).first().waitFor();
    await page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => undefined);
    assert.equal(await page.locator('dialog[open]').count(), 0, 'la fenêtre de la quittance se ferme après l’envoi');
    assert.equal(await page.getByRole('button', { name: 'Émettre la quittance' }).count(), 0);
    await page.getByRole('button', { name: /Quittance Q-/ }).waitFor();
    // reçu partiel du mois partiellement réglé (menu de la ligne)
    await rowOf(months[1]).getByLabel('Actions').click();
    await page.getByRole('menuitem', { name: 'Émettre un reçu partiel' }).click();
    await page.locator('dialog[open]').getByRole('heading', { name: /Reçu R-\d{4}-0001/ }).waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'Fermer' }).click();
  });

  await step('confirmation : date du jour proposée par défaut et signalée', async () => {
    await rowOf(months[2]).getByRole('button', { name: 'Paiement reçu' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByText('Date du jour proposée par défaut').waitFor();
    await dlg.getByText(/sans confirmation, le loyer reste impayé/).waitFor();
    await dlg.getByLabel('Montant reçu').fill('825,50');
    await dlg.getByRole('button', { name: 'Confirmer le paiement' }).click();
    await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 2000 }).catch(() => undefined);
    await page.getByText(/^Paiement confirmé sur/).first().waitFor();
    // tableau unique : le paiement et sa mention « date par défaut » figurent sur la ligne du mois
    await page.getByText('date par défaut').first().waitFor();
    await page.screenshot({ path: join(out, '14-paiements.png'), fullPage: true });
  });

  await step('relance amiable : aperçu avant envoi, montant dû', async () => {
    await page.getByRole('tab', { name: /Relances/ }).click();
    await page.getByRole('button', { name: 'Préparer une relance' }).click();
    const dlg = page.locator('dialog[open]');
    const body = await dlg.getByLabel('Message').inputValue();
    assert.match(body, /Léa Martin/);
    assert.match(body.replace(/[  ]/g, ' '), /525,50 €/, 'reste dû compté une seule fois (report réglé, loyer du mois partiel)');
    assert.doesNotMatch(body, /pénalit/i);
    await dlg.getByRole('button', { name: 'Envoyer par e-mail' }).click();
    await page.getByText(/Relance mise en file/).waitFor();
    await page.getByText('Envoi en attente').first().waitFor();
  });

  await step('dépôt de garantie : suivi séparé', async () => {
    await page.getByRole('tab', { name: 'Dépôt de garantie' }).click();
    await page.getByLabel('Montant', { exact: true }).fill('780');
    await page.getByRole('button', { name: 'Ajouter le mouvement' }).click();
    await page.locator('.kv').getByText('780,00').first().waitFor();
    const balance = (await page.locator('.figure', { hasText: 'Solde du locataire' }).innerText()).replace(/[  ]/g, ' ');
    assert.match(balance, /-525,50 €/, 'dépôt exclu du solde des loyers (1 951,00 reçus − 2 476,50 dus, reports non comptés deux fois)');
  });

  await step('rappel de charges 2025, import d’un relevé et quittance avec les autres sommes du mois', async () => {
    await page.goto(leaseUrl);
    await page.getByRole('tab', { name: /^Loyers et paiements/ }).click();
    await page.getByRole('button', { name: 'Ajouter une somme due' }).click();
    let dlg = page.locator('dialog[open]');
    const lastYear = String(new Date().getFullYear() - 1);
    assert.equal(await dlg.getByLabel('Libellé').inputValue(), `Rappel de charges ${lastYear}`);
    await dlg.getByLabel('Montant').fill('120');
    await dlg.getByRole('button', { name: 'Ajouter' }).click();
    await page.getByText(/Rappel de charges ajouté/).waitFor();
    assert.match((await rowOf(months[2]).innerText()), new RegExp(`Rappel de charges ${lastYear}`), 'rappel dans « Autre somme due » du mois');
    // import d'un relevé collé depuis Excel : remplit « Réglé » de la ligne du mois de la date
    const today = await page.evaluate(() => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' }).format(new Date()));
    const text = `Date\tMontant\tLocataire\tMoyen\tRéférence\n${today}\t645,50 €\tLéa Martin\tVirement\tVIR LOYER`;
    await page.goto(url + '#/loyers');
    await page.getByRole('button', { name: 'Importer un relevé (Excel, CSV)' }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByLabel(/collez les lignes/).fill(text);
    await dlg.getByRole('button', { name: 'Analyser le texte collé' }).click();
    await dlg.getByText('1 prête(s)').waitFor();
    await dlg.getByText('Aperçu par mois').waitFor();
    assert.ok(await dlg.getByRole('checkbox', { name: /^Quittance de / }).isChecked(), 'quittance proposée : le mois est intégralement réglé');
    await page.screenshot({ path: join(out, '25-import-loyers.png'), fullPage: true });
    await dlg.getByRole('button', { name: 'Importer 1 paiement(s) et émettre 1 document(s)' }).click();
    await page.getByText(/^1 paiement\(s\) importé\(s\) depuis le texte collé ; 1 quittance\(s\)/).waitFor();
    await page.getByRole('button', { name: 'Importer un relevé (Excel, CSV)' }).click();
    await dlg.getByLabel(/collez les lignes/).fill(text);
    await dlg.getByRole('button', { name: 'Analyser le texte collé' }).click();
    await dlg.getByText('1 déjà importée(s)').waitFor();
    await dlg.getByRole('button', { name: 'Fermer' }).first().click();
    // la quittance du mois reprend le reste dû réglé et le rappel sur des lignes distinctes
    await page.goto(leaseUrl);
    await page.getByRole('tab', { name: /^Loyers et paiements/ }).click();
    await rowOf(months[2]).getByRole('button', { name: /^Quittance Q-/ }).click();
    dlg = page.locator('dialog[open]');
    const note = (await dlg.getByText(/^Autres sommes incluses/).innerText()).replace(/[  ]/g, ' ');
    assert.match(note, new RegExp(`Reste dû ${mm(months[1])} réglé \\(525,50 €\\)`));
    assert.match(note, new RegExp(`Rappel de charges ${lastYear} \\(120,00 €\\)`));
    await page.screenshot({ path: join(out, '26-quittance-rappel.png'), fullPage: true });
    await dlg.getByRole('button', { name: 'Fermer' }).click();
    assert.equal(await page.getByRole('button', { name: 'Émettre la quittance' }).count(), 0, 'rien d’autre à quittancer');
  });

  await step('révision IRL : activation dans le bail, prochaine date affichée', async () => {
    await page.goto(leaseUrl);
    await page.getByText(/l’activer dans le bail/).waitFor();
    await page.getByRole('button', { name: 'Modifier' }).first().click();
    await page.locator('details.section-collapsible', { hasText: 'Révision annuelle (IRL)' }).locator('summary').click();
    await page.getByLabel(/prévoit une révision annuelle/).check();
    assert.ok((await page.getByLabel('IRL de référence du bail').inputValue()).match(/^\d{4}-T[1-4]$/), 'dernier IRL publié à la signature proposé');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.getByRole('heading', { name: 'Révision annuelle du loyer (IRL)' }).waitFor();
    await page.getByText(/Prochaine révision possible à partir du/).waitFor();
  });

  await step('dépenses : saisie, part récupérable, totaux', async () => {
    await page.goto(url + '#/depenses');
    await page.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await dlg.getByLabel('Catégorie').selectOption('taxe_fonciere');
    await dlg.getByLabel('Montant TTC').fill('800');
    await dlg.getByLabel('Part récupérable sur le locataire').fill('900');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await dlg.getByText(/part récupérable doit être comprise/).waitFor();
    await dlg.getByLabel('Part récupérable sur le locataire').fill('120');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Dépense enregistrée.').waitFor();
    assert.match((await page.locator('.figure').first().innerText()).replace(/[\u202f\u00a0]/g, ' '), /800,00 €/);
    // ajout rapide puis suppression d'une ligne
    const quick = page.getByRole('form', { name: 'Ajout rapide d’une dépense' });
    await quick.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await quick.getByLabel('Catégorie').selectOption('assurance');
    await quick.getByLabel('Libellé').fill('PNO ajout rapide');
    await quick.getByLabel('Montant').fill('99');
    await quick.getByRole('button', { name: '+ Ajouter' }).click();
    await page.getByText('Ligne ajoutée.').waitFor();
    const row = page.locator('table.dt-table tbody tr', { hasText: '99,00' });
    await row.waitFor();
    // suppression immédiate, « Annuler » la rétablit, puis suppression définitive
    await row.getByRole('button', { name: /Supprimer la dépense/ }).click();
    await row.waitFor({ state: 'detached' });
    await page.locator('.toast').getByRole('button', { name: 'Annuler' }).click();
    await page.getByText('Dépense rétablie.').waitFor();
    const back = page.locator('table.dt-table tbody tr', { hasText: '99,00' });
    await back.waitFor();
    await back.getByRole('button', { name: /Supprimer la dépense/ }).click();
    await back.waitFor({ state: 'detached' });
  });

  await step('tickets et factures : plusieurs documents à la fois, PDF lu sur place, photo à compléter, dépenses avec justificatif', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    const pg = pdf.addPage([400, 500]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    ['Plomberie Martin SARL', 'FACTURE N° 2026-118', 'Date de la facture : 05/12/2026', 'Remplacement joint robinet', 'Total HT 250,00', 'TVA 10 % 25,00', 'Net à payer 275,00 €', 'Facture acquittée le 05/12/2026']
      .forEach((t, i) => pg.drawText(t, { x: 30, y: 460 - i * 22, size: 12, font }));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.goto(url + '#/depenses');
    const before = await page.locator('table.dt-table tbody tr').count();
    await page.getByRole('button', { name: 'Scanner un ticket ou une facture' }).click();
    const dlg = page.getByRole('dialog', { name: 'Scanner des tickets et factures' });
    await dlg.getByText('Prendre une photo').waitFor();
    await dlg.getByLabel('Choisir des tickets ou factures').setInputFiles([
      { name: 'facture-plombier.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) },
      { name: 'ticket.png', mimeType: 'image/png', buffer: png },
      { name: 'notes.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') },
    ]);
    await dlg.getByText(/notes\.exe/).first().waitFor(); // fichier refusé, signalé
    const items = dlg.locator('.receipt-item');
    await items.nth(0).getByText('lu dans le PDF').waitFor();
    const first = items.nth(0);
    assert.equal(await first.getByLabel(/Montant TTC/).inputValue(), '275');
    assert.equal(await first.getByLabel('Date').inputValue(), '2026-12-05');
    assert.equal(await first.getByLabel('Fournisseur').inputValue(), 'Plomberie Martin SARL');
    assert.equal(await first.getByLabel('Paiement').inputValue(), 'paye');
    const second = items.nth(1);
    await second.getByText('à compléter').waitFor();
    await first.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await second.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await second.getByText('Indiquez le montant').waitFor();
    await second.getByLabel(/Montant TTC/).fill('12,40');
    await second.getByLabel('Fournisseur').fill('Quincaillerie du coin');
    await page.screenshot({ path: join(out, '70b-scan-tickets-factures.png'), fullPage: true });
    await dlg.getByRole('button', { name: /^Créer 2 dépenses/ }).click();
    await page.getByText(/2 dépenses créées/).waitFor();
    await dlg.waitFor({ state: 'hidden' });
    await page.locator('label.inline-select', { hasText: 'Période' }).locator('select').selectOption('annee:2026').catch(() => undefined);
    const row = page.locator('table.dt-table tbody tr', { hasText: '275,00' });
    await row.waitFor();
    assert.ok(await row.getByRole('button', { name: 'Voir' }).count() === 1, 'justificatif joint à la dépense');
    assert.ok(await page.locator('table.dt-table tbody tr').count() >= before, 'lignes ajoutées');
    // même facture rescannée, deux fois dans le même lot : doublons signalés et décochés d'office
    await page.getByRole('button', { name: 'Scanner un ticket ou une facture' }).click();
    const pdfBytes = Buffer.from(await pdf.save());
    await dlg.getByLabel('Choisir des tickets ou factures').setInputFiles([
      { name: 'facture-plombier.pdf', mimeType: 'application/pdf', buffer: pdfBytes },
      { name: 'facture-plombier-bis.pdf', mimeType: 'application/pdf', buffer: pdfBytes },
    ]);
    await items.nth(1).getByText('lu dans le PDF').waitFor();
    await items.nth(0).getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await items.nth(1).getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await items.nth(0).getByText('doublon possible').waitFor();
    await items.nth(1).getByText('en double dans le lot').waitFor();
    assert.equal(await items.nth(0).getByRole('checkbox').isChecked(), false, 'doublon déjà enregistré décoché');
    assert.equal(await items.nth(1).getByRole('checkbox').isChecked(), false, 'doublon du lot décoché');
    await dlg.getByText(/décochées d’office/).waitFor();
    assert.equal(await dlg.getByRole('button', { name: /^Créer 0 dépense/ }).isDisabled(), true);
    await items.nth(0).getByRole('checkbox').check(); // recochable s'il s'agit bien d'une autre dépense
    await dlg.getByRole('button', { name: /^Créer 1 dépense/ }).waitFor();
    await dlg.getByRole('button', { name: 'Annuler' }).click();
    await dlg.waitFor({ state: 'hidden' });
    // une dépense seule : le justificatif choisi préremplit la saisie
    await page.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    const one = page.locator('dialog[open]');
    await one.locator('#exp-file').setInputFiles({ name: 'facture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
    await page.getByText('Saisie préremplie depuis le justificatif').waitFor();
    assert.equal(await one.getByLabel('Fournisseur').inputValue(), 'Plomberie Martin SARL');
    assert.equal(await one.getByLabel('Date', { exact: true }).inputValue(), '2026-12-05');
    await one.getByRole('button', { name: 'Annuler' }).click();
  });

  await step('import d’un relevé collé depuis Excel : catégories, logement, anti-doublon', async () => {
    const T = (...c: string[]) => c.join('\t');
    const text = [
      T('Date', 'Libellé', 'Compte du mouvement', ' Montant(EUROS) ', 'Catégorie', 'Commentaires', 'Appartement'),
      T('27/04/2023', 'VIREMENT INSTANTANE A SYNDICAT 8 RUELLE 18672 Paiement charges ', 'Compte La banque postal', '-319,35 € ', 'Charges de copropriété (dont travaux)', '', 'Parking détenu'),
      T('13/06/2023', 'PRELEVEMENT DE SDC 8 PASSAGE RUE REF : 4921406', 'Compte La banque postal', '-535,43 € ', 'Charges de copropriété (dont travaux)', '', 'Parking détenu'),
      T('15/01/2024', 'VIREMENT INSTANTANE A O REAL', 'Compte La banque postal', '-335,33 € ', 'Charges de copropriété (dont travaux)', '', 'Parking détenu'),
      T('08/04/2024', 'VIREMENT INSTANTANE A O REAL Virement Charge T2 2024', 'Compte La banque postal', '-335,33 € ', 'Charges de copropriété (dont travaux)', '', 'Parking détenu'),
      T('05/05/2024', 'VIR LOYER MAI', 'Compte La banque postal', '850,00 € ', 'Loyer', '', 'Parking détenu'),
      T('15/10/2024', 'DGFIP TAXE FONCIERE', 'Compte La banque postal', '-900,00 € ', 'Taxe foncière ', '', 'Parking détenu'),
      T('20/11/2024', 'BRICO', 'Compte La banque postal', '-40,00 € ', 'Divers', '', 'Parking détenu'),
    ].join('\n');
    await page.goto(url + '#/depenses');
    await page.getByRole('button', { name: 'Importer un relevé (Excel, CSV)' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel(/collez les lignes/).fill(text);
    await dlg.getByRole('button', { name: 'Analyser le texte collé' }).click();
    await dlg.getByText('5 prête(s)').waitFor();
    await dlg.getByText('1 à compléter').waitFor();
    // loyer de 2024, avant le bail du parking : pas de recette dans Dépenses, bail à créer d'abord
    await dlg.getByText('1 à vérifier').waitFor();
    await dlg.getByText(/Aucun bail à cette date/).waitFor();
    await page.screenshot({ path: join(out, '21-import-depenses.png'), fullPage: true });
    await dlg.getByLabel('Catégorie ligne 8').selectOption('entretien');
    await dlg.getByRole('button', { name: 'Importer 6 ligne(s)' }).click();
    await page.getByText('6 ligne(s) importée(s)').waitFor();
    await page.getByLabel('Période').selectOption('annee:2024');
    await page.locator('tbody tr', { hasText: 'Taxe foncière' }).first().waitFor();
    assert.equal(await page.getByText('Recettes importées').count(), 0, 'aucune recette « Loyer » créée');
    // filtre par catégorie
    await page.locator('label.inline-select', { hasText: 'Catégorie' }).locator('select').selectOption('taxe_fonciere');
    assert.equal(await page.locator('table.dt-table tbody tr').count(), 1);
    await page.locator('label.inline-select', { hasText: 'Catégorie' }).locator('select').selectOption('');
    // camembert : un clic sur une part (ou sa légende) filtre la liste, un second clic retire le filtre
    const pie = page.locator('section.expense-pie');
    await pie.waitFor();
    const catSelect = page.locator('label.inline-select', { hasText: 'Catégorie' }).locator('select');
    const legend = pie.getByRole('button', { name: /^Taxe foncière/ });
    assert.match((await legend.innerText()).replace(/[\u202f\u00a0]/g, ' '), /900,00 €/);
    await legend.click();
    assert.equal(await catSelect.inputValue(), 'taxe_fonciere');
    assert.equal(await page.locator('table.dt-table tbody tr').count(), 1);
    assert.equal(await legend.getAttribute('aria-pressed'), 'true');
    await page.screenshot({ path: join(out, '21a-depenses-camembert.png'), fullPage: true });
    await legend.click();
    assert.equal(await catSelect.inputValue(), '');
    // première part : elle commence en haut de l'anneau
    const box = (await pie.locator('svg').boundingBox())!;
    const top = { x: box.x + box.width * 101 / 200, y: box.y + box.height * 20 / 200 };
    await page.mouse.move(top.x, top.y);
    await pie.locator('.viz-tooltip').waitFor();
    await page.mouse.click(top.x, top.y);
    assert.notEqual(await catSelect.inputValue(), '');
    await pie.getByRole('button', { name: 'Retirer le filtre' }).click();
    assert.equal(await catSelect.inputValue(), '');
    // réimport : rien n'est ajouté
    await page.getByRole('button', { name: 'Importer un relevé (Excel, CSV)' }).click();
    await dlg.getByLabel(/collez les lignes/).fill(text);
    await dlg.getByRole('button', { name: 'Analyser le texte collé' }).click();
    await dlg.getByText('6 déjà importée(s)').waitFor();
    assert.ok(await dlg.getByRole('button', { name: 'Importer 0 ligne(s)' }).isDisabled());
    await dlg.getByRole('button', { name: 'Fermer' }).first().click();
  });

  await step('loyers comptés une seule fois : relevé rapproché du bail, recette en double signalée puis nettoyée', async () => {
    const T = (...c: string[]) => c.join('\t');
    const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    const todayIso = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()));
    const [y, m] = todayIso.split('-').map(Number) as [number, number];
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-20`; // loin des paiements du jour : pas de rapprochement « déjà saisi » (fenêtre de quelques jours)
    // 645,50 € du jour : déjà saisi sur le bail (import de loyers) ; 700 € : autre montant le même mois ; mois suivant : paiement du bail
    const text = [
      T('Date', 'Libellé', 'Montant', 'Catégorie', 'Appartement'),
      T(fr(todayIso), 'VIR LOYER LEA MARTIN', '645,50', 'Loyer', 'Parking détenu'),
      T(fr(todayIso), 'VIR AUTRE', '700,00', 'Loyer', 'Parking détenu'),
      T(fr(next), 'VIR LOYER SUIVANT', '825,50', 'Loyer', 'Parking détenu'),
    ].join('\n');
    await page.goto(url + '#/depenses');
    await page.getByRole('button', { name: 'Importer un relevé (Excel, CSV)' }).click();
    let dlg = page.locator('dialog[open]');
    await dlg.getByLabel(/collez les lignes/).fill(text);
    await dlg.getByRole('button', { name: 'Analyser le texte collé' }).click();
    await dlg.getByText('1 loyer(s) déjà saisi(s) dans Loyers').waitFor();
    await dlg.getByText('dont 1 loyer(s) vers Loyers et paiements').waitFor();
    await dlg.getByText('1 à vérifier').waitFor();
    await dlg.getByText(/Déjà saisi dans Loyers \(paiement du /).waitFor();
    await dlg.getByText('Paiement du bail', { exact: true }).waitFor();
    await page.screenshot({ path: join(out, '21b-import-loyers-rapproches.png'), fullPage: true });
    await dlg.getByRole('button', { name: 'Fermer' }).first().click();
    // « Loyer » n'est plus proposé à la saisie d'une dépense
    await page.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    dlg = page.locator('dialog[open]');
    assert.equal(await dlg.getByLabel('Catégorie').locator('option[value="loyer"]').count(), 0);
    await dlg.getByRole('button', { name: 'Annuler' }).click();
    assert.equal(await page.locator('.quick-add select[aria-label="Catégorie"] option[value="loyer"]').count(), 0);
    // ancienne recette « Loyer » (données d'avant ce changement) en double d'un paiement du bail : affichée, non additionnée, puis nettoyée
    await injectLegacyRent(page, 'Parking détenu', todayIso, 645.5, 'VIR LOYER (ancien import)');
    await page.getByLabel('Période').selectOption(`annee:${y}`);
    const row = page.locator('table.dt-table tbody tr', { hasText: 'déjà dans les loyers' });
    await row.waitFor();
    assert.match((await page.locator('.figure', { hasText: 'Recettes importées' }).innerText()).replace(/[\u202f\u00a0]/g, ' '), /hors 645,50 € déjà dans les loyers/);
    const note = page.locator('.income-dup-note');
    assert.match(await note.innerText(), /^1 recette importée d’un relevé est aussi saisie en paiement sur le bail/);
    await note.getByRole('button', { name: 'Voir et nettoyer ces doublons' }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Recettes importées en double des loyers' }).waitFor();
    const box = dlg.getByRole('checkbox', { name: /Supprimer la recette du .*645,50/ });
    await box.waitFor();
    assert.ok(await box.isChecked(), `montant identique coché par défaut : ${(await dlg.locator('tbody').innerText()).replace(/\s+/g, ' ')}`);
    await page.screenshot({ path: join(out, '21c-nettoyage-recettes.png'), fullPage: true });
    await dlg.getByRole('button', { name: /^Supprimer 1 recette \(645,50/ }).click();
    await page.locator('dialog[open]').last().getByRole('button', { name: 'Supprimer', exact: true }).click();
    await page.getByText('1 recette en double supprimée.').waitFor();
    await note.waitFor({ state: 'detached' });
    await row.waitFor({ state: 'detached' });
  });

  await step('contrat de bail : points bloquants, aperçu, PDF et enregistrement partagé', async () => {
    await page.goto(leaseUrl);
    await page.getByRole('button', { name: 'Contrat de bail' }).click();
    await page.getByRole('heading', { name: 'Contrat de bail', exact: true }).waitFor();
    await page.getByRole('alert').filter({ hasText: 'À corriger avant d’éditer le contrat' }).getByText(/Adresse du logement incomplète/).waitFor();
    assert.ok(await page.getByRole('button', { name: 'Télécharger le PDF' }).isDisabled(), 'PDF bloqué tant que le contrat est incomplet');
    await page.getByLabel('Nom du bailleur').fill('Paul Bailleur');
    await page.getByLabel('Adresse du bailleur').fill('1 place Bellecour, 69002 Lyon');
    await page.getByRole('combobox', { name: 'Adresse' }).fill('12 rue de Par');
    await page.getByRole('option', { name: '12 Rue de Paris 93100 Montreuil' }).click();
    await page.getByLabel('Type de bail').selectOption({ label: 'Location meublée (résidence principale)' });
    assert.match(await page.getByLabel('Éléments de mobilier (un par ligne)').inputValue(), /Literie comprenant couette/, 'mobilier minimal proposé');
    await page.getByLabel('Surface habitable').fill('28');
    await page.getByLabel('Pièces principales').fill('1');
    await page.getByLabel('Période de construction').selectOption({ label: 'de 1975 à 1989' });
    await page.getByLabel('Dépenses d’énergie : estimation basse').fill('700');
    await page.getByLabel('Dépenses d’énergie : estimation haute').fill('1000');
    assert.equal(await page.getByRole('alert').filter({ hasText: 'À corriger avant d’éditer le contrat' }).count(), 0, 'plus de point bloquant');
    const preview = page.locator('.contract-preview');
    await preview.getByRole('heading', { name: 'Contrat de location – logement meublé' }).waitFor();
    for (const t of ['I. Désignation des parties', 'III. Date de prise d’effet et durée du contrat', 'Clause résolutoire', 'Mobilier', 'Annexes']) await preview.getByText(t).first().waitFor();
    await preview.getByText(/reconduit tacitement pour une durée d’un an/).waitFor();
    await page.screenshot({ path: join(out, '32-contrat-bail.png'), fullPage: true });
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger le PDF' }).click()]);
    assert.match(pdf.suggestedFilename(), /^bail-meuble-montreuil-\d{4}-\d{2}-01\.pdf$/);
    assert.equal((await readFile((await pdf.path())!)).subarray(0, 5).toString(), '%PDF-');
    await page.getByRole('button', { name: 'Enregistrer dans les documents' }).click();
    await page.getByText('Bail enregistré dans les documents et partagé avec le locataire.').waitFor();
    await page.goto(leaseUrl);
    await page.getByText('location meublée').first().waitFor();
    await page.getByRole('tab', { name: 'Documents' }).click();
    const docRow = page.locator('tbody tr', { hasText: 'Contrat de location – logement meublé' });
    await docRow.getByText('Partagé').waitFor();
  });

  await step('espace locataire : invitation, aperçu des quittances et documents, révocation', async () => {
    await page.goto(url + '#/locataires?onglet=locataires');
    const row = page.locator('tbody tr', { hasText: 'Léa Martin' }).first();
    await row.getByText('Non invité').waitFor();
    await row.getByLabel('Actions').click();
    await row.getByRole('menuitem', { name: 'Inviter à l’espace locataire' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Inviter' }).click();
    const sent = page.locator('dialog[open]');
    await sent.getByRole('heading', { name: 'Invitation préparée' }).waitFor();
    await sent.getByText(/aucun e-mail n’est envoyé/).waitFor();
    const link = await sent.locator('code').innerText();
    assert.match(link, /#\/espace-locataire\?code=[0-9A-F]{12}$/);
    await sent.getByRole('button', { name: 'Fermer' }).last().click();
    await row.getByText('Invitation envoyée').waitFor();
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).email_outbox.filter((o: { kind: string }) => o.kind === 'invitation_locataire').length);
    assert.equal(queued, 1, 'invitation placée en file (jamais envoyée en démonstration)');
    await row.getByLabel('Actions').click();
    await row.getByRole('menuitem', { name: 'Aperçu de l’espace locataire' }).click();
    await page.getByRole('heading', { name: 'Aperçu de l’espace locataire : Léa Martin' }).waitFor();
    const receipts = page.locator('section', { has: page.getByRole('heading', { name: /^Quittances et reçus/ }) });
    assert.ok(await receipts.locator('tbody tr').count() >= 2, 'quittance et reçu visibles');
    const docs = page.locator('section', { has: page.getByRole('heading', { name: /^Documents partagés/ }) });
    assert.equal(await docs.locator('tbody tr').count(), 1, 'seul le document partagé est visible');
    await docs.getByText('Contrat de location – logement meublé').waitFor();
    const [q] = await Promise.all([page.waitForEvent('download'), receipts.getByRole('button', { name: 'Télécharger (PDF)' }).first().click()]);
    assert.equal((await readFile((await q.path())!)).subarray(0, 5).toString(), '%PDF-');
    await page.screenshot({ path: join(out, '33-espace-locataire.png'), fullPage: true });
    await page.goto(url + '#/locataires?onglet=locataires');
    await row.getByLabel('Actions').click();
    await row.getByRole('menuitem', { name: 'Révoquer l’accès' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Révoquer' }).click();
    await row.getByText('Accès révoqué').waitFor();
    // lien d'invitation ouvert dans ce navigateur (mode démonstration : un seul compte)
    await page.goto(url + '#/espace-locataire?code=ABCDEF123456');
    await page.getByRole('heading', { name: 'Mon espace locataire' }).waitFor();
    await page.getByRole('alert').getByText(/Mode démonstration/).waitFor();
    await page.goto(url + '#/');
    await page.getByRole('heading', { name: /^Bonjour/ }).waitFor();
  });

  await step('attestation d’assurance : demande au locataire, dépôt par lien sans compte, rangée dans les documents du bail', async () => {
    await page.goto(url + '#/locataires?onglet=locataires');
    const row = page.locator('tbody tr', { hasText: 'Léa Martin' }).first();
    await row.getByText('Attestation à demander').waitFor();
    await row.getByLabel('Actions').click();
    await row.getByRole('menuitem', { name: 'Demander l’attestation d’assurance' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Envoyer la demande' }).click();
    const sent = page.locator('dialog[open]');
    await sent.getByRole('heading', { name: 'Demande d’attestation envoyée' }).waitFor();
    await sent.getByText(/aucun e-mail n’est envoyé/).waitFor();
    const link = await sent.locator('code').innerText();
    assert.match(link, /#\/assurance\?jeton=[0-9a-f]{64}$/);
    await sent.getByRole('button', { name: 'Fermer' }).last().click();
    await row.getByText('Attestation demandée').waitFor();
    // le locataire ouvre son lien, sans compte
    await page.goto(link);
    await page.getByRole('heading', { name: 'Votre attestation d’assurance habitation' }).waitFor();
    await page.getByText(/vous demande votre attestation d’assurance habitation/).waitFor();
    await page.getByRole('button', { name: 'Envoyer mon attestation' }).click();
    await page.getByText('Choisissez la photo ou le PDF de votre attestation.').waitFor();
    await page.locator('#insurance-file').setInputFiles({ name: 'attestation-maif.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% attestation\n%%EOF') });
    const year = new Date().getFullYear() + 1;
    await page.getByLabel('Valable jusqu’au (facultatif)').fill(`${year}-09-30`);
    await page.screenshot({ path: join(out, '33b-depot-attestation-assurance.png'), fullPage: true });
    await page.getByRole('button', { name: 'Envoyer mon attestation' }).click();
    await page.getByRole('heading', { name: 'Attestation envoyée' }).waitFor();
    // le bailleur la retrouve dans les documents du bail, avec le bien et le locataire
    await page.goto(url + '#/locataires?onglet=locataires');
    await page.reload();
    await page.locator('tbody tr', { hasText: 'Léa Martin' }).first().getByText('Attestation à jour').waitFor();
    const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).documents.find((d: { category: string }) => d.category === 'assurance'));
    assert.ok(doc?.lease_id && doc.property_id && doc.tenant_id, 'attestation rattachée au bail, au bien et au locataire');
    assert.equal(doc.title, `Attestation d’assurance habitation – Léa Martin (jusqu’au 30/09/${year})`);
    await page.goto(url + '#/baux/' + doc.lease_id);
    await page.getByRole('tab', { name: /^Locataires/ }).click();
    await page.getByText(`valable jusqu’au 30/09/${year}`).waitFor();
    await page.screenshot({ path: join(out, '33c-titulaires-attestation-assurance.png'), fullPage: true });
    await page.getByRole('tab', { name: 'Documents' }).click();
    await page.getByText(`Attestation d’assurance habitation – Léa Martin`).first().waitFor();
    // lien déjà utilisé : le locataire voit que c'est reçu
    await page.goto(link);
    await page.getByRole('heading', { name: 'Attestation déjà reçue' }).waitFor();
    await page.goto(url + '#/');
    await page.getByRole('heading', { name: /^Bonjour/ }).waitFor();
  });

  await step('loyers : tableau unique (une ligne par mois, réglé, reçu, écart, quittance), réédition de quittance, paiement modifié, suppression', async () => {
    await page.goto(url + '#/loyers');
    // tous les baux : un bandeau repliable par bail, plus de colonne « Bail »
    await page.getByLabel('Afficher').selectOption('toutes');
    assert.ok(await page.locator('tr.dt-group').count() >= 1, 'bandeaux par bail');
    assert.ok(!/\bBail\b/.test(await page.locator('table.dt-table thead').first().innerText()), 'colonne Bail remplacée par les bandeaux');
    const before = await page.locator('table.dt-table tbody tr:not(.dt-group)').count();
    await page.locator('tr.dt-group').first().getByRole('button', { name: 'Replier le groupe' }).click();
    assert.ok(await page.locator('table.dt-table tbody tr:not(.dt-group)').count() < before, 'groupe replié');
    await page.locator('tr.dt-group').first().getByRole('button', { name: 'Déplier le groupe' }).click();
    // « À traiter » : blocs Loyers impayés, À vérifier, Quittances à émettre
    await page.getByLabel('Afficher').selectOption('a_traiter');
    for (const t of await page.locator('tr.dt-group .dt-group-title').allInnerTexts()) assert.match(t, /^(Loyers impayés|À vérifier|Quittances à émettre) \(\d+\)$/);
    await page.getByText('Loyers impayés', { exact: true }).first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Modifier les paiements en grille' }).count(), 0, 'un seul bouton de grille');
    await page.getByLabel('Filtrer par bail').selectOption({ index: 1 });
    await page.getByLabel('Afficher').selectOption('toutes');
    // un seul tableau : plus d'onglets Échéances / Paiements / Quittances et reçus
    assert.equal(await page.getByRole('tab', { name: /^(Paiements|Quittances et reçus)/ }).count(), 0, 'onglets supprimés');
    const heads = (await page.locator('table.dt-table thead').first().innerText()).replace(/\s+/g, ' ');
    for (const h of ['Période', 'Dû', 'Réglé', 'Reste dû', 'Statut', 'Quittance']) assert.ok(heads.includes(h), `colonne ${h}`);
    for (const h of ['Loyer dû (HC)', 'Charges dues', 'Date de règlement']) assert.ok(!heads.includes(h), `colonne ${h} masquée par défaut`);
    assert.ok(await page.locator('table.dt-table tbody .amount-detail', { hasText: /loyer / }).count() >= 1, 'détail du dû sous le total');
    assert.equal(await page.getByRole('button', { name: /Mettre en cohérence|Répartir les paiements par mois/ }).count(), 0, 'commandes de remise en ordre supprimées');
    const rows = page.locator('table.dt-table tbody tr');
    const withQ = rows.filter({ has: page.getByRole('button', { name: /^Quittance Q-/ }) });
    assert.ok(await withQ.count() >= 1, 'quittances visibles dans les lignes des mois');
    const first = withQ.first();
    assert.ok(await first.locator('.pay-line').count() >= 1, 'paiements du mois sur la même ligne');
    const period = (await first.locator('td').nth(1).innerText()).trim();
    const row = () => rows.filter({ hasText: period }).first();
    const oldNumber = (await first.getByRole('button', { name: /^Quittance Q-/ }).innerText()).replace('Quittance ', '').trim();
    await first.getByLabel('Actions').click();
    await first.getByRole('menuitem', { name: `Modifier la quittance ${oldNumber}` }).click();
    let dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: `Modifier la quittance ${oldNumber}` }).waitFor();
    await dlg.getByLabel('Nom du bailleur').fill('Paul Bailleur-Martin');
    await dlg.getByRole('button', { name: 'Enregistrer la correction' }).click();
    await page.getByText(/Quittance modifiée : un nouveau numéro est attribué/).first().waitFor();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: /^Quittance Q-/ }).waitFor();
    assert.notEqual((await dlg.getByRole('heading').first().innerText()).trim(), `Quittance ${oldNumber}`, 'nouveau numéro');
    await dlg.getByRole('button', { name: 'Fermer' }).click();
    // l'ancien document reste visible dans la ligne, comme annulé
    const cancelled = row().getByRole('button', { name: /documents? annulés?/ });
    assert.match((await cancelled.getAttribute('title')) ?? '', new RegExp(`${oldNumber} : Remplacé par la quittance n° Q-`));
    // réédition avec les données actuelles
    const current = (await row().getByRole('button', { name: /^Quittance Q-/ }).innerText()).replace('Quittance ', '').trim();
    await row().getByLabel('Actions').click();
    await row().getByRole('menuitem', { name: `Rééditer la quittance ${current}` }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Rééditer' }).click();
    await page.getByText(/Quittance rééditée/).first().waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'Fermer' }).click();
    // suppression d'un reçu partiel
    const recuRow = rows.filter({ has: page.getByRole('button', { name: /^Reçu R-/ }) }).first();
    if (await recuRow.count()) {
      const n = (await recuRow.getByRole('button', { name: /^Reçu R-/ }).first().innerText()).replace('Reçu ', '').trim();
      await recuRow.getByLabel('Actions').click();
      await recuRow.getByRole('menuitem', { name: `Supprimer le reçu ${n}` }).click();
      dlg = page.locator('dialog[open]');
      await dlg.getByLabel('Motif de la suppression').fill('Doublon');
      await dlg.getByRole('button', { name: 'Supprimer le document' }).click();
      await page.getByText('Document supprimé (annulé).').first().waitFor();
    }
    // paiement : modification de la référence depuis la ligne de l'échéance
    await row().locator('.pay-line').first().getByRole('button', { name: /^\d{2}\/\d{2}\/\d{4} · / }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Modifier le paiement' }).waitFor();
    await dlg.getByLabel('Référence').fill('VIR-TEST-42');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText(/Paiement modifié/).first().waitFor();
    // libellé du virement : au survol (infobulle), plus en clair dans la colonne « Réglé »
    await page.locator('tbody tr').filter({ has: page.locator('.pay-note[title*="VIR-TEST-42"]') }).first().waitFor();
    assert.equal(await page.locator('tbody tr', { hasText: 'VIR-TEST-42' }).count(), 0, 'libellé non affiché en clair');
    // la recherche porte aussi sur les paiements et les documents
    await page.getByPlaceholder('Rechercher…').fill('VIR-TEST-42');
    const found = await rows.count();
    assert.ok(found >= 1 && found === await rows.filter({ has: page.locator('.pay-note[title*="VIR-TEST-42"]') }).count(), 'recherche sur la référence du paiement');
    await page.getByPlaceholder('Rechercher…').fill('');
    await page.screenshot({ path: join(out, '35-loyers-quittances.png'), fullPage: true });
  });

  await step('paiements et dépenses : doublons signalés, suppression multiple, modification en grille, quittance réémise', async () => {
    await page.goto(url + '#/loyers');
    await page.getByLabel('Filtrer par bail').selectOption({ index: 1 });
    await page.getByLabel('Afficher').selectOption('toutes');
    // doublon : même montant, même date qu'un paiement existant
    const link = ((await page.locator('.pay-line').first().getByRole('button', { name: /^\d{2}\/\d{2}\/\d{4} · / }).getAttribute('aria-label')) ?? '').replace(/[  ]/g, ' ');
    const full = page.locator('.pay-line').first().locator('.muted.small', { hasText: /^ sur / });
    const [dpart, apart] = link.split(' · ');
    const [d, m, y] = dpart!.trim().split('/');
    const amount = ((await full.count()) ? await full.innerText() : apart!).replace(/[^\d,]/g, '');
    await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
    let dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Bail').selectOption({ index: 1 });
    await dlg.getByLabel('Montant reçu').fill(amount);
    await dlg.getByLabel('Date de réception').fill(`${y}-${m}-${d}`);
    await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await dlg.getByText('Doublon probable.').waitFor();
    await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click();
    await page.getByText(/^Paiement enregistré sur/).first().waitFor();
    await page.getByText(/(semble|semblent) en double/).waitFor();
    await page.getByRole('button', { name: /Supprimer les doublons/ }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: /Supprimer le paiement|Supprimer \d+ paiements/ }).waitFor();
    await dlg.getByRole('button', { name: 'Supprimer' }).click();
    await page.getByText(/paiements? supprimés?\./i).first().waitFor();
    assert.equal(await page.getByText(/semble en double|semblent en double/).count(), 0, 'plus de doublon');
    // bouton Supprimer visible sur chaque paiement
    assert.ok(await page.locator('.pay-line').getByRole('button', { name: /^Supprimer le paiement du / }).count() > 0, 'suppression directe par paiement');
    // modification des paiements en grille
    await page.getByRole('button', { name: 'Modifier en grille' }).click();
    await page.getByRole('button', { name: 'Par paiement' }).click();
    const ref = page.getByLabel(/^Référence – paiement du /).first();
    await ref.fill('GRILLE-01');
    await page.getByRole('button', { name: 'Enregistrer (1)' }).click();
    await page.getByText(/1 paiement modifié/).first().waitFor();
    await page.getByRole('button', { name: 'Fermer la grille' }).click().catch(() => undefined);
    await page.locator('tbody tr').filter({ has: page.locator('.pay-note[title*="GRILLE-01"]') }).first().waitFor();
    // une quittance supprimée se réémet depuis la ligne du mois, toujours réglé
    const qRow = page.locator('table.dt-table tbody tr').filter({ has: page.getByRole('button', { name: /^Quittance Q-/ }) }).first();
    const qn = (await qRow.getByRole('button', { name: /^Quittance Q-/ }).innerText()).replace('Quittance ', '').trim();
    const qPeriod = (await qRow.locator('td').nth(1).innerText()).split('\n')[0]!.trim();
    await qRow.getByLabel('Actions').click();
    await qRow.getByRole('menuitem', { name: `Supprimer la quittance ${qn}` }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Motif de la suppression').fill('Test de réémission');
    await dlg.getByRole('button', { name: 'Supprimer le document' }).click();
    await page.getByText('Document supprimé (annulé).').first().waitFor();
    const again = page.locator('table.dt-table tbody tr').filter({ hasText: qPeriod }).first();
    await again.getByRole('button', { name: 'Émettre la quittance' }).click();
    await page.locator('dialog[open]').getByRole('heading', { name: /^Quittance Q-/ }).waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'Fermer' }).click();
    // lignes en grille : toutes les colonnes ; une ligne quittancée reste modifiable
    await page.getByLabel('Afficher').selectOption('toutes');
    await page.getByRole('button', { name: 'Modifier en grille' }).click();
    const gridHeads = (await page.locator('.grid-table thead').innerText()).replace(/\s+/g, ' ');
    for (const h of ['Période', 'Échéance', 'Loyer dû (HC)', 'Charges dues', 'Autre somme due', 'Total dû', 'Réglé', 'Date de règlement', 'Reçu', 'Écart', 'Statut', 'Quittance']) assert.ok(gridHeads.includes(h), `grille : colonne ${h}`);
    // une ligne quittancée reste modifiable : sa quittance est annulée puis réémise
    const qGridRow = page.locator('.grid-table tbody tr', { hasText: /Quittance Q-/ }).first();
    await qGridRow.waitFor();
    const due = qGridRow.locator('input[aria-label^="Échéance – "]');
    const dueValue = await due.inputValue();
    await due.fill(`${dueValue.slice(0, 8)}${dueValue.slice(8) === '02' ? '03' : '02'}`);
    await page.getByRole('button', { name: 'Enregistrer (1)' }).click();
    await page.getByText(/^1 ligne modifiée\. \d+ documents? annulés?, \d+ réémis avec un nouveau numéro\./).first().waitFor();
    if (!(await page.locator('.grid-table').count())) await page.getByRole('button', { name: 'Modifier en grille' }).click();
    // autre somme due saisie dans la grille, puis retirée (0)
    for (const v of ['15', '0']) {
      const cell = page.getByLabel(/^Autre somme due – /).last();
      const rowName = ((await cell.getAttribute('aria-label')) ?? '').replace('Autre somme due – ', '');
      await cell.fill(v);
      await page.getByRole('button', { name: 'Enregistrer (1)' }).click();
      await page.getByText('1 ligne modifiée.').first().waitFor();
      if (v === '15') {
        await page.getByRole('button', { name: 'Fermer la grille' }).click().catch(() => undefined);
        assert.ok(await page.locator('table.dt-table tbody tr', { hasText: 'Autre somme due' }).count() >= 1, `somme ajoutée sur ${rowName}`);
        await page.getByRole('button', { name: 'Modifier en grille' }).click();
      }
    }
    await page.getByRole('button', { name: 'Fermer la grille' }).click({ timeout: 3000 }).catch(() => undefined);
    await page.screenshot({ path: join(out, '36-paiements-grille.png'), fullPage: true });

    // dépenses : doublon à l'ajout rapide, suppression des doublons, grille
    await page.goto(url + '#/depenses');
    await page.getByLabel('Période').selectOption('');
    const quick = page.getByRole('form', { name: 'Ajout rapide d’une dépense' });
    const add = async () => {
      await quick.getByLabel('Date').fill('2026-02-03');
      await quick.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
      await quick.getByLabel('Catégorie').selectOption('entretien');
      await quick.getByLabel('Libellé').fill('Nettoyage portail');
      await quick.getByLabel('Montant').fill('45');
    };
    await add();
    await quick.getByRole('button', { name: '+ Ajouter' }).click();
    await page.getByText('Ligne ajoutée.').first().waitFor();
    await add();
    await quick.getByRole('button', { name: '+ Ajouter' }).click();
    await page.getByText('Doublon probable.').waitFor();
    await quick.getByRole('button', { name: 'Ajouter quand même' }).click();
    await page.getByText(/semble en double/).waitFor();
    await page.getByRole('button', { name: /Supprimer les doublons/ }).click();
    await page.locator('table.dt-table tbody tr', { hasText: '45,00' }).first().waitFor();
    assert.equal(await page.locator('table.dt-table tbody tr', { hasText: '45,00' }).count(), 1, 'un seul exemplaire conservé');
    await page.getByRole('button', { name: 'Modifier en grille' }).click();
    const lab = page.getByLabel(/^Libellé – dépense du 03\/02\/2026/);
    await lab.fill('Nettoyage du portail (grille)');
    await lab.press('Enter');
    await page.getByRole('button', { name: 'Enregistrer (1)' }).click();
    await page.getByText('1 ligne modifiée.').first().waitFor();
    await page.getByLabel('Afficher').selectOption('');
    await page.getByLabel('Rechercher dans le tableau').fill('portail (grille)');
    await page.locator('table.dt-table tbody tr', { hasText: '45,00' }).waitFor();
    await page.getByLabel('Rechercher dans le tableau').fill('');
  });

  await step('lignes : modifier le montant, aligner sur le payé, annuler le paiement, annuler puis réactiver', async () => {
    await page.goto(leaseUrl);
    await page.getByRole('tab', { name: /^Loyers et paiements/ }).click();
    const rows = page.locator('table.dt-table tbody tr');
    const paidRow = rows.filter({ has: page.locator('.status', { hasText: /^Réglé$/ }) }).filter({ hasNotText: 'Rappel' }).first();
    const period = (await paidRow.locator('td:not(.dt-check)').first().innerText()).split('\n')[0]!.trim();
    const row = () => rows.filter({ hasText: period }).first();
    // montant relevé : la quittance est annulée, le reste dû est reporté sur le mois suivant
    await row().getByRole('button', { name: 'Modifier', exact: true }).click();
    let dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: `Modifier la ligne de ${period}` }).waitFor();
    const charges = dlg.getByLabel('Charges', { exact: true });
    const before = Number((await charges.inputValue()).replace(/\s/g, '').replace(',', '.'));
    await charges.fill(String(before + 10).replace('.', ','));
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText(new RegExp(`Ligne de ${period} modifiée`)).first().waitFor();
    await row().locator('.status', { hasText: /^Partiel reporté$/ }).waitFor();
    // le paiement fait foi : la ligne est ramenée au montant payé, le report disparaît
    await row().getByRole('button', { name: 'Modifier', exact: true }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('button', { name: /^Aligner sur le montant payé/ }).click();
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await row().locator('.status', { hasText: /^Réglé$/ }).waitFor();
    // annuler le paiement : le mois redevient dû
    await row().getByRole('button', { name: 'Annuler le paiement' }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByText(/Le mois redevient dû/).waitFor();
    await dlg.getByRole('button', { name: 'Annuler le paiement' }).click();
    await page.getByText(/Le mois est de nouveau dû/).first().waitFor();
    assert.equal(await row().getByRole('button', { name: 'Annuler le paiement' }).count(), 0);
    // annuler la ligne, puis la réactiver
    await row().getByRole('button', { name: 'Annuler', exact: true }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Motif d’annulation').fill('Test réactivation');
    await dlg.getByRole('button', { name: 'Annuler la ligne' }).click();
    await page.getByText('Annulé : Test réactivation').first().waitFor();
    await row().getByRole('button', { name: 'Réactiver' }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Réactiver la ligne' }).waitFor();
    await dlg.getByRole('button', { name: 'Réactiver' }).click();
    await page.getByText(/réactivée : elle est de nouveau due/).first().waitFor();
    assert.equal(await page.getByText('Annulé : Test réactivation').count(), 0);
    // paiement reçu pour ce mois, saisi plus tard depuis sa ligne
    await row().getByRole('button', { name: /^(Paiement reçu|Enregistrer un paiement)$/ }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('button', { name: /^(Confirmer le paiement|Enregistrer le paiement)$/ }).click();
    // même montant que le paiement annulé de ce mois : doublon signalé, enregistré quand même
    await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 3000 }).catch(() => undefined);
    await row().locator('.status', { hasText: /^Réglé$/ }).waitFor();
    // depuis Loyers et paiements : menu d'actions de la ligne et filtre « Annulés »
    await page.goto(url + '#/loyers');
    await page.getByLabel('Afficher').selectOption('toutes');
    await page.locator('table.dt-table tbody tr:not(.dt-group)').first().getByLabel('Actions').click();
    await page.getByRole('menuitem', { name: 'Modifier la ligne' }).first().waitFor();
    await page.keyboard.press('Escape');
    // menu regroupé : 6 vues, les annulés seulement avec « Tous » et la case dédiée
    const views = await page.getByLabel('Afficher').locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
    assert.deepEqual(views, ['a_traiter', 'reste_du', 'reglee', 'a_venir', 'anomalies', 'toutes']);
    await page.getByLabel('Inclure les annulés').check();
    await page.screenshot({ path: join(out, '38-echeances-actions.png'), fullPage: true });
    await page.getByLabel('Afficher').selectOption('reste_du');
    await page.getByLabel('Afficher').selectOption('anomalies');
    await page.getByLabel('Afficher').selectOption('a_traiter');
  });

  await step('excédent : autre somme due, trop-perçu à qualifier puis reporté en avance', async () => {
    await page.goto(leaseUrl);
    await page.getByRole('tab', { name: /^Loyers et paiements/ }).click();
    // 50 € de plus sur le mois réglé : qualifiés en autre somme due
    await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
    let dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Montant reçu').fill('50');
    await dlg.getByLabel('Mois concerné').selectOption(months[0]);
    await dlg.getByLabel(/^Nature de l’excédent/).selectOption('autre');
    await dlg.getByLabel('Libellé de la somme due').fill('Remplacement badge');
    await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 2000 }).catch(() => undefined);
    await page.getByText(/^Paiement enregistré sur/).first().waitFor();
    const row = rowOf(months[0]);
    await row.getByText(/Remplacement badge/).first().waitFor();
    await row.locator('.status', { hasText: /^Réglé$/ }).waitFor();
    // 30 € de plus, laissés « à qualifier plus tard » : l'écart est signalé
    await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
    dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Montant reçu').fill('30');
    await dlg.getByLabel('Mois concerné').selectOption(months[0]);
    await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await dlg.getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 2000 }).catch(() => undefined);
    await row.getByText('à qualifier').waitFor();
    assert.match((await row.innerText()).replace(/[  ]/g, ' '), /\+30,00 €/, 'écart positif sur la ligne');
    await row.getByRole('button', { name: 'Qualifier l’écart' }).click();
    dlg = page.locator('dialog[open]');
    await dlg.getByLabel(/^Nature de l’excédent/).selectOption('trop_percu');
    await dlg.getByRole('checkbox', { name: 'Reporter en avance sur le mois suivant' }).check();
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Trop-perçu reporté en avance sur le mois suivant.').first().waitFor();
    await row.getByText(new RegExp(`30,00[\s\u202f\u00a0]€ en avance sur ${mm(months[1])}`)).waitFor();
    await page.screenshot({ path: join(out, '39-excedent-avance.png'), fullPage: true });
  });

  await step('déclaration fiscale : 2044 au réel et cases de la 2042', async () => {
    // loyer de 2024 encaissé avant le bail (ancienne recette « Loyer » de Dépenses, toujours comptée)
    await injectLegacyRent(page, 'Parking détenu', '2024-05-05', 850, 'VIR LOYER MAI');
    await page.goto(url + '#/declaration');
    const tab = (n: string) => page.getByRole('tab', { name: new RegExp(n) }).click();
    await page.getByLabel('Année des revenus').selectOption('2024');
    await tab('Vérifier');
    await page.getByRole('heading', { name: 'Points à vérifier' }).waitFor();
    await page.getByLabel('Régime de Parking détenu').selectOption('reel_foncier');
    await tab('Justificatifs');
    const table = page.locator('table.tax-2044');
    await table.waitFor();
    const row = async (code: string) => (await table.locator('tbody tr').filter({ has: page.getByRole('cell', { name: code, exact: true }) }).innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(await row('229'), /670,66 €/, 'provisions de copropriété payées en 2024');
    assert.match(await row('227'), /900,00 €/);
    assert.match(await row('224'), /40,00 €/);
    assert.match(await row('211'), /803,15 €/, 'loyer importé, hors provision (850 × 780 / 825,50)');
    // carte « Ce que vous devez faire » : case de la 2042 à recopier
    const todo = page.getByRole('region', { name: /Ce que vous devez faire en 2025/ });
    await todo.getByText(/Case 4B[ABC]/).first().waitFor();
    await tab('Mes saisies');
    await page.getByLabel('Ligne 230 : régularisation N−1').fill('100');
    await page.getByRole('button', { name: 'Enregistrer les saisies' }).first().click();
    await page.getByText('Saisies enregistrées.').waitFor();
    await tab('Justificatifs');
    assert.match(await row('230'), /100,00 €/);
    // où déclarer : espace particulier, 2044 puis 2042
    await tab('Déclarer');
    const guide = page.locator('section', { has: page.getByRole('heading', { name: 'Où et comment déclarer sur impots.gouv.fr (2025)' }) });
    await guide.getByText('Location nue au réel : 2044').waitFor();
    await guide.getByText('Espace particulier').first().waitFor();
    await guide.getByText(/Cochez la rubrique « Revenus fonciers », puis « Déclaration 2044 »/).waitFor();
    // récapitulatif du résultat (2044) : pas d'amortissement en location nue, donc pas de colonne
    await tab('Mes chiffres');
    const recap = page.locator('.tax-recap', { has: page.getByRole('heading', { name: 'Résultat par bien' }) }).first();
    await recap.waitFor();
    const heads = await recap.locator('thead th').allInnerTexts();
    assert.deepEqual(heads, ['Bien', 'Recettes', 'Charges', 'Intérêts d’emprunt', 'Résultat']);
    await recap.locator('tfoot', { hasText: 'Total global' }).waitFor();
    await recap.getByText('Résultat avant imputation des déficits antérieurs').waitFor();
    await page.screenshot({ path: join(out, '22-declaration-fiscale.png'), fullPage: true });
    const [dossier] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Dossier PDF' }).click()]);
    assert.equal(dossier.suggestedFilename(), 'immo-zen-dossier-declaration-2024.pdf');
    assert.equal((await readFile((await dossier.path())!)).subarray(0, 5).toString(), '%PDF-');
    await page.getByRole('heading', { name: 'Évolution par rapport à 2023' }).waitFor();
    // location meublée au réel : liasse 2031 / 2033 dans l'espace professionnel
    await tab('Vérifier');
    await page.getByLabel('Régime de Parking détenu').selectOption('reel_bic');
    await tab('Justificatifs');
    const liasse = page.locator('table.tax-2033');
    await liasse.waitFor();
    assert.match((await liasse.innerText()).replace(/[\u202f\u00a0]/g, ' '), /218[\s\S]*242[\s\S]*254[\s\S]*310/);
    // LMNP : récapitulatif avec amortissement, suivi des excédents reportables, détail des immobilisations
    // bien acheté cette année (date par défaut) : amortissement à partir de l'année en cours
    const yearSel = page.getByLabel('Année des revenus');
    await yearSel.selectOption(String(new Date().getFullYear()));
    await tab('Mes saisies');
    const baseInput = page.getByLabel('Valeur amortissable');
    await baseInput.fill('100000');
    await baseInput.press('Tab');
    await tab('Mes chiffres');
    const recapLmnp = page.locator('section', { has: page.getByRole('heading', { name: 'Location meublée au réel (LMNP)' }) }).locator('.tax-recap', { has: page.getByRole('heading', { name: 'Résultat par bien' }) });
    await recapLmnp.locator('thead th', { hasText: 'Amortissement' }).waitFor({ timeout: 5000 }).catch(async () => {
      throw new Error(`récapitulatif sans amortissement : ${(await recapLmnp.innerText()).slice(0, 400)} | ${(await page.locator('details.tax-lmnp').innerText()).slice(0, 600)}`);
    });
    await recapLmnp.getByText(/Stock d’amortissements reportables au 31 décembre/).waitFor();
    const suivi = page.locator('.tax-recap', { has: page.getByRole('heading', { name: 'Suivi des amortissements excédentaires reportables par bien' }) });
    await suivi.locator('tfoot', { hasText: 'Total suivi' }).waitFor();
    // reprise de la liasse de l'an dernier (PDF decla.fr reconstitué) : vérification, rapprochement, stock repris
    {
      const { PDFDocument, StandardFonts } = await import('pdf-lib');
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      let pg = doc.addPage([600, 842]), y = 820;
      for (const line of DECLA_2025) {
        if (y < 30) { pg = doc.addPage([600, 842]); y = 820; }
        for (const t of line) {
          const text = [...t.text].filter((c) => { try { font.encodeText(c); return true; } catch { return false; } }).join('');
          if (text.trim()) pg.drawText(text, { x: (t.x ?? 0) - font.widthOfTextAtSize(text, 6), y, size: 6, font });
        }
        y -= 11;
      }
      await page.getByRole('button', { name: 'Reprendre la liasse de l’an dernier' }).click();
      const dlg = page.getByRole('dialog', { name: 'Reprendre la liasse de l’an dernier' });
      await dlg.getByLabel('Liasse fiscale (PDF)').setInputFiles({ name: 'liasse-lmnp-2025.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
      await dlg.getByText(/Liasse 2025 lue dans « liasse-lmnp-2025.pdf » \(decla\.fr\), 3 bien\(s\)/).waitFor();
      assert.equal(await dlg.getByLabel('Stock d’amortissements reportables au 31/12 (liasse)').inputValue(), '28939');
      assert.equal(await dlg.getByLabel('Stock au 31/12/2025 de 12 pas des Lilas 75018 Paris 18').inputValue(), '16007');
      await dlg.getByText(/Terrain \(31\/03\/23\)/).first().waitFor({ state: 'attached' });
      assert.equal(await dlg.getByLabel('Bien Immo-Zen pour 12 pas des Lilas 75018 Paris 18').inputValue(), '', 'adresse différente : pas de rapprochement automatique');
      await dlg.getByLabel('Bien Immo-Zen pour 12 pas des Lilas 75018 Paris 18').selectOption({ label: 'Parking détenu' });
      // décomposition proposée pour un bien qui n'en a pas ; décochée ici (la suite du test garde le coût global)
      await dlg.locator('details', { hasText: '12 pas des Lilas' }).locator('summary').click();
      await dlg.getByLabel(/Compléter « Parking détenu » dans Mes biens/).uncheck();
      await dlg.getByLabel(/Reprendre aussi le stock d’ouverture 2025/).uncheck();
      await dlg.getByLabel(/Enregistrer les montants de la liasse 2025/).uncheck();
      await page.screenshot({ path: join(out, '34c-reprise-liasse.png'), fullPage: true });
      await dlg.getByRole('button', { name: 'Valider et reprendre ces valeurs' }).click();
      await dlg.waitFor({ state: 'detached' });
      assert.equal(await yearSel.inputValue(), '2026');
      await page.getByText('Stocks d’amortissements reportables au 1er janvier 2026 repris de la liasse 2025 déposée.').waitFor();
      assert.match((await suivi.innerText()).replace(/[\u202f\u00a0]/g, ' '), /16 007,00/);
      await page.locator('.lmnp-cap').getByRole('heading', { name: /plafond LMNP/ }).waitFor();
      // retour à l'année en cours, stock repris retiré pour la suite
      await tab('Mes saisies');
      const reprise = page.getByLabel('Stock d’amortissements reportables au 1er janvier 2026');
      await reprise.fill('');
      await reprise.press('Tab');
      await yearSel.selectOption(String(new Date().getFullYear()));
      await tab('Mes chiffres');
    }
    // comparaison avec la déclaration déposée
    await page.getByText('Comparer avec la déclaration déposée').click();
    await page.getByLabel('Recettes déclaré').fill('1');
    await page.waitForFunction(() => /€/.test(document.querySelector('.tax-filed tbody tr td:last-child')?.textContent ?? ''));
    await page.getByLabel('Recettes déclaré').fill('');
    await tab('Justificatifs');
    const immo = page.locator('.tax-recap', { has: page.getByRole('heading', { name: 'Détail des immobilisations' }) });
    await immo.getByText(/^Terrain/).first().waitFor();
    await immo.getByText(/^Bâti/).first().waitFor();
    // reprise du stock d'une liasse déposée ailleurs
    await tab('Mes saisies');
    const stockInput = page.getByLabel(/Stock d’amortissements reportables au 1er janvier/);
    await stockInput.fill('1234');
    await tab('Mes chiffres');
    await suivi.getByText('repris de la liasse').waitFor();
    await page.screenshot({ path: join(out, '34b-declaration-recap-lmnp.png'), fullPage: true });
    // liasse LMNP en PDF (document de travail)
    await tab('Justificatifs');
    const [liassePdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Liasse PDF' }).click()]);
    assert.equal(liassePdf.suggestedFilename(), `immo-zen-liasse-lmnp-${new Date().getFullYear()}.pdf`);
    const liasseBytes = await readFile((await liassePdf.path())!);
    assert.equal(liasseBytes.subarray(0, 5).toString(), '%PDF-');
    await writeFile(join(out, 'liasse-lmnp.pdf'), liasseBytes);
    // imprimés officiels joints (2031-SD page 1, 2033-SD A à G) : la liasse compte au moins 8 pages de formulaires
    const { PDFDocument } = await import('pdf-lib');
    const liasseDoc = await PDFDocument.load(liasseBytes);
    assert.ok(liasseDoc.getPageCount() >= 11, `${liasseDoc.getPageCount()} pages`);
    await tab('Mes saisies');
    await stockInput.fill('');
    await baseInput.fill('');
    await baseInput.press('Tab');
    await yearSel.selectOption('2024');
    await tab('Justificatifs');
    await liasse.waitFor();
    // relecture du bilan 2033-A : origine des lignes, équilibre, correction motivée et conservée
    const bilan = page.getByRole('region', { name: 'Relecture du bilan 2033-A' });
    await bilan.getByRole('heading', { name: 'Bilan simplifié au 31/12/2024 (2033-A)' }).waitFor();
    await bilan.getByText(/Actif = passif = /).waitFor();
    await bilan.locator('caption', { hasText: 'Actif' }).waitFor();
    await bilan.getByText('Convention', { exact: true }).first().waitFor();
    await bilan.getByRole('button', { name: 'Ajouter la correction' }).click();
    await bilan.getByText('Motif requis').waitFor();
    await bilan.getByLabel('Ligne').selectOption('payables');
    await bilan.getByLabel('Montant retenu').fill('120');
    await bilan.getByLabel(/^Motif/).fill('Facture du syndic reçue en janvier');
    await bilan.getByRole('button', { name: 'Ajouter la correction' }).click();
    const hist = bilan.locator('table.bilan-history');
    await hist.getByText('En vigueur').waitFor();
    await bilan.locator('table.bilan-table').getByText('Corrigé', { exact: true }).waitFor();
    await bilan.getByText(/Actif = passif = /).waitFor();
    await page.screenshot({ path: join(out, '45-bilan-2033a.png'), fullPage: true });
    await hist.getByRole('button', { name: 'Annuler' }).click();
    await hist.getByText(/^Annulée le /).waitFor();
    assert.equal(await hist.locator('tbody tr').count(), 1, 'correction annulée conservée dans l’historique');
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      // écran du bilan à 390 px : rien ne dépasse, hors tableaux à défilement propre
      const wide = await bilan.evaluate((root) => [root, ...root.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
        .filter((e) => !e.parentElement?.closest('.dt-scroll')).slice(0, 5).map((e) => `${e.tagName}.${(e as HTMLElement).className} ${Math.round(e.getBoundingClientRect().right)}px`));
      await bilan.screenshot({ path: join(out, '46-bilan-2033a-mobile.png') });
      assert.deepEqual(wide, [], `bilan 2033-A trop large à 390 px : ${wide.join(' | ')}`);
    } finally {
      await page.setViewportSize({ width: 1360, height: 900 });
    }
    await tab('Déclarer');
    await guide.getByText('Location meublée au réel (LMNP) : liasse 2031 et 2033').waitFor();
    await guide.getByText('Espace professionnel').first().waitFor();
    await guide.getByText(/tuile « Résultat »/).first().waitFor();
    await page.screenshot({ path: join(out, '34-declaration-lmnp.png'), fullPage: true });
    // service fermé aux abonnés : bouton et page masqués tant que l'aperçu n'est pas activé
    assert.equal(await page.getByRole('button', { name: 'Télétransmettre la liasse' }).count(), 0, 'bouton masqué avant ouverture');
    // aperçu activé pour l'étape « télétransmission » (pris en compte au prochain affichage de la page)
    await page.evaluate(() => localStorage.setItem('iz-tdfc-preview', '1'));
    // micro-BIC : case selon la nature du meublé
    await tab('Vérifier');
    await page.getByLabel('Régime de Parking détenu').selectOption('micro_bic');
    await page.getByText(/Case 5ND/).first().waitFor();
    await tab('Mes saisies');
    const kind = page.locator('section', { has: page.getByRole('heading', { name: /^Parking détenu/ }) }).getByLabel('Nature de la location');
    await kind.selectOption('tourisme_classe');
    await page.getByText(/Case 5NG/).first().waitFor();
    await kind.selectOption('longue_duree');
    await tab('Vérifier');
    await page.getByLabel('Régime de Parking détenu').selectOption('reel_foncier');
    await page.getByRole('button', { name: 'Enregistrer les saisies' }).first().click();
    await page.getByText('Saisies enregistrées.').last().waitFor();
  });

  await step('télétransmission : identité fiscale, mandat, vérification, préparation', async () => {
    // le bien de test passe en LMNP au réel le temps de l'étape
    // dernière campagne intégrée : en début d'année, le cahier des charges de la campagne qui s'ouvre n'est pas encore publié
    const lastYear = String(Math.min(Number(new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 4)), Math.max(...Object.keys(TDFC_CAMPAIGNS).map(Number))) - 1);
    const setRegime = async (regime: string) => {
      await page.goto(url + '#/declaration');
      await page.getByLabel('Année des revenus').selectOption(lastYear);
      await page.getByRole('tab', { name: /Vérifier/ }).click();
      // le régime est enregistré sur le bien dès qu'il est choisi
      await page.getByLabel('Régime de Parking détenu').selectOption(regime);
      await page.waitForFunction((r) => (document.querySelector('select[aria-label="Régime de Parking détenu"]') as HTMLSelectElement | null)?.value === r, regime);
      await page.waitForTimeout(500);
    };
    // une recette et une charge de l'année, pour que le bien figure dans la déclaration
    const addLine = async (category: string, label: string, amount: string) => {
      const quick = page.getByRole('form', { name: 'Ajout rapide d’une dépense' });
      await quick.getByLabel('Date').fill(`${lastYear}-06-15`);
      await quick.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
      await quick.getByLabel('Catégorie').selectOption(category);
      await quick.getByLabel('Libellé').fill(label);
      await quick.getByLabel('Montant').fill(amount);
      await quick.getByRole('button', { name: '+ Ajouter' }).click();
      // après le 15 juin, l'année précédente est déclarée : l'application demande si la dépense y figurait
      if (new Date().toISOString().slice(0, 10) > `${Number(lastYear) + 1}-06-15`) {
        await page.getByLabel(/Oui, déjà dans la déclaration/).check();
        await quick.getByRole('button', { name: '+ Ajouter' }).click();
      }
      await page.getByText('Ligne ajoutée.').last().waitFor();
    };
    await page.goto(url + '#/depenses');
    await injectLegacyRent(page, 'Parking détenu', `${lastYear}-06-15`, 6000, 'Loyers TDFC e2e');
    await addLine('assurance', 'PNO TDFC e2e', '120');
    await setRegime('reel_bic');
    await page.getByRole('tab', { name: /Déclarer/ }).click();
    await page.getByRole('button', { name: 'Télétransmettre la liasse' }).click();
    await page.getByRole('heading', { name: 'Télétransmission de la liasse' }).waitFor();
    await page.getByLabel('Revenus de l’année').selectOption(lastYear);
    for (const t of ['Identité fiscale', 'Mandat de télétransmission', 'Vérification de la déclaration', 'Préparation et signature']) await page.getByRole('heading', { name: new RegExp(t) }).waitFor();
    const prepareBtn = page.getByRole('button', { name: 'Préparer et signer la déclaration' });
    assert.ok(await prepareBtn.isDisabled(), 'préparation fermée tant que les étapes ne sont pas faites');
    assert.ok(await page.getByRole('button', { name: /^Vérifier ma déclaration/ }).isDisabled(), 'vérification après l’identité fiscale');
    // identité fiscale : contrôles puis enregistrement
    await page.getByLabel('SIREN *').fill('123456789');
    await page.getByLabel('Nom et prénom *').fill('MONSIEUR 01');
    await page.getByRole('button', { name: 'Enregistrer l’identité fiscale' }).click();
    await page.getByText('SIREN invalide (clé de contrôle).').waitFor();
    await page.getByText('Adresse requise.').first().waitFor();
    await page.getByLabel('SIREN *').fill('079555934');
    await page.getByLabel('Adresse de l’activité *').fill('252 RUE ALPHANUMERIQUE');
    await page.getByLabel('Code postal *', { exact: true }).fill('44001');
    await page.getByLabel('Ville *', { exact: true }).fill('NANTES');
    await page.getByRole('button', { name: 'Enregistrer l’identité fiscale' }).click();
    await page.getByText('Identité fiscale enregistrée.').last().waitFor();
    await page.locator('.autosave', { hasText: /Enregistré/ }).first().waitFor();
    // mandat : acceptation obligatoire, signature horodatée, révocation conservée
    const signBtn = page.getByRole('button', { name: 'Signer le mandat' });
    assert.ok(await signBtn.isDisabled(), 'signature après acceptation');
    await page.getByLabel('J’ai lu le mandat et je l’accepte').check();
    await signBtn.click();
    await page.getByText(/^Signé le /).waitFor();
    // vérification : la déclaration est recalculée, rien n'est transmis
    await page.getByRole('button', { name: /^Vérifier ma déclaration/ }).click();
    const result = page.getByLabel('Résultat de la vérification');
    await result.getByRole('heading', { name: 'Points à vérifier' }).waitFor();
    await result.getByText('Données qui seront transmises').waitFor();
    await result.getByText('Résultat fiscal', { exact: true }).waitFor();
    await result.getByText(/n’a pas encore terminé son habilitation/).waitFor();
    await result.getByText('2033-A – Bilan simplifié').click();
    await result.locator('td', { hasText: 'Total général du passif' }).waitFor();
    if (await prepareBtn.isEnabled()) {
      await prepareBtn.click();
      await page.getByText(/Mode démonstration : la préparation signée/).waitFor();
    } else {
      // un point bloquant propre à la déclaration de test : la préparation reste fermée
      await result.locator('li.bad').first().waitFor();
    }
    await page.screenshot({ path: join(out, '47-teletransmission.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      const wide = await page.locator('.tdfc-page').evaluate((root) => [root, ...root.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
        .filter((e) => !e.parentElement?.closest('.dt-scroll')).slice(0, 5).map((e) => `${e.tagName}.${(e as HTMLElement).className} ${Math.round(e.getBoundingClientRect().right)}px`));
      await page.locator('.tdfc-page').screenshot({ path: join(out, '48-teletransmission-mobile.png') });
      assert.deepEqual(wide, [], `télétransmission trop large à 390 px : ${wide.join(' | ')}`);
    } finally {
      await page.setViewportSize({ width: 1360, height: 900 });
    }
    await page.getByRole('button', { name: 'Révoquer le mandat' }).click();
    await page.getByText(/Historique : signé le .*, révoqué le /).waitFor();
    await page.getByRole('button', { name: 'Signer le mandat' }).waitFor();
    await setRegime('reel_foncier');
    await page.goto(url + '#/depenses');
    await page.getByLabel('Période').selectOption(`annee:${lastYear}`);
    // les deux lignes ajoutées sont les seules du 15/06 de l'année
    const added = page.getByRole('button', { name: new RegExp(`^Supprimer la dépense du 15/06/${lastYear}`) });
    for (let i = 0; i < 2; i++) {
      await added.first().click();
      await page.waitForFunction((n) => document.querySelectorAll(`button[aria-label^="Supprimer la dépense du 15/06/"]`).length === n, 1 - i);
    }
  });

  await step('documents : dépôt privé, contrôle du type', async () => {
    await page.goto(url + '#/documents');
    await page.getByRole('button', { name: 'Ajouter un document' }).first().click();
    const dlg = page.locator('dialog[open]');
    await dlg.locator('#doc-file').setInputFiles({ name: 'virus.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') });
    await dlg.getByText(/Type de fichier non accepté/).waitFor();
    await dlg.locator('#doc-file').setInputFiles({ name: 'bail-signe.pdf', mimeType: 'application/pdf', buffer: await readFile(join(out, 'quittance.pdf')) });
    await dlg.getByLabel('Catégorie').selectOption('bail');
    await dlg.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await dlg.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await page.getByText('Document ajouté.').waitFor();
    await page.getByRole('button', { name: 'bail-signe' }).waitFor();
    // dossiers : par bien et par dossier
    await page.getByRole('navigation', { name: 'Biens' }).getByRole('button', { name: /Parking détenu/ }).click();
    await page.getByRole('group', { name: 'Dossiers' }).getByRole('button', { name: /Bail et locataires/ }).click();
    await page.getByRole('button', { name: 'bail-signe' }).waitFor();
    await page.getByRole('group', { name: 'Dossiers' }).getByRole('button', { name: /Fiscal/ }).click();
    assert.equal(await page.getByRole('button', { name: 'bail-signe' }).count(), 0, 'dossier Fiscal vide');
    // glisser-déposer : la fenêtre d'ajout s'ouvre avec le fichier et le dossier en cours
    await page.locator('.doc-drop').evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['%PDF-1.4'], 'avis-taxe-fonciere.pdf', { type: 'application/pdf' }));
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    const drop = page.locator('dialog[open]');
    await drop.getByText('Fichier déposé : avis-taxe-fonciere.pdf').waitFor();
    assert.equal(await drop.getByLabel('Titre *').inputValue(), 'avis-taxe-fonciere');
    assert.equal(await drop.getByLabel('Catégorie').inputValue(), 'fiscal');
    await page.screenshot({ path: join(out, '63-documents-dossiers.png'), fullPage: true });
    await drop.getByRole('button', { name: 'Annuler' }).click();
  });

  await step('Mes biens : locataire actif, « Loué », encaissements et cash-flow réel', async () => {
    await page.goto(url + '#/biens');
    const row = page.locator('tbody tr', { hasText: 'Parking détenu' });
    await row.waitFor();
    const text = (await row.innerText()).replace(/[\u202f\u00a0]/g, ' ');
    assert.match(text, /Loué/);
    assert.match(text, /Léa Martin/);
    await page.screenshot({ path: join(out, '15-mes-biens-gestion.png') });
    await page.goto(url + '#/loyers');
    await page.getByRole('heading', { name: 'Loyers et paiements' }).waitFor();
    await page.screenshot({ path: join(out, '16-loyers.png'), fullPage: true });
    await page.goto(url);
    await page.getByText('Loyers impayés échus').waitFor();
    // mêmes compteurs sur le tableau de bord et dans Loyers et paiements, même si un mois y était resté sélectionné
    const figure = (label: string) => page.locator('.figure', { hasText: label }).first();
    const unpaidMonths = Number(/(\d+) mois échu/.exec(await figure('Loyers impayés échus').innerText())![1]);
    const receipts = Number(await figure('Quittances à émettre').locator('.figure-value').innerText());
    await page.evaluate(() => localStorage.setItem('immozen:filtre:loyers-mois', JSON.stringify('2020-01')));
    await figure('Loyers impayés échus').click();
    await page.getByRole('heading', { name: 'Loyers et paiements' }).waitFor();
    assert.equal(Number(await figure('Loyers impayés').locator('.figure-value').innerText()), unpaidMonths, 'impayés identiques');
    assert.equal(Number(await figure('Quittances à émettre').locator('.figure-value').innerText()), receipts, 'quittances identiques');
    const blocks = (await page.locator('tr.dt-group .dt-group-title').allInnerTexts()).join(' ');
    if (unpaidMonths) assert.match(blocks, new RegExp(`Loyers impayés \\(${unpaidMonths}\\)`), 'liste complète');
    await page.goto(url);
    await page.getByText('Loyers impayés échus').waitFor();
  });

  await step('abonnement et administration : formules, offres Stripe, prospects, accès support', async () => {
    await page.goto(url + '#/abonnement');
    await page.getByText('Le paiement en ligne n’est pas encore ouvert').waitFor();
    for (const t of ['Essentiel', 'Patrimoine', 'Pro']) await page.getByRole('heading', { name: t, exact: true }).waitFor();
    await page.getByText('129,00 €').waitFor();
    await page.getByText('Phase de lancement : toutes les fonctions sont ouvertes').waitFor();
    await page.locator('.account-toggle').click();
    await page.getByRole('menuitem', { name: 'Administration' }).click();
    await page.getByRole('heading', { name: 'Administration' }).waitFor();
    assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['À traiter', 'Clients', 'Dossiers et achats', 'Réglages', 'Suivi technique'], 'cinq entrées');
    await page.getByRole('tab', { name: 'Réglages' }).click();
    await page.getByRole('tab', { name: 'Offres et tarifs' }).click();
    assert.equal(await page.locator('.plan').count(), 11, 'trois formules × deux périodicités, le pack fiscal et les quatre offres société');
    const plan = page.locator('.plan').first();
    await plan.getByText('Formule Essentiel · mensuel').waitFor();
    await plan.getByLabel('Offre ouverte aux abonnements').check();
    await plan.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Une offre ouverte doit avoir un prix et un identifiant Stripe.').waitFor();
    await plan.getByLabel('Identifiant du prix Stripe').fill('price_TEST123');
    await plan.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Offre enregistrée.').waitFor();
    await page.getByRole('tab', { name: 'Clients' }).click();
    await page.getByRole('tab', { name: 'Prospects commerciaux' }).click();
    await page.getByRole('button', { name: 'Ajouter' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Nom *').fill('Agence Durand');
    await dlg.getByLabel('Origine').fill('Salon RENT');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('button', { name: 'Agence Durand' }).waitFor();
    // À traiter : la demande y figure ; classée indésirable, elle quitte la liste mais reste consultable
    await page.getByRole('tab', { name: 'À traiter' }).click();
    const lead = page.locator('.admin-todo li', { hasText: 'Répondre à Agence Durand' });
    await lead.getByText(/Salon RENT/).waitFor();
    await page.screenshot({ path: join(out, '23a-administration-a-traiter.png'), fullPage: true });
    await lead.getByRole('button', { name: 'Voir la fiche' }).click();
    await page.waitForURL(/onglet=prospects$/);
    await page.goBack();
    await lead.getByRole('button', { name: 'Indésirable' }).click();
    await page.getByText('Prospect classé indésirable.').first().waitFor();
    await lead.waitFor({ state: 'detached' });
    await page.goto(url + '#/admin?onglet=prospects');
    await page.getByLabel('Afficher les indésirables (1)').check();
    await page.getByRole('button', { name: 'Agence Durand' }).waitFor();
    await page.getByRole('tab', { name: 'Réglages' }).click();
    await page.getByRole('tab', { name: 'Application des formules' }).click();
    await page.getByLabel('Appliquer les limites des formules').check();
    await page.getByLabel('Formule simulée (démonstration)').selectOption('decouverte');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Appliquer' }).click();
    await page.getByText('Configuration enregistrée.').waitFor();
    await page.getByRole('tab', { name: 'Suivi technique' }).click();
    await page.getByRole('tab', { name: 'Journal' }).click();
    await page.getByText('configuration', { exact: true }).waitFor();
    await page.screenshot({ path: join(out, '23-administration.png'), fullPage: true });
    await page.goto(url + '#/parametres');
    await page.getByRole('heading', { name: 'Paramètres', exact: true }).waitFor();
    await page.evaluate(() => document.querySelectorAll('details.section-collapsible').forEach((d) => { (d as HTMLDetailsElement).open = true; }));
    await page.getByRole('button', { name: 'Autoriser pendant 7 jours' }).click();
    await page.getByText('Accès support autorisé pour 7 jours.').waitFor();
    await page.getByRole('button', { name: 'Retirer l’autorisation' }).waitFor();
  });

  await step('double authentification : activation, code à l’entrée de l’administration, suspension, réactivation, retrait', async () => {
    const code = page.getByLabel('Code à 6 chiffres');
    const lock = () => page.evaluate(() => sessionStorage.removeItem('immozen:demo:mfa-session'));
    await page.goto(url + '#/admin');
    await page.getByText('L’administration n’est protégée que par votre mot de passe.').waitFor();
    await page.getByRole('link', { name: 'Activer la double authentification' }).click();
    await page.getByRole('heading', { name: /Double authentification/ }).getByText('Non activée').waitFor();
    await page.getByRole('button', { name: 'Activer', exact: true }).click();
    await page.getByRole('button', { name: 'Afficher le code QR' }).click();
    await page.getByAltText('Code QR à scanner avec l’application de codes').waitFor();
    await page.screenshot({ path: join(out, '70-securite-activation.png') });
    await code.fill('000 000');
    await page.getByRole('button', { name: 'Enregistrer cet appareil' }).click();
    await page.getByText(/Code incorrect ou expiré/).waitFor();
    await code.fill('123 456');
    await page.getByRole('button', { name: 'Enregistrer cet appareil' }).click();
    await page.getByText('Double authentification activée.').waitFor();
    await page.getByText('Un seul appareil', { exact: false }).waitFor();
    await page.screenshot({ path: join(out, '71-securite-active.png'), fullPage: true });
    // nouvelle session : code demandé, aucune donnée affichée avant
    await lock();
    await page.goto(url + '#/admin?onglet=comptes');
    await page.getByRole('heading', { name: 'Code de vérification' }).waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Clients' }).count(), 0, 'administration masquée avant le code');
    await page.screenshot({ path: join(out, '72-administration-code.png'), fullPage: true });
    await code.fill('123456');
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('tab', { name: 'Clients' }).waitFor();
    // suspension depuis Mon compte : code exigé, puis administration ouverte sans code
    await page.goto(url + '#/compte');
    await page.getByRole('tab', { name: 'Sécurité' }).click();
    await page.getByRole('button', { name: 'Suspendre', exact: true }).click();
    await page.screenshot({ path: join(out, '73-securite-suspendre.png') });
    await code.fill('123456');
    await page.locator('dialog[open]').getByRole('button', { name: 'Suspendre', exact: true }).click();
    await page.getByText('Double authentification suspendue.').waitFor();
    await page.screenshot({ path: join(out, '74-securite-suspendue.png'), fullPage: true });
    await lock();
    await page.goto(url + '#/admin');
    await page.getByText(/Double authentification suspendue depuis/).waitFor();
    await page.getByRole('link', { name: 'La réactiver' }).click();
    await page.getByRole('button', { name: 'Réactiver' }).click();
    await page.getByText('Double authentification réactivée.').waitFor();
    await page.goto(url + '#/admin');
    await page.getByRole('heading', { name: 'Code de vérification' }).waitFor();
    await page.goto(url + '#/compte/securite');
    await page.getByRole('button', { name: 'Retirer' }).click();
    await code.fill('123456');
    await page.locator('dialog[open]').getByRole('button', { name: 'Retirer' }).click();
    await page.getByRole('heading', { name: /Double authentification/ }).getByText('Non activée').waitFor();
  });

  await step('administration : données de marché (Carte des loyers, plafonds, barème, taux d’usure, réglages)', async () => {
    await page.goto(url + '#/abonnement');
    await page.locator('.account-toggle').click();
    await page.getByRole('menuitem', { name: 'Administration' }).click();
    await page.getByRole('tab', { name: 'Réglages' }).click();
    await page.getByRole('tab', { name: 'Données de marché' }).click();
    await page.locator('.market-dates').getByText(/Taux d’usure : à mettre à jour avant le/).waitFor();
    await page.getByRole('heading', { name: 'Carte des loyers' }).waitFor();
    await page.getByRole('heading', { name: 'Mises à jour automatiques' }).waitFor();
    await page.getByText('Mode démonstration : aucune mise à jour automatique.').waitFor();
    await page.getByLabel('Fin de l’encadrement des loyers').waitFor();
    await page.getByRole('cell', { name: 'Appartements 1 et 2 pièces' }).first().waitFor();
    await page.getByLabel('Fichiers de la Carte des loyers').setInputFiles({ name: 'pred-app12-mef-dhup.csv', mimeType: 'text/csv', buffer: Buffer.from(
      '"id_zone";"INSEE_C";"LIBGEO";"EPCI";"DEP";"REG";"loypredm2";"lwr.IPm2";"upr.IPm2";"TYPPRED";"nbobs_com";"nbobs_mail";"R2_adj"\n"1";"94033";"Fontenay-sous-Bois";"";"94";"11";"22,5";"18,1";"27,9";"commune";"500";"500";"0,7"\n') });
    assert.equal(await page.getByLabel('Segment de pred-app12-mef-dhup.csv').inputValue(), 'appart_t1t2', 'segment reconnu d’après le nom du fichier');
    await page.getByRole('button', { name: 'Charger le millésime 2025' }).click();
    await page.getByLabel('Fichiers de la Carte des loyers').waitFor();
    await page.getByRole('cell', { name: 'Est Ensemble (démonstration)' }).waitFor();
    await page.getByLabel('Fichier des plafonds').setInputFiles({ name: 'plafonds.csv', mimeType: 'text/csv', buffer: Buffer.from(
      'territoire;code_insee;zone;pieces;annee_min;annee_max;meuble;loyer_reference;loyer_majore;loyer_minore;debut;fin\nBordeaux;33063;A;2;;1945;non;15;18;10,5;2026-07-15;\n') });
    await page.getByText(/1 plafonds lus \(Bordeaux\)/).waitFor();
    await page.locator('section', { hasText: 'Plafonds d’encadrement' }).getByRole('button', { name: 'Enregistrer', exact: true }).last().click();
    await page.getByText('1 plafonds enregistrés.').waitFor();
    await page.getByRole('cell', { name: 'Bordeaux' }).waitFor();
    await page.getByLabel('20 ans').fill('3,6');
    await page.getByRole('button', { name: 'Enregistrer le barème' }).click();
    await page.getByText(/Barème du .* enregistré\./).waitFor();
    await page.getByLabel('Trimestre').fill('2027-Q1');
    await page.locator('.usury-pair', { hasText: 'Taux fixe, 20 ans et plus' }).first().getByLabel('Usure').fill('5,5');
    await page.getByRole('button', { name: 'Enregistrer les taux d’usure' }).click();
    await page.getByText('Taux d’usure du 2027, trimestre 1 enregistrés.').waitFor();
    await page.screenshot({ path: join(out, '41-administration-donnees-marche.png'), fullPage: true });
  });

  await step('formule Découverte : limites appliquées, données existantes conservées', async () => {
    await page.goto(url + '#/abonnement');
    await page.getByText('Biens détenus', { exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Mensuel' }).click();
    await page.getByText('6,90 €').first().waitFor();
    assert.ok(await page.getByRole('button', { name: 'Choisir Essentiel' }).isDisabled(), 'aucun paiement en mode démonstration');
    await page.screenshot({ path: join(out, '24-abonnement.png'), fullPage: true });
    // biens détenus déjà au-delà de la limite : consultables, mais pas d'ajout
    await page.goto(url + '#/biens');
    await page.getByRole('button', { name: 'Ajouter un bien détenu' }).first().click();
    await page.getByLabel('Titre *').fill('Bien de trop');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.getByText('Formule Découverte : 1 bien détenu au plus').waitFor();
    await page.goto(url + '#/contacts');
    await page.getByText('Contacts non inclus dans la formule Découverte').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Ajouter un contact' }).count(), 0, 'ajout de contact masqué');
    assert.ok(await page.locator('.dt-table tbody tr, .dt-card').count() > 0, 'contacts existants toujours visibles');
    await page.goto(url + '#/declaration');
    await page.getByText('Déclaration fiscale non incluse dans votre formule').waitFor();
    await page.goto(url + '#/');
    await page.locator('.figures-main').getByText('Cash-flow consolidé').waitFor();
    // retour à la phase de lancement pour la suite des tests
    await page.goto(url + '#/admin');
    await page.getByRole('tab', { name: 'Réglages' }).click();
    await page.getByRole('tab', { name: 'Application des formules' }).click();
    await page.getByLabel('Appliquer les limites des formules').uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Configuration enregistrée.').last().waitFor();
    await page.goto(url + '#/declaration');
    await page.getByRole('heading', { name: 'Déclaration fiscale' }).waitFor();
    assert.equal(await page.getByText('Déclaration fiscale non incluse').count(), 0, 'toutes les fonctions rouvertes');
  });

  await step('nouveau bail : loyer de marché pour la relocation, repris sur clic', async () => {
    await page.goto(url + '#/biens');
    await page.getByRole('button', { name: 'Ajouter un bien détenu' }).first().click();
    await page.getByLabel('Titre *').fill('T2 Fontenay détenu');
    await page.getByRole('combobox', { name: 'Adresse' }).fill('12 rue de Par');
    await page.getByRole('option', { name: '12 Rue de Paris 93100 Montreuil' }).click();
    await page.getByLabel('Surface', { exact: true }).fill('40');
    await page.getByLabel('Pièces').fill('2');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.getByRole('heading', { name: 'T2 Fontenay détenu' }).waitFor();
    // fiche, onglet Location : loyer de marché calculé sur demande et enregistré avec le bien
    await page.getByRole('tab', { name: 'Location' }).click();
    await page.getByRole('button', { name: 'Calculer le loyer de marché' }).click();
    await page.locator('.market-rent').getByText(/Fiabilité/).waitFor();
    await page.goto(url + '#/locataires');
    await page.getByRole('button', { name: 'Nouveau bail' }).click();
    await page.getByLabel('Bien', { exact: true }).selectOption({ label: 'T2 Fontenay détenu' });
    await page.locator('.chip', { hasText: 'Léa Martin' }).click();
    await leaseNext();
    const sec = page.locator('section', { hasText: 'Loyer de marché pour cette location' });
    await sec.getByText(/Loyer de marché, charges comprises/).waitFor();
    await sec.getByText(/En zone tendue, le loyer d’un nouveau bail/).waitFor();
    await page.getByLabel('Provision sur charges').fill('40');
    const btn = sec.getByRole('button', { name: /Utiliser le loyer central/ });
    await btn.waitFor();
    const label = (await btn.innerText()).replace(/[  ]/g, ' ');
    await btn.click();
    const v = Number((await page.getByLabel('Loyer hors charges').inputValue()).replace(/\s/g, '').replace(',', '.'));
    assert.ok(v > 0 && label.includes(String(v).replace('.', ',')), `loyer central repris dans le bail : ${v} (${label})`);
    await page.getByRole('button', { name: 'Annuler' }).first().click();
  });

  await step('amortissement : durée personnalisée sur une dépense, reprise dans la déclaration', async () => {
    await page.goto(url + '#/depenses');
    await page.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await dlg.getByLabel('Catégorie').selectOption('mobilier');
    await dlg.getByLabel('Libellé').fill('Lit et literie');
    await dlg.getByLabel('Montant TTC').fill('1000');
    await dlg.getByLabel('Durée d’amortissement').fill('5');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Dépense enregistrée.').waitFor();
    const year = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 4));
    await page.goto(url + '#/declaration');
    await page.getByLabel('Année des revenus').selectOption(year);
    await page.getByRole('tab', { name: /Justificatifs/ }).click();
    const sec = page.locator('section', { has: page.getByRole('heading', { name: `Amortissements ${year}` }) });
    await sec.getByText('Meuble : Lit et literie').waitFor();
    assert.match(await sec.innerText(), /5 ans/);
    await page.screenshot({ path: join(out, '27-amortissements.png'), fullPage: true });
  });

  await step('dépense oubliée d’une année déclarée : question, mise de côté, régularisation', async () => {
    const y = Number(await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 4))) - 2;
    const setRegime = async (regime: string) => {
      await page.goto(url + '#/declaration');
      await page.getByLabel('Année des revenus').selectOption(String(y + 2)); // année de détention du parking
      await page.getByRole('tab', { name: /Vérifier/ }).click();
      await page.getByLabel('Régime de Parking détenu').selectOption(regime);
      await page.waitForFunction((r) => (document.querySelector('select[aria-label="Régime de Parking détenu"]') as HTMLSelectElement | null)?.value === r, regime);
      await page.waitForTimeout(500);
    };
    await page.goto(url + '#/declaration');
    await page.getByLabel('Année des revenus').selectOption(String(y + 2));
    await page.getByRole('tab', { name: /Vérifier/ }).click();
    const regime = await page.getByLabel('Régime de Parking détenu').inputValue();
    await setRegime('reel_bic');
    await page.goto(url + '#/depenses');
    await page.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel('Bien').selectOption({ label: 'Parking détenu' });
    await dlg.getByLabel('Catégorie').selectOption('assurance');
    await dlg.getByLabel('Montant TTC').fill('321');
    await dlg.getByLabel('Libellé').fill('Assurance oubliée');
    await dlg.getByLabel('Date', { exact: true }).fill(`${y}-05-10`);
    assert.equal(await dlg.getByLabel('Payée le').inputValue(), `${y}-05-10`, 'la date de paiement suit la date');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await dlg.getByText('Précisez si la dépense figurait').waitFor();
    await dlg.getByLabel(/Non, oubliée/).check();
    await page.screenshot({ path: join(out, '80-depense-oubliee.png') });
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText(`à régulariser dans la déclaration ${y}.`).waitFor();
    await page.getByRole('link', { name: 'Régulariser', exact: true }).click();
    const panel = page.locator('.late-panel');
    await panel.getByRole('heading', { name: 'À régulariser (1)' }).waitFor();
    assert.match((await panel.innerText()).replace(/[\u202f\u00a0]/g, ' '), /321,00 €/);
    await page.screenshot({ path: join(out, '81-a-regulariser.png'), fullPage: true });
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await noHorizontalScroll(page);
    await panel.screenshot({ path: join(out, '81-a-regulariser-mobile.png') });
    await page.setViewportSize(size);
    const [pdf] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Dossier et lettre (PDF)' }).click()]);
    assert.equal(pdf.suggestedFilename(), `immo-zen-regularisation-${y}.pdf`);
    await pdf.saveAs(join(out, '81-regularisation.pdf'));
    const [liasse] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Liasse corrigée (PDF)' }).click()]);
    assert.equal(liasse.suggestedFilename(), `immo-zen-liasse-lmnp-${y}-rectificative.pdf`);
    await liasse.saveAs(join(out, '81-liasse-rectificative.pdf'));
    await panel.getByRole('button', { name: 'Rectification déposée' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Enregistrer le dépôt' }).click();
    await panel.getByText(/1 dépense .* régularisée, rectification déposée le/).waitFor();
    // retour à l'état initial pour la suite du parcours
    await page.goto(url + '#/depenses');
    await page.getByLabel('Période').selectOption(`annee:${y}`);
    await page.locator('table.dt-table tbody tr', { hasText: '321,00' }).getByRole('button', { name: /Supprimer la dépense/ }).click();
    await page.getByLabel('Période').selectOption(`annee:${y + 2}`);
    await setRegime(regime);
  });

  await step('Mes biens : décomposition du coût d’acquisition, reprise dans la déclaration au réel', async () => {
    const parkingId = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((p: { title: string }) => p.title === 'Parking détenu').id);
    await page.goto(url + `#/bien/${parkingId}/modifier`);
    const sec = page.locator('details.section-collapsible', { has: page.getByRole('heading', { name: 'Décomposition du coût d’acquisition (déclaration au réel)' }) });
    await sec.locator('summary').click();
    await sec.getByLabel('Prix d’achat (net vendeur)').fill('100000');
    await sec.getByLabel('Part du terrain').fill('20');
    await sec.getByLabel('Frais de notaire').fill('8000');
    await sec.getByLabel('Frais d’agence').fill('5000');
    await sec.getByLabel('Amortissement de la construction').fill('25');
    await sec.getByLabel('Amortissement de la construction').press('Tab');
    const rows = (await sec.locator('table.breakdown-table tbody tr').allInnerTexts()).map((t) => t.replace(/[  ]/g, ' ').replace(/\s+/g, ' '));
    assert.deepEqual(rows.map((r) => r.split(' ')[0]), ['Terrain', 'Construction', 'Frais', 'Frais']);
    assert.match(rows[1]!, /80 000,00 € 25 ans 3 200,00 €/);
    assert.match((await sec.locator('tfoot').innerText()).replace(/[  ]/g, ' '), /113 000,00 €/);
    await sec.getByRole('button', { name: /Reprendre 113/ }).click();
    await page.screenshot({ path: join(out, '05b-decomposition-acquisition.png'), fullPage: true });
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.waitForURL(new RegExp(`#/bien/${parkingId}$`));
    const year = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 4));
    await page.goto(url + '#/declaration');
    await page.getByLabel('Année des revenus').selectOption(year);
    await page.getByRole('tab', { name: /Vérifier/ }).click();
    await page.getByLabel('Régime de Parking détenu').selectOption('reel_bic');
    await page.getByRole('tab', { name: /Justificatifs/ }).click();
    const immo = page.locator('.tax-recap', { has: page.getByRole('heading', { name: 'Détail des immobilisations' }) });
    await immo.getByText(/^Frais de notaire/).waitFor();
    await immo.getByText(/^Frais d’agence/).waitFor();
    await immo.getByText(/^Construction/).waitFor();
    await page.getByRole('tab', { name: /Mes saisies/ }).click();
    const parkingSaisies = page.locator('section', { has: page.getByRole('heading', { name: /^Parking détenu/ }) });
    await parkingSaisies.getByText('d’après la décomposition du coût d’acquisition saisie dans Mes biens', { exact: false }).waitFor();
    assert.equal(await parkingSaisies.getByLabel('Valeur amortissable').count(), 0);
    await page.getByRole('tab', { name: /Vérifier/ }).click();
    await page.getByLabel('Régime de Parking détenu').selectOption('reel_foncier');
  });

  await step('ergonomie : cartes de biens, point info, rubriques repliables', async () => {
    await page.goto(url + '#/biens');
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Cartes' }).click();
    const card = page.locator('.prop-card', { hasText: 'Parking détenu' });
    await card.waitFor();
    await card.getByText(/Cash-flow \d{4}/).waitFor();
    await page.screenshot({ path: join(out, '60-mes-biens-cartes.png'), fullPage: true });
    await card.getByRole('button', { name: 'Parking détenu' }).click();
    await page.waitForURL(/#\/bien\/[0-9a-f-]+$/);
    await page.goto(url + '#/biens');
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Tableau' }).click();
    await page.locator('table').first().waitFor();
    // point info : fermé, ouvert au clic, refermé avec Échap
    await page.goto(url + '#/loyers');
    const tip = page.locator('.page-header .info-tip-btn').first();
    await tip.click();
    await page.locator('.info-tip-pop.open').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.info-tip-pop.open').count(), 0);
    // rubrique repliable avec résumé
    const parkingId = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((p: { title: string }) => p.title === 'Parking détenu').id);
    await page.goto(url + `#/bien/${parkingId}/modifier`);
    const deco = page.locator('details.section-collapsible', { hasText: 'Décomposition du coût d’acquisition' });
    await deco.locator('.section-summary').waitFor();
    await deco.locator('summary').click();
    await deco.getByLabel('Prix d’achat (net vendeur)').waitFor();
    await page.screenshot({ path: join(out, '61-bien-rubriques.png'), fullPage: true });
  });

  await step('Mes biens : import du tableau d’amortissement (PDF), intérêts de l’année pré-remplis dans la déclaration', async () => {
    const year = Number(await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 4)));
    // PDF type d'une banque : n°, date, échéance, intérêts, capital amorti, assurance, capital restant dû
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pg = doc.addPage([595, 842]);
    const fr = (v: number) => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    let y = 800, bal = 20000, interestYear = 0;
    const right = (s: string, x: number) => pg.drawText(s, { x: x - font.widthOfTextAtSize(s, 8), y, size: 8, font });
    for (const [s, x] of [['N°', 40], ['Date', 110], ['Échéance', 190], ['Intérêts', 260], ['Capital amorti', 340], ['Assurance', 410], ['Capital restant dû', 520]] as const) right(s, x);
    for (let i = 0; i < 24; i++) {
      y -= 14;
      const it = Math.round(bal * 0.03 / 12 * 100) / 100, pr = 800;
      bal = Math.round((bal - pr) * 100) / 100;
      if (i < 12) interestYear += it;
      right(String(i + 1), 40); right(`05/${String(i % 12 + 1).padStart(2, '0')}/${year + Math.floor(i / 12)}`, 110); right(fr(it + pr + 5), 190); right(fr(it), 260); right(fr(pr), 340); right('5,00', 410); right(fr(bal), 520);
    }
    const file = join(out, 'tableau-amortissement.pdf');
    await writeFile(file, await doc.save());
    const parkingId = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties.find((p: { title: string }) => p.title === 'Parking détenu').id);
    await page.goto(url + `#/bien/${parkingId}/modifier`);
    await page.getByRole('button', { name: 'Importer le tableau d’amortissement' }).click();
    const dlg = page.locator('dialog.modal[open]');
    await dlg.locator('input[type=file]').setInputFiles(file);
    await dlg.getByText('24 échéance(s) lue(s)', { exact: false }).waitFor();
    assert.equal(await dlg.getByLabel(/^Colonne 2/).inputValue(), 'interest');
    await page.screenshot({ path: join(out, '05c-tableau-amortissement.png'), fullPage: true });
    await dlg.getByRole('button', { name: 'Utiliser ce tableau' }).click();
    await page.getByText('24 échéances du', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.waitForURL(new RegExp(`#/bien/${parkingId}$`));
    await page.goto(url + '#/declaration');
    await page.getByLabel('Année des revenus').selectOption(String(year));
    await page.getByRole('tab', { name: /Mes saisies/ }).click();
    const field = page.getByLabel(`Intérêts d’emprunt ${year}`).first();
    assert.equal(await field.inputValue(), String(Math.round(interestYear * 100) / 100).replace('.', ','));
    await page.getByText('Pré-calculé : tableau d’amortissement importé', { exact: false }).first().waitFor();
    await field.fill('500');
    await page.getByText('Montant saisi. Pré-calcul', { exact: false }).first().waitFor();
    await page.getByRole('button', { name: 'Revenir au pré-calcul' }).first().click();
    await page.getByText('Pré-calculé : tableau d’amortissement importé', { exact: false }).first().waitFor();
  });

  await step('assistant : questions proposées selon la rubrique, réponses de l’aide intégrée', async () => {
    await page.goto(url + '#/depenses');
    await openAssistant(page);
    const panel = page.getByRole('dialog', { name: 'Assistant Immo-Zen' });
    await panel.getByText('Aide intégrée · rubrique Dépenses').waitFor();
    await panel.getByRole('button', { name: 'Comment importer mon relevé bancaire ?' }).click();
    await panel.getByText('Importer un relevé de dépenses (Excel)').waitFor();
    await panel.getByLabel('Votre question').fill('Comment réviser le loyer avec l’indice IRL ?');
    await panel.getByLabel('Votre question').press('Enter');
    await panel.getByText('Révision annuelle du loyer (IRL)').first().waitFor();
    await panel.getByLabel('Votre question').fill('recette de la tarte aux pommes');
    await panel.getByRole('button', { name: 'Envoyer' }).click();
    await panel.getByText(/Je n’ai pas trouvé de réponse précise/).waitFor();
    await page.screenshot({ path: join(out, '28-assistant.png') });
    // facture jointe dans l'assistant : lue par le scan des justificatifs, dépense à vérifier avant création
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    const pg = pdf.addPage([400, 300]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    ['Serrurerie Dupont', 'Facture du 02/12/2026', 'Changement de cylindre', 'Total TTC 189,00 €', 'Facture acquittée'].forEach((t, i) => pg.drawText(t, { x: 30, y: 260 - i * 22, size: 12, font }));
    await panel.getByLabel('Joindre une facture ou un ticket').setInputFiles({ name: 'facture-serrurier.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
    await panel.getByText('Facture jointe : facture-serrurier.pdf').waitFor();
    const scan = page.getByRole('dialog', { name: 'Scanner des tickets et factures' });
    await scan.locator('.receipt-item').first().getByText('lu dans le PDF').waitFor();
    assert.equal(await scan.locator('.receipt-item').first().getByLabel(/Montant TTC/).inputValue(), '189');
    await page.screenshot({ path: join(out, '28b-assistant-facture-jointe.png') });
    await scan.getByRole('button', { name: 'Annuler' }).click();
    await scan.waitFor({ state: 'hidden' });
    await panel.getByRole('button', { name: 'Fermer l’assistant' }).click();
    await panel.waitFor({ state: 'detached' });
  });

  await step('assistant : action conseillée, paiement, quittance et relance préparés puis validés par l’utilisateur', async () => {
    // compte à part : un bail, un mois réglé sans quittance, un mois en retard ; réponses de l'assistant IA écrites à l'avance
    const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 900 } });
    // fonctions nommées transmises à la page par evaluate (aide ajoutée par la compilation de ce fichier)
    await ctx.addInitScript({ content: 'globalThis.__name = (f) => f' });
    try {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url + '#/parametres');
      await p.getByRole('button', { name: 'Ajouter des données d’exemple' }).click();
      await p.getByText('Données d’exemple ajoutées.').waitFor();
      await p.evaluate(() => {
        const k = 'immozen:demo:v1';
        const d = JSON.parse(localStorage.getItem(k)!);
        const t = new Date().toISOString();
        const user_id = d.properties[0].user_id;
        const base = { user_id, version: 1, created_at: t, updated_at: t };
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
        const month = (n: number) => { const [y, m] = day.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
        const end = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);
        d.properties.push({ ...d.properties[0], id: 'as-b', title: 'T2 des Lilas', status: 'acquis', usage: 'locatif', follow_up_date: null, visit_at: null, next_action: null, primary_scenario_id: null });
        d.leases.push({ ...base, id: 'as-l', property_id: 'as-b', label: null, furnished: false, start_date: `${month(-2)}-01`, end_date: null, rent_hc: 666, charges_amount: 60, charges_mode: 'provision', deposit_amount: 666, payment_day: 1,
          landlord_name: 'Bailleur Exemple', landlord_address: '1 rue du Test, 45000 Orléans', owner_confirmation_email: false, receipt_auto_send: false, reminder_enabled: false, reminder_delay_days: 10, notes: null });
        d.tenants.push({ ...base, id: 'as-t', first_name: 'Léa', last_name: 'Exemple', email: null, phone: null, notes: null, archived_at: null });
        d.lease_tenants.push({ lease_id: 'as-l', tenant_id: 'as-t', user_id, left_on: null, created_at: t });
        const charge = (id: string, m: string) => ({ ...base, id, lease_id: 'as-l', kind: 'loyer', period_start: `${m}-01`, period_end: end(m), due_date: `${m}-01`, rent_amount: 666, charges_amount: 60, label: null, cancelled_at: null });
        d.rent_charges.push(charge('as-c1', month(-2)), charge('as-c2', month(-1)));
        d.payments.push({ ...base, id: 'as-p1', lease_id: 'as-l', amount: 726, paid_on: `${month(-2)}-02`, date_defaulted: false, method: 'virement', reference: null, comment: null, source: 'saisie', period_month: `${month(-2)}-01` });
        d.payment_allocations.push({ ...base, id: 'as-a1', payment_id: 'as-p1', charge_id: 'as-c1', amount: 726 });
        localStorage.setItem(k, JSON.stringify(d));
        localStorage.setItem('immozen:demo:assistant', JSON.stringify({ answer: 'Le paiement de Léa est prêt, et la quittance du mois précédent peut partir.', links: [], proposals: [
          { kind: 'paiement', lease_id: 'as-l', amount: 726, paid_on: day, month: month(-1) },
          { kind: 'demarche', step: 'quittance', lease_id: 'as-l', property_id: null, month: month(-2) },
          { kind: 'demarche', step: 'relance', lease_id: 'as-l', property_id: null, month: null },
        ] }));
      });
      await p.goto(url + '#/loyers');
      await p.reload();
      const count = (table: string) => p.evaluate((x) => (JSON.parse(localStorage.getItem('immozen:demo:v1')!)[x] as { lease_id: string }[]).filter((r) => r.lease_id === 'as-l').length, table);
      const dlg = p.locator('dialog.modal[open]');
      await openAssistant(p);
      const panel = p.getByRole('dialog', { name: 'Assistant Immo-Zen' });
      // les fenêtres se remplissent juste après leur ouverture : on attend la valeur, puis on la vérifie
      const filled = async (label: string) => {
        const field = dlg.getByLabel(label);
        for (let i = 0; i < 100 && !(await field.inputValue()); i++) await p.waitForTimeout(50);
        return field.inputValue();
      };
      // 1. ce qui est à faire sur l'écran, sans poser de question
      const advice = panel.getByRole('group', { name: 'À faire sur cet écran' });
      await advice.getByRole('button', { name: 'Je l’ai reçu' }).click();
      await dlg.getByRole('heading', { name: 'Confirmer un paiement reçu' }).waitFor();
      // reste dû du mois dernier, reporté sur le mois en cours
      assert.ok(Number(await filled('Montant reçu')) >= 726, 'montant dû déjà rempli');
      await dlg.getByRole('button', { name: 'Annuler' }).click();
      // 2. demande en langage courant : fiches préparées, rien d'enregistré
      await panel.getByLabel('Votre question').fill('J’ai reçu 726 € de Léa');
      await panel.getByLabel('Votre question').press('Enter');
      const pay = panel.getByRole('group', { name: 'Paiement proposé' });
      await pay.getByText('726,00').waitFor();
      await p.screenshot({ path: join(out, '28c-assistant-fiches.png') });
      assert.deepEqual([await count('payments'), await count('receipts')], [1, 0], 'rien n’est enregistré sans clic');
      await pay.getByRole('button', { name: 'Vérifier et enregistrer' }).click();
      await dlg.getByText(/après ce paiement/).waitFor();
      assert.equal(await filled('Montant reçu'), '726');
      await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
      await pay.getByText('Enregistré').waitFor();
      assert.equal(await count('payments'), 2);
      const receipt = panel.getByRole('group', { name: 'Quittance à émettre' });
      await receipt.getByRole('button', { name: 'Émettre la quittance' }).click();
      await dlg.getByRole('heading', { name: /Quittance/ }).waitFor();
      await p.screenshot({ path: join(out, '28d-assistant-quittance.png') });
      assert.equal(await count('receipts'), 1);
      await dlg.getByRole('button', { name: 'Fermer' }).first().click();
      await receipt.getByText('Émise').waitFor();
      // 3. bouton vers l'écran concerné ; la fiche d'un bail inconnu n'a pas de bouton
      await p.evaluate(() => localStorage.setItem('immozen:demo:assistant', JSON.stringify({ answer: 'Voici vos dépenses.', links: [{ label: 'Ouvrir le bail', path: '/baux/inconnu' }, { label: 'Dépenses', path: '/depenses' }] })));
      await panel.getByLabel('Votre question').fill('Mes dépenses ?');
      await panel.getByLabel('Votre question').press('Enter');
      assert.equal(await panel.getByRole('link', { name: 'Ouvrir le bail' }).count(), 0);
      await panel.getByRole('link', { name: 'Dépenses →' }).click();
      await p.waitForURL(/#\/depenses$/);
      await panel.waitFor({ state: 'detached' });
      // 4. relance déjà rédigée, ouverte une seule fois
      await p.evaluate(() => { const k = 'immozen:demo:v1'; const d = JSON.parse(localStorage.getItem(k)!); d.payment_allocations = d.payment_allocations.filter((a: { charge_id: string }) => a.charge_id !== 'as-c2'); d.payments = d.payments.filter((x: { lease_id: string; id: string }) => x.lease_id !== 'as-l' || x.id === 'as-p1'); localStorage.setItem(k, JSON.stringify(d)); });
      await p.goto(url + '#/baux/as-l?ouvrir=relance');
      await p.reload();
      await dlg.getByRole('heading', { name: 'Relance amiable : aperçu avant envoi' }).waitFor();
      assert.match(await filled('Message'), /Léa Exemple[\s\S]*\d+,\d{2}\s€/, 'locataire et montant dû dans le message');
      assert.ok(!p.url().includes('ouvrir='), 'la fenêtre ne se rouvre pas au rechargement');
    } finally { await ctx.close(); }
  });

  await step('barre unique : ajouter, ouvrir une fiche ou un écran, demander à l’assistant ; clavier et téléphone', async () => {
    const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 900 } });
    try {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url + '#/parametres');
      await p.getByRole('button', { name: 'Ajouter des données d’exemple' }).click();
      await p.getByText('Données d’exemple ajoutées.').waitFor();
      const field = p.getByRole('combobox', { name: 'Cherchez, ajoutez ou demandez' });
      const bar = p.getByRole('dialog', { name: 'Cherchez, ajoutez ou demandez' });
      await p.goto(url + '#/');
      await p.getByRole('heading', { name: /^Bonjour/ }).waitFor();
      // Ctrl+K : tout ce qui s'ajoute, puis des demandes proposées
      await p.keyboard.press('Control+k');
      await bar.waitFor();
      assert.equal(await bar.getByRole('group', { name: 'Ajouter' }).getByRole('option').count(), 9);
      assert.ok(await bar.getByRole('group', { name: 'Demander à l’assistant' }).getByRole('option').count() >= 2, 'demandes proposées');
      await p.screenshot({ path: join(out, '80-barre-unique.png') });
      await p.keyboard.press('Escape');
      await bar.waitFor({ state: 'detached' });
      // une chose à ajouter
      await p.keyboard.press('Control+k');
      await field.fill('ajouter une dépense');
      await field.press('Enter');
      await p.locator('dialog.modal[open]').waitFor();
      assert.match(p.url(), /#\/depenses/);
      await p.keyboard.press('Escape');
      // un écran, puis une fiche
      await p.goto(url + '#/parametres');
      await p.getByRole('button', { name: 'Cherchez, ajoutez ou demandez' }).click();
      await field.fill('candidat');
      await bar.getByRole('option', { name: /Candidatures/ }).click();
      await p.waitForURL(/#\/candidatures$/);
      const title = await p.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).properties[0].title as string);
      await p.keyboard.press('Control+k');
      await field.fill(title);
      await field.press('Enter');
      await p.waitForURL(/#\/bien\//);
      // une question part à l'assistant ; la suivante continue la même conversation
      await p.keyboard.press('Control+k');
      await field.fill('Comment réviser le loyer avec l’indice IRL ?');
      await field.press('Enter');
      const panel = p.getByRole('dialog', { name: 'Assistant Immo-Zen' });
      await panel.locator('.assistant-msg.me').getByText('Comment réviser le loyer avec l’indice IRL ?').waitFor();
      await panel.getByText('Révision annuelle du loyer (IRL)').first().waitFor();
      assert.equal(await panel.locator('.assistant-msg.me').count(), 1, 'question envoyée une seule fois');
      await p.keyboard.press('Control+k');
      await field.fill('Comment émettre une quittance ?');
      await field.press('Enter');
      await panel.locator('.assistant-msg.me').nth(1).waitFor();
      await panel.getByRole('button', { name: 'Fermer l’assistant' }).click();
      // téléphone : bouton « + » du bas
      await p.setViewportSize({ width: 390, height: 844 });
      await p.goto(url + '#/loyers');
      await noHorizontalScroll(p);
      await p.getByRole('button', { name: 'Nouveau', exact: true }).click();
      await noHorizontalScroll(p);
      await bar.getByRole('option', { name: /^Contact/ }).click();
      await p.waitForURL(/#\/contacts\/nouveau$/);
    } finally { await ctx.close(); }
  });

  await step('contrat de bail en saisie essentielle : peu de champs, le reste replié et résumé, passage à la saisie complète', async () => {
    await page.evaluate(() => localStorage.setItem('immozen:saisie-simple', '1'));
    try {
      await page.goto(leaseUrl + '/contrat');
      await page.reload();
      await page.getByRole('heading', { name: 'Contrat de bail', exact: true }).waitFor();
      const visible = () => page.locator('main input:visible, main select:visible, main textarea:visible').count();
      const short = await visible();
      assert.ok(short <= 24, `champs visibles : ${short}`);
      assert.equal(await page.getByLabel('Type d’habitat').isVisible(), false);
      await page.getByText(/chauffage individuel, eau chaude individuelle/).waitFor();
      await page.getByText('Description détaillée').click();
      await page.getByLabel('Type d’habitat').waitFor();
      await page.locator('.contract-preview').getByText('I. Désignation des parties').waitFor();
      await page.screenshot({ path: join(out, '81-contrat-essentiel.png'), fullPage: true });
      await page.getByRole('button', { name: 'Saisie complète' }).click();
      await page.getByLabel('Travaux réalisés depuis le dernier bail').waitFor();
      assert.ok(await visible() >= short + 15, 'tous les champs en saisie complète');
    } finally { await page.evaluate(() => localStorage.setItem('immozen:saisie-simple', '0')); }
  });

  await step('bail : date de début erronée (1990) signalée, puis corrigée avec suppression confirmée des lignes', async () => {
    await page.goto(url + '#/locataires');
    await page.getByRole('button', { name: 'Nouveau bail' }).click();
    await page.getByLabel('Bien', { exact: true }).selectOption({ label: 'Parking détenu' });
    await page.locator('.chip', { hasText: 'Léa Martin' }).click();
    await leaseNext();
    await page.getByLabel('Début du bail *').fill('0090-03-01');
    await leaseNext();
    await page.getByText(/Date improbable/).waitFor();
    await page.getByLabel('Début du bail *').fill('1990-03-01');
    await page.getByLabel('Date d’achat du bien *').fill('1990-03-01');
    await leaseFinish();
    let dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Vérifiez la date de début' }).waitFor();
    await dlg.getByRole('button', { name: 'La date est correcte, enregistrer' }).click();
    await page.getByRole('tab', { name: /^Loyers et paiements \(\d{3} mois/ }).waitFor({ timeout: 120000 });
    // un vrai paiement règle l'échéance de son mois, jamais mars 1990
    await page.getByRole('button', { name: 'Enregistrer un paiement' }).first().click();
    await page.locator('dialog[open]').getByLabel('Montant reçu').fill('100');
    await page.locator('dialog[open]').getByRole('button', { name: 'Enregistrer le paiement' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: 'Enregistrer quand même' }).click({ timeout: 2000 }).catch(() => undefined);
    await page.getByText(/^Paiement enregistré sur/).first().waitFor({ timeout: 120000 });
    {
      const snap = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!));
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).slice(0, 7);
      const last = snap.payment_allocations.at(-1);
      const ch = snap.rent_charges.find((c: { id: string }) => c.id === last.charge_id);
      assert.equal(ch.period_start.slice(0, 7), month, 'paiement affecté au mois en cours');
    }
    await page.getByRole('button', { name: 'Modifier', exact: true }).first().click();
    const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()));
    const [y, m] = today.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 2, 1));
    await page.getByLabel('Début du bail *').fill(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`);
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Modifier la date de début du bail ?' }).waitFor();
    await dlg.getByText(/supprimer définitivement \d+ échéances/).waitFor();
    await dlg.getByText(/Aucune n’a reçu de paiement/).waitFor();
    await dlg.getByRole('button', { name: /^Supprimer \d+ échéances et enregistrer$/ }).click();
    await page.getByRole('tab', { name: /^Loyers et paiements \(2 mois, 1 paiement\)/ }).waitFor({ timeout: 120000 });
    const db = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!));
    const leaseId = page.url().split('/baux/')[1]!.split(/[/?]/)[0];
    const ids = new Set(db.rent_charges.filter((c: { lease_id: string }) => c.lease_id === leaseId).map((c: { id: string }) => c.id));
    assert.equal(db.payment_allocations.filter((a: { charge_id: string }) => ids.has(a.charge_id)).reduce((t: number, a: { amount: number }) => t + a.amount, 0), 100, 'paiement rangé dans son mois');
    assert.ok(!db.rent_charges.some((c: { lease_id: string; period_start: string }) => c.lease_id === leaseId && c.period_start < '2000-01-01'), 'aucune ligne de 1990 restante (loyers ni reports)');
    // grille : statut « Réglé » et date de règlement saisis sur le mois impayé ; date du dernier paiement modifiable
    await page.getByRole('button', { name: 'Modifier en grille' }).click();
    const statusCell = page.locator('.grid-table select[aria-label^="Statut – "]').filter({ has: page.locator('option:checked', { hasText: /Impayé|Partiel reporté/ }) }).first();
    const rowName = ((await statusCell.getAttribute('aria-label')) ?? '').replace('Statut – ', '');
    await statusCell.selectOption('reglee');
    const paidDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
    await page.getByLabel(`Date de règlement – ${rowName}`).fill(paidDate);
    await page.getByRole('button', { name: 'Enregistrer (1)' }).click();
    await page.getByText('1 ligne modifiée.').first().waitFor();
    await page.getByRole('button', { name: 'Fermer la grille' }).click({ timeout: 3000 }).catch(() => undefined);
    await page.locator('table.dt-table tbody tr', { hasText: rowName.split(' – ')[0]! }).locator('.status', { hasText: /^Réglé$/ }).first().waitFor();
    // recalcul en direct, puis enregistrement automatique en quittant la ligne (ligne sans quittance)
    await page.getByRole('button', { name: 'Modifier en grille' }).click();
    const autoRow = page.locator('.grid-table tbody tr').filter({ has: page.locator('input[aria-label^="Autre somme due – "]') }).filter({ hasNotText: /Q-\d{4}-/ }).first();
    await autoRow.waitFor();
    const totalBefore = (await autoRow.locator('td.grid-recalc, td').filter({ hasText: /€/ }).allInnerTexts()).join('|');
    const other = autoRow.locator('input[aria-label^="Autre somme due – "]');
    await other.fill('7');
    await autoRow.locator('td.grid-recalc').first().waitFor({ timeout: 5000 });
    assert.notEqual((await autoRow.locator('td').filter({ hasText: /€/ }).allInnerTexts()).join('|'), totalBefore, 'total recalculé pendant la saisie');
    await page.locator('.grid-edit-bar strong').click(); // quitte la ligne
    await autoRow.getByText('Enregistrée').waitFor({ timeout: 20000 });
    await autoRow.locator('input[aria-label^="Autre somme due – "]').fill('0');
    await page.locator('.grid-edit-bar strong').click();
    await autoRow.getByText('Enregistrée').waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Fermer la grille' }).click();
    await page.locator('.grid-table').waitFor({ state: 'detached', timeout: 10000 });
  });

  await step('rendu mobile (390 px) sans défilement horizontal', async () => {
    const m = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
    const mp = await m.newPage();
    await mp.goto(url);
    await mp.evaluate((s) => localStorage.setItem('immozen:demo:v1', s), await page.evaluate(() => localStorage.getItem('immozen:demo:v1')!));
    const leasePath = leaseUrl ? '#' + leaseUrl.split('#')[1] : '#/locataires';
    for (const [path, shot] of [['', '07-mobile-tableau-de-bord'], ['#/prospection', '08-mobile-prospection'], ['#/bien/nouveau', '09-mobile-simulateur'], [`#/bien/${propertyId}`, '10-mobile-fiche'], [leasePath, '17-mobile-bail'], ['#/loyers', '18-mobile-loyers']] as const) {
      await mp.goto(url + path);
      await mp.reload();
      await mp.locator('main h1').first().waitFor();
      await noHorizontalScroll(mp);
      await mp.screenshot({ path: join(out, `${shot}.png`), fullPage: path === '#/bien/nouveau' ? false : true });
    }
    await mp.goto(url + '#/prospection');
    await mp.locator('.prop-card, .dt-card').first().waitFor();
    assert.ok(await mp.locator('.prop-card, .dt-card').count() > 0, 'cartes affichées sur mobile');
    // dossier banque depuis le menu « … » : la fenêtre s'affiche et le PDF se télécharge
    await mp.goto(url + `#/bien/${propertyId}/simulation`);
    await mp.reload();
    await mp.getByRole('button', { name: 'Autres actions' }).click();
    await mp.getByRole('button', { name: 'Dossier banque particulier' }).click();
    const mBank = mp.getByRole('dialog', { name: 'Dossier de financement · particulier' });
    await mBank.getByRole('button', { name: 'Télécharger le PDF' }).waitFor({ state: 'visible' });
    await mBank.getByLabel('Revenus nets mensuels du foyer').fill('4000');
    const [mPdf] = await Promise.all([mp.waitForEvent('download'), mBank.getByRole('button', { name: 'Télécharger le PDF' }).click()]);
    assert.match(mPdf.suggestedFilename(), /^dossier-particulier-.*\.pdf$/);
    await mp.getByRole('button', { name: 'Menu' }).click();
    await mp.locator('#main-nav.open').waitFor();
    await mp.screenshot({ path: join(out, '11-mobile-menu.png') });
    await m.close();
  });

  await step('ergonomie : simulation sur un seul écran, réglages précis repliés, étapes de la déclaration, graphique du tableau de bord', async () => {
    await page.goto(url + '#/bien/nouveau');
    await page.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    // un seul écran, sans choix de mode : l'essentiel visible, les réglages précis repliés avec leurs montants
    assert.equal(await page.getByRole('button', { name: /^Saisie (essentielle|complète)$/ }).count(), 0, 'plus de modes dans la simulation');
    const fold = (name: string) => page.locator('details.section-collapsible', { has: page.getByRole('heading', { name }) });
    for (const name of ['Estimation du prix', 'Loyer de marché', 'Acquisition', 'Financement', 'Loyers et charges', 'Suivi des actions']) {
      assert.equal(await fold(name).evaluate((d) => (d as HTMLDetailsElement).open), false, `${name} replié`);
      assert.ok((await fold(name).locator('.section-summary').innerText()).trim(), `${name} : résumé affiché`);
    }
    assert.match(await fold('Loyers et charges').locator('.section-summary').innerText(), /€/);
    assert.ok(!(await page.getByLabel('Prix proposé', { exact: true }).isVisible()), 'prix proposé replié');
    // chaque hypothèse reste accessible, à deux clics au plus
    await fold('Acquisition').locator('summary').first().click();
    await page.getByLabel('Prix proposé', { exact: true }).waitFor();
    await fold('Acquisition').getByText('Autres frais').click();
    await page.getByLabel('Frais de dossier').fill('900');
    await fold('Acquisition').locator('.more-fields summary', { hasText: '900 €' }).waitFor();
    await page.getByLabel('Frais de dossier').fill('0');
    await fold('Loyers et charges').locator('summary').first().click();
    await fold('Loyers et charges').locator('summary', { hasText: 'Autres charges' }).click();
    await page.getByLabel('Vacance locative').waitFor();
    // erreur sous le champ : titre manquant
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await page.locator('.field.has-error', { hasText: 'Titre du bien' }).getByText('Donnez un titre au bien, ou indiquez sa ville.').waitFor();
    // déclaration : bouton « Étape suivante »
    await page.goto(url + '#/declaration');
    await page.getByRole('navigation', { name: 'Étapes de la déclaration' }).getByRole('button', { name: /^Étape suivante/ }).first().click();
    // tableau de bord : loyers et dépenses sur 12 mois, avec tableau équivalent
    await page.goto(url + '#/');
    await page.getByRole('img', { name: /Loyers encaissés et dépenses payées par mois/ }).waitFor();
    await page.getByText('Voir en tableau').click();
    assert.equal(await page.locator('.cash-table tbody tr').count(), 12);
    await page.screenshot({ path: join(out, '64-tableau-de-bord-graphique.png'), fullPage: true });
    // clic sur une barre : liste filtrée sur le mois (orange → Dépenses, bleue → Loyers et paiements)
    const curMonth = await page.evaluate(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }).slice(0, 7));
    await page.getByRole('link', { name: /^Voir les dépenses de/ }).last().click();
    await page.waitForURL(new RegExp(`#/depenses\\?mois=${curMonth}$`));
    assert.equal(await page.locator('label.inline-select', { hasText: 'Période' }).locator('select').inputValue(), curMonth, 'dépenses filtrées sur le mois cliqué');
    // Dépenses : même filtre « Période » que les loyers (mois en cours, 3 derniers mois, années, un mois précis)
    const depPeriod = page.locator('label.inline-select', { hasText: 'Période' }).locator('select');
    assert.equal(await depPeriod.locator('optgroup[label="Un mois précis"] option').count() > 0, true, 'dépenses : mois précis proposés');
    await depPeriod.selectOption('mois');
    await page.locator('.figure', { hasText: 'Total ce mois-ci' }).waitFor();
    await page.goBack();
    await page.getByRole('link', { name: /^Voir les loyers de/ }).last().click();
    await page.waitForURL(new RegExp(`#/loyers\\?mois=${curMonth}$`));
    assert.equal(await page.locator('label.inline-select', { hasText: 'Période' }).locator('select').inputValue(), curMonth, 'loyers filtrés sur le mois cliqué');
    assert.equal(await page.locator('label.inline-select', { hasText: 'Afficher' }).locator('select').first().inputValue(), 'toutes');
    await page.screenshot({ path: join(out, '64b-loyers-du-mois-depuis-graphique.png'), fullPage: true });
    await page.goto(url + '#/');
    // historique des notifications : les messages passés restent consultables
    await page.getByRole('button', { name: /^Historique des notifications/ }).click();
    const hist = page.getByRole('dialog', { name: 'Historique des notifications' });
    assert.ok(await hist.locator('.history-item').count() > 0, 'historique non vide');
    await page.keyboard.press('Escape');
    // relevé bancaire : une seule entrée depuis la barre
    await page.getByRole('button', { name: 'Cherchez, ajoutez ou demandez' }).click();
    await page.getByRole('option', { name: /Relevé bancaire/ }).click();
    await page.getByRole('heading', { name: 'Importer un relevé bancaire (dépenses et loyers)' }).waitFor();
    await page.keyboard.press('Escape');
    // tickets et factures : entrée directe depuis la barre
    await page.getByRole('button', { name: 'Cherchez, ajoutez ou demandez' }).click();
    await page.getByRole('option', { name: /Ticket ou facture/ }).click();
    await page.getByRole('heading', { name: 'Scanner des tickets et factures' }).waitFor();
    await page.keyboard.press('Escape');
  });

  await step('saisie essentielle : bien ajouté en quatre informations, bien détenu, dépense par justificatif, accueil par défaut', async () => {
    const ctx2 = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 1280, height: 900 } });
    const q = await ctx2.newPage();
    await q.goto(url + '#/bien/nouveau');
    await q.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    const visible = await q.locator('main input:visible, main select:visible, main textarea:visible').count();
    assert.ok(visible <= 8, `champs visibles à l'ouverture : ${visible}`);
    assert.ok(!(await q.getByLabel('Taux du crédit').isVisible()), 'financement replié');
    await q.getByLabel('Ville').fill('Orléans');
    await q.getByLabel('Surface', { exact: true }).fill('62');
    await q.getByLabel('Prix demandé').fill('168000');
    const lev = q.locator('.levers');
    await lev.getByLabel('Loyer possible', { exact: true }).fill('820');
    const res = q.locator('.sim-results');
    await res.getByText('Est-ce une bonne affaire ?').waitFor();
    await res.getByText(/achetez autour de/).waitFor();
    // tableau : une case applique son prix et son loyer ; objectif : prix maximum ; « Annuler » absent d'un nouveau bien
    await lev.getByRole('button', { name: 'Tableau' }).click();
    assert.equal(await lev.locator('.lever-grid td button[aria-pressed=true]').count(), 1, 'combinaison actuelle repérée');
    await lev.locator('.lever-grid tbody tr').first().locator('td button').last().click();
    assert.match(await lev.locator('.lever-grid [aria-pressed=true]').innerText(), /€/);
    await lev.getByRole('button', { name: 'Objectif' }).click();
    await lev.getByLabel('Loyer possible', { exact: true }).fill('820');
    await lev.getByRole('button', { name: 'Simuler ce prix' }).click();
    await res.getByText('Il vous reste').waitFor();
    assert.equal(await lev.getByRole('button', { name: 'Annuler mes essais' }).count(), 0);
    await lev.getByRole('button', { name: /^Demandé/ }).click();
    await res.getByText('Il vous manque').waitFor();
    await q.screenshot({ path: join(out, '70-ajouter-un-bien-essentiel.png'), fullPage: true });
    await q.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await q.getByRole('heading', { name: 'Modifier « Appartement 62 m², Orléans »' }).waitFor();
    // les rubriques repliées s'ouvrent au besoin
    await q.locator('details', { has: q.getByRole('heading', { name: 'Financement' }) }).locator('summary').first().click();
    await q.getByLabel('Taux du crédit').waitFor();
    // projet rouvert : curseurs en premier, essais annulables
    await q.reload();
    const slider = q.getByRole('slider', { name: 'Régler le prix au curseur' });
    await slider.waitFor();
    assert.ok(!(await q.getByLabel('Prix demandé').isVisible()), 'fiche repliée');
    await slider.focus();
    await q.keyboard.press('ArrowLeft');
    assert.match((await q.getByLabel('Prix d’achat', { exact: true }).inputValue()).replace(/\s/g, ''), /^167000$/);
    await q.getByRole('button', { name: 'Annuler mes essais' }).click();
    await q.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await q.getByText('Bien et simulation enregistrés.').first().waitFor();
    const stored = await q.evaluate(() => { const d = JSON.parse(localStorage.getItem('immozen:demo:v1')!); const p = d.properties[0]; return { n: d.properties.length, price: p.asking_price, offer: p.offer_price, rent: p.estimated_rent, s: p.surface }; });
    assert.deepEqual(stored, { n: 1, price: 168000, offer: 168000, rent: 820, s: 62 });
    // bien déjà détenu : même principe
    await q.goto(url + '#/bien/nouveau');
    await q.getByRole('button', { name: 'Il est déjà à moi' }).click();
    await q.getByRole('heading', { name: 'Ajouter un bien détenu' }).waitFor();
    await q.getByLabel('Ville').fill('Tours');
    await q.getByLabel('Surface', { exact: true }).fill('30');
    await q.getByLabel('Loyer hors charges').fill('500');
    assert.ok(!(await q.getByLabel('Montant emprunté').isVisible()), 'crédit replié');
    await q.screenshot({ path: join(out, '71-ajouter-un-bien-detenu-essentiel.png'), fullPage: true });
    await q.getByRole('button', { name: 'Enregistrer et fermer' }).click();
    await q.getByRole('heading', { name: 'Appartement 30 m², Tours' }).waitFor();
    // dépense : justificatif d'abord, quatre champs, le reste replié
    await q.goto(url + '#/depenses');
    await q.getByRole('button', { name: 'Ajouter une dépense' }).first().click();
    const dlg = q.locator('dialog[open]');
    await dlg.getByLabel('Photo ou PDF du justificatif').waitFor();
    assert.ok(!(await dlg.getByLabel('Fournisseur').isVisible()), 'détails repliés');
    await dlg.getByLabel('Montant TTC').fill('85');
    await q.screenshot({ path: join(out, '72-depense-essentielle.png') });
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await q.getByText('Dépense enregistrée.').first().waitFor();
    // accueil : une action, trois chiffres au plus, le détail replié et mémorisé
    await q.goto(url + '#/');
    await q.getByRole('heading', { name: 'Bonjour, rien d’urgent' }).waitFor();
    await q.locator('.next-action').getByText('Pour avancer').waitFor();
    assert.ok(await q.locator('.figures-main .figure').count() <= 3);
    assert.ok(!(await q.locator('.cash-chart').isVisible()), 'graphique replié par défaut');
    await q.getByText('Tous les chiffres et le graphique').click();
    await q.locator('.cash-chart').waitFor();
    await q.reload();
    await q.locator('.cash-chart').waitFor();
    await ctx2.close();
  });

  await step('signature électronique du bail : signature du bailleur, lien du locataire, code, horodatage, bail signé et suivi', async () => {
    const draw = async (p: Page, canvas: import('playwright').Locator) => {
      const b = (await canvas.boundingBox())!;
      await p.mouse.move(b.x + 30, b.y + b.height * 0.6);
      await p.mouse.down();
      for (let i = 1; i <= 24; i++) await p.mouse.move(b.x + 30 + i * 12, b.y + b.height * (0.5 + 0.25 * Math.sin(i / 2)));
      await p.mouse.up();
    };
    await page.goto(leaseUrl + '/contrat');
    await page.getByRole('heading', { name: 'Contrat de bail', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Signer et envoyer pour signature électronique' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Signer et envoyer le bail' }).waitFor();
    assert.ok(await dlg.getByRole('button', { name: 'Signer et envoyer' }).isDisabled(), 'signature du bailleur obligatoire');
    await draw(page, dlg.locator('.sign-pad canvas'));
    await dlg.getByRole('button', { name: 'Enregistrer ma signature' }).click();
    await dlg.getByRole('img', { name: 'Votre signature enregistrée' }).waitFor();
    await dlg.getByLabel(/J’ai relu le contrat et je le signe/).check();
    await dlg.getByRole('button', { name: 'Signer et envoyer' }).click();
    await dlg.getByText(/Votre signature est apposée/).waitFor();
    await page.screenshot({ path: join(out, '66-signature-envoi.png'), fullPage: true });
    const link = await dlg.getByRole('textbox', { name: /Lien de signature de/ }).first().inputValue();
    assert.match(link, /#\/signer\?jeton=[\w-]{43}$/);
    await dlg.getByRole('button', { name: 'Terminer' }).click();
    await page.locator('.sign-request').getByText('En cours').waitFor();
    await page.locator('.sign-request').getByText(/Signé le \d{2}\/\d{2}\/\d{4} à \d{2}:\d{2}:\d{2}/).first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Signer et envoyer pour signature électronique' }).count(), 0, 'une seule signature en cours par bail');

    // le locataire ouvre son lien (sans compte), lit le bail, reçoit son code et signe
    const tp = await ctx.newPage();
    await tp.goto(link);
    await tp.getByText('Recevoir votre code').waitFor();
    assert.ok(await tp.getByRole('button', { name: 'Recevoir mon code' }).isDisabled(), 'lecture du bail avant le code');
    const [popup] = await Promise.all([tp.waitForEvent('popup'), tp.getByRole('button', { name: 'Ouvrir le bail' }).click()]);
    await popup.close();
    await tp.getByRole('button', { name: 'Recevoir mon code' }).click();
    const info = await tp.getByText(/Mode démonstration : votre code est \d{6}/).innerText();
    const code = /(\d{6})/.exec(info)![1]!;
    await tp.getByLabel('Code reçu par e-mail').fill(code === '000000' ? '111111' : '000000');
    await draw(tp, tp.locator('.sign-pad canvas'));
    await tp.getByLabel(/J’ai lu l’intégralité du bail/).check();
    await tp.getByRole('button', { name: 'Signer le bail' }).click();
    await tp.getByText('Code incorrect.').waitFor();
    await tp.getByLabel('Code reçu par e-mail').fill(code);
    await tp.getByRole('button', { name: 'Signer le bail' }).click();
    await tp.getByText(/Bail signé par toutes les parties/).waitFor();
    await tp.getByRole('button', { name: 'Télécharger le bail signé' }).waitFor();
    await tp.screenshot({ path: join(out, '67-signature-locataire.png'), fullPage: true });
    await tp.close();

    // suivi : signé par tous, bail signé rangé dans les documents, PDF scellé avec dossier de preuve
    await page.goto(url + '#/signatures');
    await page.getByRole('heading', { name: 'Signatures électroniques' }).waitFor();
    const card = page.locator('.sign-request').filter({ hasNotText: 'Pouvoir pour les formalités' }).first();
    await card.getByText('Signé par tous').waitFor();
    assert.equal(await card.getByText(/^Signé le \d{2}\/\d{2}\/\d{4} à \d{2}:\d{2}:\d{2} \(heure de Paris\)$/).count(), await card.locator('.sign-signers li').count(), 'date et heure pour chaque signataire');
    await card.getByRole('button', { name: /Journal horodaté/ }).click();
    await card.getByRole('cell', { name: 'Code erroné saisi' }).waitFor();
    await page.screenshot({ path: join(out, '68-signatures-suivi.png'), fullPage: true });
    const signed = await page.evaluate(() => {
      const d = JSON.parse(localStorage.getItem('immozen:demo:esign')!);
      const r = d.requests.at(-1);
      const file = localStorage.getItem('immozen:demo:file:' + r.signed_path) ?? '';
      const docs = JSON.parse(localStorage.getItem('immozen:demo:v1')!).documents.filter((x: { storage_path: string }) => x.storage_path === r.signed_path);
      return { status: r.status, pdf: atob(file.split(',')[1] ?? ''), pages: (atob(file.split(',')[1] ?? '').match(/\/Type \/Page\b/g) ?? []).length, docs: docs.length, shared: docs[0]?.shared_with_tenant };
    });
    assert.equal(signed.status, 'signe');
    assert.ok(signed.pdf.startsWith('%PDF-') && signed.pages >= 3, `PDF scellé avec dossier de preuve (${signed.pages} pages)`);
    assert.equal(signed.docs, 1);
    assert.equal(signed.shared, true, 'bail signé partagé dans l’espace locataire');
  });

  await step('candidatures : lien public, colocataires, garant Visale, justificatifs, bail généré en un clic', async () => {
    await page.goto(url + '#/candidatures');
    await page.getByRole('heading', { name: 'Candidatures', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Créer un lien' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByRole('heading', { name: 'Nouveau lien de candidature' }).waitFor();
    await dlg.getByLabel('Titre affiché aux candidats *').fill('T2 lumineux – candidatures');
    await dlg.getByLabel('Location').selectOption('vide');
    await dlg.getByLabel('Loyer hors charges').fill('900');
    await dlg.getByLabel('Provision sur charges').fill('60');
    await dlg.getByLabel('Dépôt de garantie').fill('2000');
    await dlg.getByLabel('Locataires').selectOption('2');
    await dlg.getByRole('button', { name: 'Créer le lien' }).click();
    await dlg.getByText(/au plus \(un mois de loyer hors charges\)/).waitFor();
    await dlg.getByLabel('Dépôt de garantie').fill('900');
    await dlg.getByRole('button', { name: 'Créer le lien' }).click();
    await page.locator('.apply-links').getByText('T2 lumineux – candidatures').waitFor();
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem('immozen:demo:candidatures')!).links[0].token as string);
    assert.match(token, /^[0-9a-f]{64}$/);

    // le candidat (sans compte) remplit le formulaire et dépose ses justificatifs
    const cp = await ctx.newPage();
    await cp.goto(url + '#/candidater?lien=' + token);
    await cp.getByRole('heading', { name: 'T2 lumineux – candidatures' }).waitFor();
    await cp.getByText(/soit 960 € par mois/).waitFor();
    const pdf = (n: string) => ({ name: n, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 justificatif ' + n) });
    const c1 = cp.locator('fieldset.apply-person').first();
    await c1.getByLabel('Prénom *', { exact: true }).first().fill('Inès');
    await c1.getByLabel('Nom *', { exact: true }).first().fill('Candidate');
    await c1.getByLabel('E-mail *', { exact: true }).first().fill('ines@example.test');
    await c1.getByLabel('Téléphone *', { exact: true }).first().fill('06 11 22 33 44');
    await c1.getByLabel('Situation professionnelle *').first().selectOption('cdi');
    await c1.getByLabel('Revenus nets *').first().fill('32000');
    await c1.getByLabel('Revenus exprimés').first().selectOption('annuel');
    await c1.getByLabel('Type de justificatif').first().selectOption('identite');
    await c1.locator('input[type=file]').first().setInputFiles(pdf('cni.pdf'));
    await c1.getByLabel('Type de justificatif').first().selectOption('bulletins_salaire');
    await c1.locator('input[type=file]').first().setInputFiles([pdf('paie-10.pdf'), pdf('paie-11.pdf'), pdf('paie-12.pdf')]);
    await c1.getByText('paie-12.pdf').waitFor();
    await c1.getByRole('button', { name: 'Ajouter un garant' }).click();
    const g = c1.locator('fieldset.apply-guarantor');
    await g.getByLabel('Type de garantie').selectOption('visale');
    await g.getByLabel('Numéro du visa Visale *').fill('V000123456');
    await g.locator('input[type=file]').setInputFiles(pdf('visa-visale.pdf'));
    await cp.getByRole('button', { name: 'Envoyer ma candidature' }).click();
    await cp.getByText('Cochez la case pour envoyer votre dossier.').waitFor();
    await cp.getByLabel(/J’atteste l’exactitude des informations/).check();
    await cp.screenshot({ path: join(out, '69-candidature-formulaire.png'), fullPage: true });
    await cp.getByRole('button', { name: 'Envoyer ma candidature' }).click();
    await cp.getByRole('heading', { name: 'Candidature envoyée' }).waitFor();
    await cp.close();

    // le bailleur voit le dossier et génère le bail en un clic
    await page.goto(url + '#/candidatures');
    await page.reload();
    const card = page.locator('.apply-card').first();
    await card.getByText('Inès Candidate').waitFor();
    await card.getByText(/taux d’effort 36 %/).waitFor();
    await card.getByText(/Suppression automatique le/).waitFor();
    await card.getByRole('button', { name: 'Voir le dossier' }).click();
    await card.getByText('visa-visale.pdf').waitFor();
    assert.equal(await card.locator('.apply-file-list li').count(), 5, 'cinq justificatifs reçus');
    await page.screenshot({ path: join(out, '69b-candidatures-bailleur.png'), fullPage: true });
    await card.getByRole('button', { name: 'Générer le bail' }).click();
    const conf = page.locator('dialog[open]');
    await conf.getByText(/Garant : garantie Visale \(Action Logement\), visa n° V000123456/).waitFor();
    await conf.getByRole('button', { name: 'Générer le bail' }).click();
    await page.getByRole('heading', { name: 'Contrat de bail', exact: true }).waitFor();
    await page.getByText('Inès Candidate').first().waitFor();
    const lease = await page.evaluate(() => {
      const db = JSON.parse(localStorage.getItem('immozen:demo:v1')!);
      const l = db.leases.at(-1);
      const t = db.tenants.find((x: { email: string }) => x.email === 'ines@example.test');
      return { rent: l.rent_hc, deposit: l.deposit_amount, guarantor: l.contract?.guarantor, linked: db.lease_tenants.some((x: { lease_id: string; tenant_id: string }) => x.lease_id === l.id && x.tenant_id === t?.id), phone: t?.phone };
    });
    assert.deepEqual(lease, { rent: 900, deposit: 900, guarantor: 'garantie Visale (Action Logement), visa n° V000123456', linked: true, phone: '06 11 22 33 44' });
    await page.goto(url + '#/candidatures');
    await page.reload();
    await page.getByRole('tab', { name: /Retenues \(1\)/ }).click();
    await page.locator('.apply-card').getByRole('button', { name: 'Ouvrir le bail' }).waitFor();
  });

  await step('ergonomie : choix du profil à l’arrivée, étapes adaptées', async () => {
    const c2 = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 1360, height: 900 } });
    const p2 = await c2.newPage();
    await p2.goto(url);
    await p2.getByRole('heading', { name: 'Commencez par un premier bien' }).waitFor();
    await p2.getByRole('button', { name: /J’investis en société ou j’ai plusieurs biens/ }).waitFor();
    await p2.getByRole('button', { name: /Je cherche mon premier investissement/ }).click();
    await p2.getByRole('heading', { name: 'Ajouter un projet d’achat' }).waitFor();
    await p2.getByLabel('Ville').fill('Orléans');
    await p2.getByText(/Enregistré à/).waitFor();
    await p2.goto(url + '#/');
    const sec = p2.locator('section.start-list');
    // étape faite : masquée de la liste (barre de progression), toujours présente dans la page
    await sec.getByText('Lancer la simulation de rentabilité').waitFor({ state: 'attached' });
    await sec.getByText(/Profil : Je cherche mon premier investissement/).waitFor();
    await p2.screenshot({ path: join(out, '65-profil-prospection.png'), fullPage: true });
    await c2.close();
  });

  await step('application Android (Play Store) : aucun achat ni lien vers les formules', async () => {
    const a = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const ap = await a.newPage();
    await ap.goto(url + '#/abonnement');
    await ap.getByRole('heading', { name: 'Ma formule' }).waitFor();
    assert.equal(await ap.getByRole('heading', { name: /Choisir une formule|Changer de formule/ }).count(), 1, 'navigateur : formules proposées');
    await ap.goto(url + '?source=android#/abonnement');
    await ap.getByRole('heading', { name: 'Application Android' }).waitFor();
    assert.equal(await ap.getByRole('heading', { name: /Choisir une formule|Changer de formule|Pack fiscal/ }).count(), 0, 'Android : aucune formule à acheter');
    assert.equal(await ap.getByRole('button', { name: /Choisir|Passer à|Ouvrir l’espace client/ }).count(), 0, 'Android : aucun bouton de paiement');
    // l'URL de démarrage est mémorisée : la navigation suivante reste en mode Android
    await ap.goto(url + '#/abonnement');
    await ap.getByRole('heading', { name: 'Application Android' }).waitFor();
    await ap.screenshot({ path: join(out, '70-android-abonnement.png'), fullPage: true });
    await a.close();
  });

  await step('partage Android : texte ou captures reçus par « Partager » › fiche remplie', async () => {
    const a = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const ap = await a.newPage();
    await ap.goto(url + '?source=android');
    await ap.getByText('Mode démonstration').first().waitFor();
    // le service worker doit contrôler la page pour recevoir l'envoi (share_target en POST)
    await ap.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });
    const share = async (fields: Record<string, string>, image?: boolean) => {
      await ap.evaluate(async ({ fields, image }) => {
        const f = document.createElement('form');
        f.method = 'post'; f.enctype = 'multipart/form-data'; f.action = 'partage';
        for (const [k, v] of Object.entries(fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.append(i); }
        if (image) {
          // capture longue (« Capturer plus ») : 1 080 × 7 000 px, découpée avant la lecture
          const c = document.createElement('canvas'); c.width = 1080; c.height = 7000;
          const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 1080, 7000); g.fillStyle = '#000'; g.font = '48px sans-serif';
          for (let y = 100; y < 7000; y += 400) g.fillText(`Ligne ${y}`, 40, y);
          const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/png'));
          const dt = new DataTransfer(); dt.items.add(new File([blob], 'capture.png', { type: 'image/png' }));
          const i = document.createElement('input'); i.type = 'file'; i.name = 'captures'; i.files = dt.files; f.append(i);
        }
        document.body.append(f); f.submit();
      }, { fields, image: !!image });
    };
    // texte partagé (sans lien) : analysé et repris dans la nouvelle fiche
    await share({ title: 'Annonce', text: ['Maison 4 pièces 95 m²', 'Nantes (44000)', '310 000 €', 'DPE : D'].join('\n'), url: '' });
    await ap.waitForURL(/depuis=partage/);
    await ap.getByText(/reprises? de l’annonce/).first().waitFor();
    assert.equal(await ap.getByLabel(/^Titre du bien/).first().inputValue(), 'Maison 4 pièces 95 m²');
    assert.equal(await ap.getByLabel('Surface', { exact: true }).first().inputValue(), '95');
    assert.equal(await ap.getByLabel('Code postal').first().inputValue(), '44000');
    await ap.screenshot({ path: join(out, '71-partage-texte.png'), fullPage: true });
    // capture partagée : proposée à la lecture assistée (indisponible en démonstration)
    await ap.goto(url + '#/prospection');
    await share({ title: '', text: '', url: '' }, true);
    await ap.waitForURL(/depuis=partage/);
    await ap.getByText('La lecture des captures n’est pas disponible ici').waitFor();
    await ap.getByRole('img', { name: 'Capture 1' }).waitFor();
    const parts = await ap.getByRole('img', { name: /^Capture \d+$/ }).count();
    assert.ok(parts >= 4 && parts <= 8, `capture longue découpée en ${parts} morceaux`);
    assert.equal(await ap.evaluate(async () => (await caches.keys()).includes('immozen-partage')), false, 'partage effacé après lecture');
    await a.close();
  });

  await step('logement acheté occupé : mois de l’achat au prorata, à encaisser, sans relance ni quittance', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'fr-FR' });
    try {
      const p = await ctx.newPage();
      await p.goto(url + '#/parametres');
      await p.getByRole('button', { name: 'Ajouter des données d’exemple' }).click();
      await p.getByText('Données d’exemple ajoutées.').waitFor();
      await p.evaluate(() => {
        const k = 'immozen:demo:v1';
        const d = JSON.parse(localStorage.getItem(k)!);
        const t = new Date().toISOString();
        const user_id = d.properties[0].user_id;
        const base = { user_id, version: 1, created_at: t, updated_at: t };
        const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()).split('-').map(Number) as [number, number];
        const bought = `${new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 7)}-12`;
        d.properties.push({ ...d.properties[0], id: 'oc-b', title: 'T2 acheté occupé', status: 'acquis', usage: 'locatif', acquired_at: bought, follow_up_date: null, visit_at: null, next_action: null, primary_scenario_id: null });
        d.leases.push({ ...base, id: 'oc-l', property_id: 'oc-b', label: null, furnished: false, start_date: '2019-05-01', end_date: null, rent_hc: 700, charges_amount: 50, charges_mode: 'provision', deposit_amount: 700, payment_day: 1,
          landlord_name: 'Bailleur Exemple', landlord_address: null, owner_confirmation_email: false, receipt_auto_send: false, reminder_enabled: false, reminder_delay_days: 10, notes: null });
        d.tenants.push({ ...base, id: 'oc-t', first_name: 'Marc', last_name: 'Exemple', email: null, phone: null, notes: null, archived_at: null });
        d.lease_tenants.push({ lease_id: 'oc-l', tenant_id: 'oc-t', user_id, left_on: null, created_at: t });
        localStorage.setItem(k, JSON.stringify(d));
      });
      await p.goto(url + '#/loyers');
      await p.reload();
      await p.waitForFunction(() => JSON.parse(localStorage.getItem('immozen:demo:v1')!).rent_charges.filter((c: { lease_id: string }) => c.lease_id === 'oc-l').length >= 3);
      await p.goto(url + '#/baux/oc-l');
      const row = p.locator('table.dt-table tbody tr', { hasText: 'mois de l’achat au prorata' });
      await row.getByText('À encaisser', { exact: true }).waitFor();
      assert.equal(await p.locator('table.dt-table tbody tr', { hasText: '2019' }).count(), 0, 'aucun mois d’avant l’achat');
      await p.screenshot({ path: join(out, '99-mois-achat-prorata.png'), fullPage: true });
      await row.getByRole('button', { name: 'Enregistrer un paiement' }).click();
      const dlg = p.locator('dialog[open]');
      assert.equal(await dlg.getByLabel(/Émettre la quittance/).count(), 0, 'pas de quittance proposée');
      await dlg.getByRole('button', { name: 'Enregistrer le paiement' }).click();
      await row.getByText('Réglé', { exact: true }).waitFor();
      assert.equal(await row.getByRole('button', { name: /quittance/i }).count(), 0, 'réglé, toujours sans quittance');
    } finally { await ctx.close(); }
  });

  await step('déconnexion : purge des données locales privées', async () => {
    await page.goto(url);
    await page.evaluate(() => localStorage.setItem('immozen:cache:test', '{"x":1}'));
    await page.getByRole('button', { name: /Mon compte/ }).click(); // menu du compte (en haut à droite)
    await page.getByRole('menuitem', { name: 'Déconnexion' }).click();
    await page.getByRole('heading', { name: 'Connexion' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('immozen:cache:test')), null);
  });

  await step('aucune erreur JavaScript', async () => {
    assert.deepEqual(errors.filter((e) => !/favicon|ERR_FILE_NOT_FOUND/.test(e)), [], errors.join(' | '));
  });

  void duplicateOk;
  await browser.close();
  close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} étapes réussies`);
  if (failed.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
