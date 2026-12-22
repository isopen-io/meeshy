import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { measurePress } from './press-ratchet.mjs';

/**
 * **LA CONSOLE D'ADMINISTRATION N'A PLUS DE GESTE MUET** (#25595) — mesurée par le cliquet
 * (`measurePress`) restreint à `src/routes/admin*` et `src/components/admin`. Une seule balise y
 * reste sans marque d'appui, par décision : l'interrupteur de `form.tsx` répond déjà par le pouce
 * animé d'`IosSwitch`, comme un `UISwitch` d'iOS, qui ne s'enfonce pas.
 */
const APP = fileURLToPath(new URL('../..', import.meta.url));

const walk = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [],
  );

const adminSources = () =>
  walk(join(APP, 'src'))
    .map((path) => ({ path: relative(APP, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }))
    .filter((source) => source.path.startsWith('src/routes/admin') || source.path.startsWith('src/components/admin/'));

describe('la console d’administration répond à l’appui', () => {
  test('seul l’interrupteur de form.tsx reste sans marque d’appui', () => {
    const muted = adminSources()
      .map((source) => ({ path: source.path, mute: measurePress([source]).mute }))
      .filter((file) => file.mute > 0);
    expect(muted).toEqual([{ path: 'src/components/admin/form.tsx', mute: 1 }]);
  });

  test('la mesure atteint bien la console — elle n’est pas vide', () => {
    expect(measurePress(adminSources()).elements).toBeGreaterThan(40);
  });
});
