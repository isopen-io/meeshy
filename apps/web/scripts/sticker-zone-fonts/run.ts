/**
 * Écrit les chasses des polices de zone (#23530), ou refuse un écart avec `--check`. Voir `measure.ts`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { measureZoneFonts, zoneFontOutputs } from './measure';

const fonts = measureZoneFonts();
const outputs = zoneFontOutputs(fonts);
const stale = outputs.filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text).map(([path]) => path);

if (process.argv.includes('--check')) {
  if (stale.length > 0) {
    console.error(`Périmé : ${stale.join(', ')}. Rejouer « bun scripts/sticker-zone-fonts/run.ts ».`);
    process.exit(1);
  }
  console.log(`${fonts.length} polices de zone à jour.`);
} else {
  outputs.forEach(([path, text]) => writeFileSync(path, text));
  console.log(`${fonts.length} polices de zone écrites, ${stale.length} fichier(s) changé(s).`);
}
