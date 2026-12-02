// Vérification quotidienne de l'indexation Google (Search Console) des pages du plan du site.
// - inspecte chaque URL de site/sitemap.xml (API d'inspection d'URL de la Search Console) ;
// - renvoie le plan du site à Google (API Sitemaps) ;
// - écrit un récapitulatif (résumé du workflow GitHub) et tient à jour un ticket GitHub « Indexation Google »
//   tant que des pages ne sont pas indexées (GitHub envoie alors une notification par e-mail).
// Google ne propose pas d'API pour « Demander l'indexation » (réservée aux offres d'emploi et vidéos en direct) :
// les pages listées dans le ticket se relancent à la main dans la Search Console.
//
// Variables d'environnement :
//   GSC_SERVICE_ACCOUNT  contenu JSON de la clé du compte de service (autorisation « Complète » sur la propriété)
//   GSC_SITE             facultatif : propriété Search Console (sc-domain:immo-zen.fr ou https://immo-zen.fr/) ; sinon trouvée automatiquement
//   GITHUB_TOKEN, GITHUB_REPOSITORY  facultatifs : ticket GitHub ; GITHUB_STEP_SUMMARY : résumé du workflow
// Usage : node scripts/indexation-google.mjs [--dry-run]  (--dry-run : n'envoie pas le plan du site et ne touche pas au ticket)
import { createSign } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');
const SITE_HOST = 'immo-zen.fr';
const SITEMAP = `https://${SITE_HOST}/sitemap.xml`;
const ISSUE_TITLE = 'Indexation Google : pages non indexées';

const b64url = (b) => Buffer.from(b).toString('base64url');

async function accessToken() {
  const raw = process.env.GSC_SERVICE_ACCOUNT;
  if (!raw) throw new Error('Secret GSC_SERVICE_ACCOUNT absent');
  const key = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/webmasters', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(key.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Jeton Google refusé : ${j.error_description ?? j.error ?? res.status}`);
  return { token: j.access_token, email: key.client_email };
}

async function google(token, url, init = {}) {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${res.status} ${body.error?.message ?? text}`);
  return body;
}

async function findSite(token, email) {
  if (process.env.GSC_SITE) return process.env.GSC_SITE;
  const { siteEntry = [] } = await google(token, 'https://www.googleapis.com/webmasters/v3/sites');
  const ok = siteEntry.filter((s) => s.permissionLevel !== 'siteUnverifiedUser');
  const pick = ok.find((s) => s.siteUrl === `sc-domain:${SITE_HOST}`) ?? ok.find((s) => s.siteUrl.replace(/^https?:\/\/(www\.)?/, '').startsWith(SITE_HOST));
  if (!pick) throw new Error(`Aucune propriété ${SITE_HOST} accessible pour ${email} : ajoutez ce compte dans Search Console → Paramètres → Utilisateurs et autorisations`);
  return pick.siteUrl;
}

const sitemapUrls = () => [...readFileSync(join(root, 'site/sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

const COVERAGE_FR = {
  'Submitted and indexed': 'Envoyée et indexée',
  'Indexed, not submitted in sitemap': 'Indexée, absente du plan du site',
  'Discovered - currently not indexed': 'Détectée, actuellement non indexée',
  'Crawled - currently not indexed': 'Explorée, actuellement non indexée',
  'URL is unknown to Google': 'Inconnue de Google',
  'Duplicate without user-selected canonical': 'Doublon sans URL canonique sélectionnée',
  'Duplicate, Google chose different canonical than user': 'Doublon : Google a choisi une autre URL canonique',
  'Alternate page with proper canonical tag': 'Page alternative avec balise canonique correcte',
  'Page with redirect': 'Page avec redirection',
  'Excluded by ‘noindex’ tag': 'Exclue par la balise « noindex »',
  'Not found (404)': 'Introuvable (404)',
};
const fr = (s) => COVERAGE_FR[s] ?? s ?? '—';

async function main() {
  const { token, email } = await accessToken();
  const site = await findSite(token, email);
  const urls = sitemapUrls();
  const rows = [];
  for (const url of urls) {
    try {
      const r = await google(token, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        method: 'POST', body: JSON.stringify({ inspectionUrl: url, siteUrl: site, languageCode: 'fr-FR' }),
      });
      const s = r.inspectionResult?.indexStatusResult ?? {};
      rows.push({ url, indexed: s.verdict === 'PASS', coverage: fr(s.coverageState), crawl: s.lastCrawlTime?.slice(0, 10) ?? '—' });
    } catch (e) {
      rows.push({ url, indexed: false, coverage: `Erreur d'inspection : ${e.message}`, crawl: '—' });
    }
  }

  let sitemapNote = 'non renvoyé (essai à blanc)';
  if (!DRY) {
    try {
      await google(token, `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/sitemaps/${encodeURIComponent(SITEMAP)}`, { method: 'PUT' });
      sitemapNote = 'renvoyé à Google';
    } catch (e) { sitemapNote = `échec du renvoi : ${e.message}`; }
  }

  const missing = rows.filter((r) => !r.indexed);
  const day = new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  const short = (u) => u.replace(`https://${SITE_HOST}`, '') || '/';
  const table = (list) => ['| Page | État | Dernière exploration |', '| --- | --- | --- |', ...list.map((r) => `| [${short(r.url)}](${r.url}) | ${r.coverage} | ${r.crawl} |`)].join('\n');
  const report = [
    `## Indexation Google du ${day}`,
    `Propriété : \`${site}\` · ${rows.length - missing.length} pages indexées sur ${rows.length} · plan du site ${sitemapNote}.`,
    missing.length ? `### Pages non indexées (${missing.length})\n\n${table(missing)}\n\nPour chacune : Search Console → « Inspecter n'importe quelle URL » → « Demander l'indexation » (une dizaine par jour au plus). Une page « Détectée » ou « Explorée, non indexée » demande souvent surtout du temps, des liens internes ou un contenu plus complet.` : 'Toutes les pages du plan du site sont indexées.',
    `<details><summary>Toutes les pages</summary>\n\n${table(rows)}\n\n</details>`,
  ].join('\n\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
  if (!DRY) await syncIssue(missing.length, report);
}

// Un seul ticket ouvert tant que des pages manquent : créé ou mis à jour, fermé quand tout est indexé.
async function syncIssue(missingCount, report) {
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = process.env.GITHUB_TOKEN;
  if (!repo || !gh) return;
  const api = (path, init = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${gh}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' } }).then((r) => r.json());
  const open = (await api(`/issues?state=open&per_page=100`)).filter?.((i) => i.title === ISSUE_TITLE && !i.pull_request) ?? [];
  if (missingCount > 0) {
    if (open[0]) await api(`/issues/${open[0].number}`, { method: 'PATCH', body: JSON.stringify({ body: report }) });
    else await api('/issues', { method: 'POST', body: JSON.stringify({ title: ISSUE_TITLE, body: report }) });
  } else {
    for (const i of open) {
      await api(`/issues/${i.number}/comments`, { method: 'POST', body: JSON.stringify({ body: 'Toutes les pages du plan du site sont désormais indexées : ticket fermé automatiquement.' }) });
      await api(`/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
