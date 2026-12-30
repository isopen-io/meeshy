import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { INSTANT, pageAtFrozenInstant } from './instant.mjs';

/**
 * D-13 (#7103) — LE CODE DES GATES EST NOMMÉ EN ANGLAIS, LEUR PROSE RESTE EN FRANÇAIS. Deux gardes : aucun
 * identifiant déclaré ou importé n'est accentué, et les noms retirés ne reviennent pas. « substitut » vit
 * aussi en prose : seules ses positions de code comptent.
 */
const SCRIPTS = new URL('..', import.meta.url).pathname;
const RETIRED = /\b(?:bulleVue|urlServie|vuOrdinaire|vuProtege)\b|\.substitut\b|\bsubstitut\s*:\s*[a-z]+\./;
const ACCENTED = /\b(?:const|let|function|class)\s+\w*[À-ÿ]|^\s*import\s*\{[^}]*[À-ÿ][^}]*\}/;

const offends = (line: string): boolean => RETIRED.test(line) || ACCENTED.test(line);

describe('D-13 dans les scripts', () => {
  test('aucun identifiant retiré ni accentué', () => {
    const files = readdirSync(SCRIPTS, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.mjs'));
    expect(files).toContain('lib/check-realtime-events.mjs');
    expect(files.flatMap((path) => readFileSync(join(SCRIPTS, path), 'utf8').split('\n').flatMap((line, index) => (offends(line) ? [`${path}:${index + 1}`] : [])))).toEqual([]);
  });

  test('la garde voit le code et laisse la prose', () => {
    expect(['const vuProtege = 1;', "import { pageÀInstantFigé } from './instant.mjs';", 'view?.substitut === true', 'async function étapeSuivante() {'].map(offends)).toEqual([true, true, true, true]);
    expect(['// le substitut est dérivé de la longueur', '`la pièce protégée porte son substitut`'].map(offends)).toEqual([false, false]);
  });

  test('`pageAtFrozenInstant` ouvre une page à l’instant de référence', async () => {
    const fixed: Date[] = [];
    const page = { clock: { setFixedTime: async (time: Date) => void fixed.push(time) } };
    expect(await pageAtFrozenInstant({ newPage: async () => page })).toBe(page);
    expect(fixed).toEqual([INSTANT]);
  });
});
