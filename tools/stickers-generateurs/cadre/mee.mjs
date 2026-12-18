// LE CADRE DES FILMS DE MEE (#24022) : range, dans `apps/web/src/lib/mee/cadre-table.ts`, la mise à l'échelle qui
// ramène dans la scène chaque sticker de Mee, de Meo ou de Mee & Meo dont le film déborde. La correction se COMPOSE
// avec celle que la table porte déjà : on la rejoue sur une nouvelle mesure jusqu'à ce qu'aucun film ne déborde.
//
//   node tools/stickers-generateurs/cadre/mee.mjs <mesures.json>
//   mesures = la sortie de `mesure.mjs` sur `packages/MeeshySDK/Sources/MeeshyUI/Resources/MeeStickers/mee.<id>.lottie`
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fitOf } from './recadre.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
export const TABLE = join(REPO, 'apps/web/src/lib/mee/cadre-table.ts');
const r4 = (n) => Math.round(n * 10000) / 10000;

export function readTable(text) {
  return Object.fromEntries([...text.matchAll(/'([a-z0-9-]+)': \{ k: ([\d.]+), dx: (-?[\d.]+), dy: (-?[\d.]+) \}/g)].map(([, id, k, dx, dy]) => [id, { k: Number(k), dx: Number(dx), dy: Number(dy) }]));
}

/** La correction `next`, posée sur un dessin déjà corrigé par `previous` : une seule mise à l'échelle, un seul décalage. */
export const compose = (previous, next) => (previous === undefined ? next : { k: previous.k * next.k, dx: next.dx + next.k * previous.dx, dy: next.dy + next.k * previous.dy });

export const tableText = (table) =>
  [
    '// GÉNÉRÉ par `node tools/stickers-generateurs/cadre/mee.mjs` (#24022) — ne pas éditer.',
    "import type { MeeFit } from './cadre';",
    '',
    'export const MEE_CADRE_TABLE: Readonly<Record<string, MeeFit>> = {',
    ...Object.keys(table).sort().map((id) => `  '${id}': { k: ${r4(table[id].k)}, dx: ${r4(table[id].dx)}, dy: ${r4(table[id].dy)} },`),
    '};',
    '',
  ].join('\n');

function main() {
  const results = JSON.parse(readFileSync(process.argv[2], 'utf8')).filter((result) => result.out > 0);
  const table = readTable(readFileSync(TABLE, 'utf8'));
  const next = { ...table };
  results.forEach((result) => {
    const id = basename(result.file).replace(/^mee\./, '').replace(/\.lottie$/, '');
    next[id] = compose(table[id], fitOf(result.box));
  });
  writeFileSync(TABLE, tableText(next));
  process.stdout.write(`${results.length} films de Mee hors scène → ${Object.keys(next).length} stickers recadrés\n${results.map((result) => basename(result.file)).join(' ')}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
