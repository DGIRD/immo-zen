// Test de l'extension « Immo-Zen : ajout d'annonces » chargée dans Chrome (Chrome for Testing ou Chromium).
// Prérequis : npm run build (application en mode démonstration dans dist/app).
// L'extension est copiée et autorisée en plus sur 127.0.0.1 (application et fausse annonce servies localement).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { cp, mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';

const root = new URL('../../', import.meta.url).pathname;
const out = join(root, 'test-results');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

function listen(handler: Parameters<typeof createServer>[1]): Promise<{ url: string; server: Server }> {
  const server = createServer(handler);
  return new Promise((r) => server.listen(0, '127.0.0.1', () => { const a = server.address(); r({ url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/`, server }); }));
}

// annonce dont le contenu n'arrive qu'après le chargement (comme sur les portails), puis une page « captcha »
const LISTING = `<!doctype html><html><head><title>Vente maison 6 pièces 140 m² Le Mans</title>
<script type="application/ld+json">{"@type":"SingleFamilyResidence","name":"Maison familiale 6 pièces avec jardin","numberOfRooms":6,
"floorSize":{"value":140},"address":{"postalCode":"72000","addressLocality":"Le Mans"},"offers":{"@type":"Offer","price":"265000"}}</script></head>
<body><div id="app">Chargement…</div><script>setTimeout(()=>{document.getElementById('app').innerText='Maison 6 pièces 140 m²\\nLe Mans (72000)\\n265 000 €\\nDPE : E\\nTaxe foncière : 1 900 €\\n'+'Belle maison familiale, jardin arboré, garage. '.repeat(20)},800)</script></body></html>`;

async function main() {
  const dist = join(root, 'dist');
  const app = await listen(async (req, res) => {
    let p = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(dist, p));
    if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
    try { const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(b); }
    catch { res.writeHead(404).end(); }
  });
  const portal = await listen((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LISTING); });

  const ext = await mkdtemp(join(tmpdir(), 'immozen-ext-'));
  await cp(join(root, 'extension'), ext, { recursive: true });
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  manifest.host_permissions.push('http://127.0.0.1/*');
  manifest.content_scripts[0].matches.push('http://127.0.0.1/*');
  await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest));

  const ctx = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'immozen-profil-')), {
    executablePath: process.env.CHROMIUM_PATH, headless: false,
    args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  let failed = 0;
  try {
    const page = ctx.pages()[0] ?? await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(app.url + 'app/#/prospection');
    await page.waitForFunction(() => !!document.documentElement.dataset.immozenExtension, null, { timeout: 15000 });
    console.log('OK   extension détectée par l’application');

    await page.getByRole('button', { name: 'Ajouter depuis une annonce' }).click();
    const dlg = page.getByRole('dialog', { name: 'Ajouter depuis une annonce' });
    await dlg.getByText('Extension Immo-Zen installée').waitFor();
    await dlg.getByLabel('Lien de l’annonce').fill(portal.url + 'annonces/achat/maison/le-mans-72/123.htm');
    await dlg.getByRole('button', { name: 'Lire l’annonce' }).click();
    await page.getByText(/reprises? de l’annonce/).first().waitFor({ timeout: 60000 });
    // saisie essentielle (par défaut) : prix et surface remplis sans rien ouvrir ; le reste se voit en saisie complète
    assert.match((await page.getByLabel('Prix demandé').inputValue()).replace(/\s/g, ''), /^265000/);
    await page.getByRole('button', { name: 'Saisie complète' }).click();
    assert.equal(await page.getByLabel('Titre du bien *').inputValue(), 'Maison familiale 6 pièces avec jardin');
    assert.equal(await page.getByLabel('Code postal').inputValue(), '72000');
    assert.equal(await page.getByLabel('Pièces').inputValue(), '6');
    assert.equal(await page.getByLabel('DPE').inputValue(), 'E', 'texte chargé après coup par la page');
    assert.equal(await page.getByLabel('Type', { exact: true }).inputValue(), 'maison');
    assert.match((await page.getByLabel('Prix affiché, frais d’agence inclus').inputValue()).replace(/\s/g, ''), /^265000/);
    assert.equal(ctx.pages().length, 1, 'onglet de lecture refermé');
    await mkdir(out, { recursive: true });
    await page.screenshot({ path: join(out, 'extension-annonce.png'), fullPage: true });
    console.log('OK   lien collé : annonce lue dans le navigateur, fiche remplie, onglet refermé');
    assert.deepEqual(errors, []);
    console.log('OK   aucune erreur JavaScript');
  } catch (e) {
    failed++;
    console.error('ÉCHEC', e);
  } finally {
    await ctx.close();
    app.server.close(); portal.server.close();
  }
  if (failed) process.exit(1);
}
void main();
