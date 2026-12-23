// Regroupe le cœur des fonctions serveur qui réutilisent src/domain, pour que le déploiement Supabase
// n'ait besoin que du dossier supabase/functions. À lancer avant « supabase functions deploy » (tdfc, assistant).
//   node scripts/build-functions.mjs [fonction…]
import { build } from 'esbuild';

const only = process.argv.slice(2);
const targets = ['tdfc', 'assistant'].filter((f) => !only.length || only.includes(f)).map((f) => ({ entry: `supabase/functions/${f}/core.ts`, out: `supabase/functions/${f}/core.bundle.js` }));

for (const t of targets) {
  await build({
    entryPoints: [t.entry],
    outfile: t.out,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    legalComments: 'none',
    banner: { js: '// Fichier généré par scripts/build-functions.mjs à partir de core.ts : ne pas modifier.\n// @ts-nocheck' },
    logLevel: 'warning',
  });
  console.log(`${t.out} généré`);
}
