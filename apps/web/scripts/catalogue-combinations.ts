/**
 * LA PUBLICATION DES COMBINAISONS DE STICKERS (#22858) — tire de `core.json`
 * la table `combinations.json` que les clients natifs téléchargent
 * (`docs/product/stickers-a-deux.md`). Le témoin
 * `catalogue-combinations.test.ts` rougit quand les deux ne disent plus la
 * même chose ; le remède est cette commande.
 *
 * Usage : `bun scripts/catalogue-combinations.ts`
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMBINATIONS_FILE, catalogueCombinations, serializeCombinations } from './sticker-lottie/combination-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));

const combinations = catalogueCombinations(CATALOGUE);
writeFileSync(join(CATALOGUE, COMBINATIONS_FILE), serializeCombinations(combinations));
console.log(`${combinations.length} combinaisons écrites dans ${COMBINATIONS_FILE}`);
