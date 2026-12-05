import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROUTES = fileURLToPath(new URL('./', import.meta.url));
const COMPONENTS = fileURLToPath(new URL('../components/', import.meta.url));

const profileSources = (): readonly { readonly file: string; readonly source: string }[] =>
  [
    ...readdirSync(ROUTES)
      .filter((name) => /^(user-)?profile[\w-]*\.tsx$/u.test(name) && !name.includes('.test.'))
      .map((name) => ({ file: `routes/${name}`, source: readFileSync(`${ROUTES}${name}`, 'utf8') })),
    ...readdirSync(COMPONENTS)
      .filter((name) => /^profile-[\w-]*\.tsx$/u.test(name) && !name.includes('.test.'))
      .map((name) => ({ file: `components/${name}`, source: readFileSync(`${COMPONENTS}${name}`, 'utf8') })),
  ];

const HANDWRITTEN_PRESS = /active:(?:opacity|scale)-/gu;

describe('les appuis du profil passent par la recette du dépôt (btn-press), jamais par une utilitaire hors jetons', () => {
  test('aucun active:opacity-* ni active:scale-* dans les écrans du profil', () => {
    const offenders = profileSources().flatMap(({ file, source }) => (source.match(HANDWRITTEN_PRESS) ?? []).map((hit) => `${file}: ${hit}`));
    expect(offenders).toEqual([]);
  });
});
