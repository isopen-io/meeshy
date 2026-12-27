import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **UNE SEULE FEUILLE DE TRADUCTION** (#26318) — celle du kit (K58). Elle se
 * monte en deux endroits, le message et le contenu social, et toute demande
 * passe par `lib/translation/requests.ts`. La garde lit la SOURCE : aucun écran
 * ne monte la sienne, aucun ne demande une traduction par une autre route.
 */
const SRC = dirname(fileURLToPath(import.meta.url));

const HOSTS = ['components/content-translation-sheet.tsx', 'components/message-translation-sheet.tsx'];
const FORMER_DOORS = /\b(byAttachmentIdTranslate|byPostIdTranslate|byPostIdCommentsByCommentIdTranslate|mediaByMediaIdCaptionTranslate|requestAttachmentTranslation)\b|['"]translation:request['"]|CLIENT_EVENTS\.(REQUEST_TRANSLATION|TRANSLATION_REQUEST)\b/;

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({ path: relative(SRC, join(SRC, path)), code: readFileSync(join(SRC, path), 'utf8') }));

describe('une seule feuille de traduction (#26318)', () => {
  test('la garde lit bien les sources', () => {
    expect(sources.length).toBeGreaterThan(1000);
  });

  test('la feuille du kit n’est montée que par ses deux hôtes', () => {
    const mounting = sources.filter(({ path, code }) => !path.startsWith('components/kit/') && code.includes('<MeeshyTranslationSheet')).map(({ path }) => path);
    expect(mounting.sort()).toEqual(HOSTS);
  });

  test('aucune demande de traduction ne contourne le centre des demandes', () => {
    expect(sources.filter(({ code }) => FORMER_DOORS.test(code)).map(({ path }) => path)).toEqual([]);
  });
});
