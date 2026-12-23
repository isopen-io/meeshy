import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * **TOUTES LES PORTES D'« IMAGER » MÈNENT AU MÊME ATELIER** (#26086) — un
 * message, une discussion, un commentaire, une publication, un réel, une story :
 * trois hôtes montent `MessageExportSheet`, chacun derrière la porte qui fait
 * taire ce qui jouait. Un quatrième se déclare ici, avec son silence.
 */
const SRC = join(new URL('../..', import.meta.url).pathname);

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.startsWith('test-support'))
  .map((path) => ({ path: relative('.', path), text: readFileSync(join(SRC, path), 'utf8') }));

const using = (pattern: RegExp): readonly string[] => sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();

describe('une seule porte', () => {
  test('trois hôtes montent l’atelier, et personne d’autre', () => {
    expect(using(/<MessageExportSheet\b/)).toEqual(['routes/comment-image-sheet.tsx', 'routes/publication-image-sheet.tsx', 'routes/thread-sheets.tsx']);
  });

  test('chacun fait taire ce qui joue', () => {
    expect(using(/\buseImagerSilence\((?!open)/)).toEqual(['components/comment-image-sheet-lazy.tsx', 'components/publication-image-host.tsx', 'routes/thread-sheets.tsx']);
  });

  test('aucun écran ne peint une carte sans passer par l’atelier', () => {
    const painters = using(/\brenderMessageCard\(/).filter((path) => !path.startsWith('lib/export/'));
    expect(painters).toEqual(['routes/thread-export-render.ts']);
  });
});
