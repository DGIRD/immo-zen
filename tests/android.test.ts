import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error module JavaScript du build, sans types
import { assetLinks } from '../scripts/assetlinks.mjs';
import { ANDROID_PACKAGE, detectAndroidApp } from '../src/domain/androidApp.ts';
import { deletionMailto } from '../src/domain/legal.ts';

const FP = '11:5B:72:B1:82:D5:1E:B3:87:62:BB:7E:0D:8D:E3:6F:B2:06:E3:CB:FE:54:55:B1:2F:3A:36:F9:38:3B:1A:E8';

test('assetlinks.json : absent sans empreinte, une entrée par certificat sinon', () => {
  assert.equal(assetLinks(''), null);
  assert.equal(assetLinks(undefined), null);
  const links = assetLinks(`${FP.toLowerCase()}, ${FP.replace('11:', 'AA:')}`);
  assert.deepEqual(links[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.equal(links[0].target.package_name, ANDROID_PACKAGE);
  assert.deepEqual(links[0].target.sha256_cert_fingerprints, [FP, FP.replace('11:', 'AA:')]);
  assert.throws(() => assetLinks('11:5B'), /empreinte SHA-256 invalide/);
});

test('application Android : détectée par l’URL de démarrage ou le référent, puis mémorisée pour la session', () => {
  const store = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  try {
    assert.equal(detectAndroidApp('', ''), false);
    assert.equal(detectAndroidApp('', 'android-app://com.autre.app/'), false);
    assert.equal(detectAndroidApp('?source=android', ''), true);
    assert.equal(detectAndroidApp('', ''), true, 'mémorisé pour la session');
    store.clear();
    assert.equal(detectAndroidApp('', `android-app://${ANDROID_PACKAGE}/`), true);
  } finally {
    delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});

test('application Android : même paquet et même URL de démarrage que l’application web', () => {
  const twa = JSON.parse(readFileSync(new URL('../android/twa-manifest.json', import.meta.url), 'utf8'));
  assert.equal(twa.packageId, ANDROID_PACKAGE);
  assert.equal(twa.host, 'immo-zen.fr');
  assert.match(twa.startUrl, /^\/app\/\?source=android$/);
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(twa.themeColor.toLowerCase(), manifest.theme_color.toLowerCase());
});

test('suppression du compte : e-mail prérempli vers le contact, page publique en ligne', () => {
  const url = deletionMailto('a@b.fr');
  assert.match(url, /^mailto:contact@immo-zen\.fr\?subject=Suppression/);
  assert.match(decodeURIComponent(url), /a@b\.fr/);
  const page = readFileSync(new URL('../site/suppression-compte.html', import.meta.url), 'utf8');
  assert.match(page, /Données supprimées/);
  assert.match(page, /Données conservées/);
});
