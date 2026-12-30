import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

/**
 * UN GATE LANCÉ PAR UN LIEN SYMBOLIQUE NE DEVIENT PAS UN VERT MUET (#7870) — node rend `import.meta.url` sans
 * ses liens et laisse `process.argv[1]` tel que tapé : comparés bruts, le pilote ne tourne pas et le gate sort
 * en 0 sans un mot. Trois gates rapides, un par ancienne forme de la garde, sont rejoués par un lien ; le
 * balayage tient les autres, qui construisent ou ouvrent un navigateur.
 */
const SCRIPTS = new URL('.', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'entry-point-gates-'));
const linked = join(root, 'scripts liés');
symlinkSync(SCRIPTS, linked);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = (path: string) => {
  const { status, stdout, stderr } = spawnSync('node', [path], { cwd: join(SCRIPTS, '..'), encoding: 'utf8', timeout: 60_000 });
  return { status, output: `${stdout}${stderr}` };
};

describe('un gate lancé par un lien dit la même chose que par son chemin (#7870)', () => {
  for (const gate of ['check-glory-fonts.mjs', 'check-push-target-parity.mjs', 'check-theme-engine.mjs']) {
    test(gate, () => {
      const direct = run(join(SCRIPTS, gate));
      expect(direct.output).not.toBe('');
      expect(run(join(linked, gate))).toEqual(direct);
    }, 60_000);
  }

  test('aucun gate ne compare plus `process.argv[1]` à la main', () => {
    const raw = readdirSync(SCRIPTS, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.mjs'))
      .flatMap((path) => readFileSync(join(SCRIPTS, path), 'utf8').split('\n').filter((line) => line.includes('process.argv[1]')).map((line) => ({ path, line })))
      .filter(({ path, line }) => path !== 'lib/entry-point.mjs' && !line.includes('isEntryPoint({ moduleUrl: import.meta.url, invokedPath: process.argv[1] })'));
    expect(raw).toEqual([]);
  });
});
