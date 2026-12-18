// Paquet de l'extension « Immo-Zen : ajout d'annonces » pour le Chrome Web Store et Microsoft Edge Add-ons.
// Usage : npm run extension → dist/immo-zen-extension-<version>.zip
import JSZip from 'jszip';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const src = join(root, 'extension');
const manifest = JSON.parse(await readFile(join(src, 'manifest.json'), 'utf8'));
const zip = new JSZip();
async function add(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await add(p);
    else if (!e.name.startsWith('.') && !e.name.endsWith('.md')) zip.file(relative(src, p), await readFile(p));
  }
}
await add(src);
await mkdir(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', `immo-zen-extension-${manifest.version}.zip`);
await writeFile(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`Extension ${manifest.version} → ${relative(root, out)}`);
