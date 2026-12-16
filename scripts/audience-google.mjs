// Rapport d'audience Google (Search Console, API Search Analytics) : clics, impressions, CTR et position
// par semaine, par requête et par page, et requêtes proches de la première page (positions 8 à 30).
// Écrit un récapitulatif dans le résumé du workflow GitHub et le fichier audience-google.json (artefact).
// Mêmes prérequis que scripts/indexation-google.mjs (secret GSC_SERVICE_ACCOUNT, variable facultative GSC_SITE).
// Usage : node scripts/audience-google.mjs [--jours=90]
import { createSign } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';

const SITE_HOST = 'immo-zen.fr';
const JOURS = Number(process.argv.find((a) => a.startsWith('--jours='))?.split('=')[1] ?? 90);
const b64url = (b) => Buffer.from(b).toString('base64url');

async function accessToken() {
  const raw = process.env.GSC_SERVICE_ACCOUNT;
  if (!raw) throw new Error('Secret GSC_SERVICE_ACCOUNT absent');
  const key = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(key.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Jeton Google refusé : ${j.error_description ?? j.error ?? res.status}`);
  return j.access_token;
}

async function google(token, url, body) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${res.status} ${json.error?.message ?? text}`);
  return json;
}

async function findSite(token) {
  if (process.env.GSC_SITE) return process.env.GSC_SITE;
  const { siteEntry = [] } = await google(token, 'https://www.googleapis.com/webmasters/v3/sites');
  const ok = siteEntry.filter((s) => s.permissionLevel !== 'siteUnverifiedUser');
  const pick = ok.find((s) => s.siteUrl === `sc-domain:${SITE_HOST}`) ?? ok.find((s) => s.siteUrl.replace(/^https?:\/\/(www\.)?/, '').startsWith(SITE_HOST));
  if (!pick) throw new Error(`Aucune propriété ${SITE_HOST} accessible`);
  return pick.siteUrl;
}

const day = (d) => d.toISOString().slice(0, 10);
const pct = (x) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
const pos = (x) => x.toFixed(1).replace('.', ',');
const path = (u) => u.replace(/^https?:\/\/[^/]+/, '') || '/';

async function main() {
  const token = await accessToken();
  const site = await findSite(token);
  const end = new Date(Date.now() - 2 * 864e5);
  const start = new Date(end.getTime() - (JOURS - 1) * 864e5);
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const q = (dimensions, rowLimit = 500) => google(token, url, { startDate: day(start), endDate: day(end), dimensions, rowLimit, dataState: 'all' }).then((r) => r.rows ?? []);
  const [byDate, byQuery, byPage, byQueryPage] = await Promise.all([q(['date'], 1000), q(['query'], 1000), q(['page'], 500), q(['query', 'page'], 1000)]);

  const weeks = new Map();
  for (const r of byDate) {
    const d = new Date(r.keys[0]); const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5);
    const k = day(monday); const w = weeks.get(k) ?? { semaine: k, clics: 0, impressions: 0, posSum: 0 };
    w.clics += r.clicks; w.impressions += r.impressions; w.posSum += r.position * r.impressions; weeks.set(k, w);
  }
  const semaines = [...weeks.values()].sort((a, b) => a.semaine.localeCompare(b.semaine)).map((w) => ({ ...w, position: w.impressions ? w.posSum / w.impressions : 0 }));
  const proches = byQuery.filter((r) => r.position >= 8 && r.position <= 30 && r.impressions >= 3).sort((a, b) => b.impressions - a.impressions);

  const tot = byDate.reduce((a, r) => ({ c: a.c + r.clicks, i: a.i + r.impressions }), { c: 0, i: 0 });
  const lines = [
    `## Audience Google du ${day(start)} au ${day(end)}`,
    `Propriété : \`${site}\` · ${tot.c} clics · ${tot.i} impressions · CTR ${pct(tot.i ? tot.c / tot.i : 0)}`,
    '', '### Par semaine', '| Semaine (lundi) | Clics | Impressions | Position moyenne |', '| --- | ---: | ---: | ---: |',
    ...semaines.map((w) => `| ${w.semaine} | ${w.clics} | ${w.impressions} | ${pos(w.position)} |`),
    '', '### Pages', '| Page | Clics | Impressions | CTR | Position |', '| --- | ---: | ---: | ---: | ---: |',
    ...byPage.slice(0, 40).map((r) => `| ${path(r.keys[0])} | ${r.clicks} | ${r.impressions} | ${pct(r.ctr)} | ${pos(r.position)} |`),
    '', '### Requêtes (top 60 par impressions)', '| Requête | Clics | Impressions | Position |', '| --- | ---: | ---: | ---: |',
    ...[...byQuery].sort((a, b) => b.impressions - a.impressions).slice(0, 60).map((r) => `| ${r.keys[0]} | ${r.clicks} | ${r.impressions} | ${pos(r.position)} |`),
    '', '### Requêtes proches de la première page (positions 8 à 30, 3 impressions ou plus)', '| Requête | Impressions | Position |', '| --- | ---: | ---: |',
    ...proches.slice(0, 40).map((r) => `| ${r.keys[0]} | ${r.impressions} | ${pos(r.position)} |`),
  ];
  const report = lines.join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  writeFileSync('audience-google.json', JSON.stringify({ site, debut: day(start), fin: day(end), semaines, pages: byPage, requetes: byQuery, requetesPages: byQueryPage }, null, 2));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
