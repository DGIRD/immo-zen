// Immo-Zen – extension : lecture d'une annonce dans le navigateur de l'utilisateur.
// 1. Depuis l'application : un lien collé est ouvert dans un onglet en arrière-plan, la page est lue
//    (titre, données structurées, balises de description, texte visible) puis l'onglet est refermé.
//    Les portails qui refusent la lecture par le serveur (SeLoger, Leboncoin…) s'affichent ici comme
//    pour une visite normale. Si le portail demande une vérification (captcha), l'onglet est montré à
//    l'utilisateur, qui la fait lui-même.
// 2. Bouton de l'extension sur la page d'une annonce : la page affichée est envoyée à Immo-Zen.
// Rien n'est envoyé ailleurs qu'à l'application Immo-Zen ; aucune donnée n'est conservée par l'extension.
'use strict';

const APP_URL = 'https://immo-zen.fr/app/';
const MAX = 60000;

/** Exécutée dans la page de l'annonce : extrait au format attendu par Immo-Zen (voir src/domain/listingHandoff.ts). */
function extractListing(max) {
  const d = document;
  const q = (s) => [...d.querySelectorAll(s)];
  const x = (t) => String(t || '').replace(/</g, ' ');
  const text = (d.body && d.body.innerText) || '';
  let h = '<title>' + x(d.title) + '</title>';
  h += q('script[type="application/ld+json"]')
    .map((e) => '<script type="application/ld+json">' + e.textContent.slice(0, 15000).replace(/<\//g, '<\\/') + '</' + 'script>')
    .join('').slice(0, 25000);
  h += q('meta[property^="og:"],meta[name="description"]').map((e) => e.outerHTML).join('').slice(0, 4000);
  h += '<body>' + x(text).slice(0, max - 30000) + '</body>';
  const captcha = !!d.querySelector('iframe[src*="captcha-delivery.com"],iframe[src*="geo.captcha"],#challenge-form,.cf-turnstile')
    || (text.length < 1500 && /captcha|datadome|v[ée]rification|are you a robot|access denied|accès refusé/i.test(text + ' ' + d.title));
  return { html: h, url: location.href, captcha, size: text.length };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitLoaded(tabId, timeout) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); resolve(); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') done(); }).catch(done);
  });
}

async function extractFrom(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: extractListing, args: [MAX] });
    return r && r.result;
  } catch { return null; }
}

/** Lecture d'un lien demandée par l'application. */
async function readListing(raw, appTabId) {
  let url;
  try { url = new URL(raw); } catch { return { ok: false, reason: 'invalid' }; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return { ok: false, reason: 'invalid' };
  // site non couvert par l'extension : l'application le fait lire par son serveur
  if (!(await chrome.permissions.contains({ origins: [url.origin + '/*'] }))) return { ok: false, reason: 'unsupported' };

  const tab = await chrome.tabs.create({ url: url.toString(), active: false });
  let shown = false;
  try {
    await waitLoaded(tab.id, 30000);
    // contenu chargé par la page après coup : quelques essais espacés ; vérification anti-robot : montrée à l'utilisateur
    const deadline = Date.now() + 120000;
    for (let i = 0; Date.now() < deadline; i++) {
      await sleep(i === 0 ? 1200 : 1500);
      const r = await extractFrom(tab.id);
      if (r && !r.captcha && r.size > 200) return { ok: true, html: r.html, url: r.url };
      if (r && r.captcha && !shown) { shown = true; await chrome.tabs.update(tab.id, { active: true }); }
      if (!shown && i >= 8) break;
    }
    return { ok: false, reason: shown ? 'captcha' : 'empty' };
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
    if (shown && appTabId) chrome.tabs.update(appTabId, { active: true }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // uniquement le pont de l'application (script de l'extension injecté dans immo-zen.fr/app)
  if (sender.id !== chrome.runtime.id || !sender.tab || !msg || msg.type !== 'read' || typeof msg.url !== 'string') return false;
  readListing(msg.url, sender.tab.id)
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, reason: 'error', error: String(e && e.message || e) }));
  return true; // réponse asynchrone
});

// Bouton de l'extension : la page affichée est envoyée à Immo-Zen (nouvelle fiche remplie)
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https?:/.test(tab.url || '')) return;
  const r = await extractFrom(tab.id);
  if (!r) return;
  const target = APP_URL + '#/bien/nouveau?annonce=' + encodeURIComponent(r.url) + '&page=' + encodeURIComponent(r.html);
  await chrome.tabs.create({ url: target, index: tab.index + 1 });
});
