/**
 * LA PUBLICATION DU NOYAU DE STICKERS EMBARQUÉ (#23101) — tire du catalogue
 * `embedded-core.json`, la liste que les applications embarquent (web : les
 * images, iOS : les films). Le témoin `catalogue-embedded-core.test.ts`
 * rougit quand la liste ne tient plus son budget ou ne désigne plus des
 * fichiers du catalogue ; le remède est cette commande.
 *
 * Usage : `bun scripts/catalogue-embedded-core.ts`
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STICKER_EMBEDDED_CORE_FILE } from '@meeshy/shared/utils/sticker-embedded-core';

import { embeddedCore, serializeEmbeddedCore } from './sticker-lottie/embedded-core-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));

const core = embeddedCore(CATALOGUE);
writeFileSync(join(CATALOGUE, STICKER_EMBEDDED_CORE_FILE), serializeEmbeddedCore(core));
const mo = (bytes: number): string => (bytes / 1024 / 1024).toFixed(2);
console.log(`${core.stickers.length} stickers embarqués — images ${mo(core.bytes.svg)} Mo, films ${mo(core.bytes.film)} Mo (budget ${mo(core.budget)} Mo par forme)`);
