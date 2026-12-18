// Immo-Zen – pont entre l'application (immo-zen.fr/app) et l'extension.
// L'application demande la lecture d'une annonce par window.postMessage ; la réponse revient de la même façon.
// Seuls les messages de la page elle-même (même fenêtre, même origine) sont acceptés.
'use strict';

document.documentElement.dataset.immozenExtension = chrome.runtime.getManifest().version;

window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const d = event.data;
  if (!d || d.type !== 'immozen:ext:read' || typeof d.url !== 'string' || typeof d.id !== 'string') return;
  const reply = (r) => window.postMessage({ ...r, type: 'immozen:ext:result', id: d.id }, location.origin);
  chrome.runtime.sendMessage({ type: 'read', url: d.url })
    .then((r) => reply(r && typeof r === 'object' ? r : { ok: false, reason: 'error' }))
    .catch((e) => reply({ ok: false, reason: 'error', error: String(e && e.message || e) }));
});
