import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const AASA = JSON.parse(readFileSync(join(here, '../../../public/.well-known/apple-app-site-association'), 'utf8')) as {
  readonly applinks: { readonly details: readonly { readonly components: readonly { readonly '/': string; readonly exclude?: boolean }[] }[] };
};

const claimedByAasa = (path: string): boolean =>
  AASA.applinks.details
    .flatMap((detail) => detail.components.filter((c) => c.exclude !== true).map((c) => c['/']))
    .some((pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path));

describe('l’adresse courte d’une fiche, meeshy.me/@pseudo', () => {
  test('l’iPhone l’ouvre dans l’app : l’AASA la revendique', () => {
    expect(['/@aissa', '/@leo.m'].filter((path) => !claimedByAasa(path))).toEqual([]);
  });

  test('la revendication ne déborde pas sur les chemins sans @', () => {
    expect(claimedByAasa('/aissa')).toBe(false);
  });
});
