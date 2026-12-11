/**
 * L'ASSEMBLAGE DES SEPT EXPORTS iOS DES GABARITS (#23144, lot C3) : lit les
 * `index.<langue>.json` de `StickerTemplateExportTests`, écrit `index.json`
 * (`sticker-gabarits/assemble.ts`) et dit chaque gabarit à problème.
 *
 * Usage : `bun scripts/sticker-gabarits-assemble.ts <dossier de l'export>`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { assembleGabaritExport, parseLanguageExport } from './sticker-gabarits/assemble';
import { GABARIT_ANY_LANGUAGE, GABARIT_LANGUAGES } from './sticker-gabarits/export-index';

const [dir] = process.argv.slice(2);
if (dir === undefined) throw new Error('usage : sticker-gabarits-assemble.ts <dossier de l’export>');
const exports = GABARIT_LANGUAGES.map((lang) => parseLanguageExport(JSON.parse(readFileSync(join(dir, `index.${lang}.json`), 'utf8'))));
const index = assembleGabaritExport(exports);
writeFileSync(join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
const captioned = index.gabarits.filter((g) => g.variants[GABARIT_ANY_LANGUAGE] === undefined).length;
const troubled = index.gabarits.filter((g) => (g.problems ?? []).length > 0);
process.stdout.write(`${index.gabarits.length} gabarits : ${captioned} à légende, ${index.gabarits.filter((g) => g.zones.length > 0).length} à zones, ${troubled.length} à problème\n`);
troubled.forEach((g) => process.stdout.write(`  ${g.id} : ${(g.problems ?? []).join(' ; ')}\n`));
