import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * UN DOC-COMMENT QUI CITE UN SYMBOLE DE `messages-pages.ts` CITE UN SYMBOLE QUI EXISTE (#7078) — neuf
 * références nommaient `decodeMessagesPage`, que rien ne déclare ; l'une justifiait un cast non typé, et le
 * relecteur qui la suivait ne trouvait rien à vérifier.
 */
const SRC = new URL('../..', import.meta.url).pathname;
const CITED = /`([A-Za-z]\w*)`\s*\(\s*`(?:[\w/]*\/)?messages-pages\.ts`|`([A-Za-z]\w*)`,\s*`(?:[\w/]*\/)?messages-pages\.ts`/g;

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({ path, code: readFileSync(join(SRC, path), 'utf8').replace(/\n\s*\*?\s*/g, ' ') }));

/** Types compris : eux n'existent pas à l'exécution. */
const exported = new Set([...readFileSync(new URL('./messages-pages.ts', import.meta.url), 'utf8').matchAll(/^export (?:function|const|type) (\w+)/gm)].map((match) => match[1]));

describe('les citations de messages-pages.ts', () => {
  test('nomment toutes un symbole que le module exporte', () => {
    const cited = sources.flatMap(({ path, code }) => [...code.matchAll(CITED)].map((match) => ({ path, name: match[1] ?? match[2] ?? '' })));
    expect(cited.length).toBeGreaterThan(2);
    expect(cited.filter(({ name }) => !exported.has(name))).toEqual([]);
  });

  test('l’ancien nom ne revient pas', () => {
    expect(sources.filter(({ code }) => /\bdecodeMessagesPage\b/.test(code)).map(({ path }) => path)).toEqual([]);
  });
});
