import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Deno refuse un en-tête HTTP hors ASCII (« not a valid ByteString ») : la lecture des annonces échouait à chaque appel.
test('fonction annonce : en-têtes de téléchargement en ASCII', () => {
  const src = readFileSync(new URL('../supabase/functions/annonce/index.ts', import.meta.url), 'utf8');
  const ua = src.match(/export const USER_AGENT = '([^']*)'/)?.[1];
  assert.ok(ua, 'USER_AGENT défini');
  assert.match(ua, /^[\x20-\x7e]+$/);
  const headers = src.slice(src.indexOf('async function download'), src.indexOf('/**', src.indexOf('async function download')));
  for (const m of headers.matchAll(/'([a-z-]+)': '([^']*)'/g)) assert.match(m[2]!, /^[\x20-\x7e]*$/, `en-tête ${m[1]}`);
});
