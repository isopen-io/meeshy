// packages/shared/__tests__/ci/appearance-fixtures-native-triggers.test.ts
//
// #22621 — les miroirs Swift et Kotlin des lois d'apparence REJOUENT les fixtures de
// `packages/shared/design/appearance/`. Ce rejeu ne garde la parité que si la suite native se déclenche quand une
// fixture change : `sdk-tests.yml` et `android.yml` filtrent leurs déclenchements par chemins, donc une loi
// TypeScript dont seules les fixtures bougent fusionnerait sans que ni Swift ni Kotlin ne la rejouent.
//
// La liste n'est pas écrite : elle est le contenu du dossier. Une loi d'apparence neuve qui y dépose ses fixtures
// entre sous garde le jour où elle est écrite.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const FIXTURES = 'packages/shared/design/appearance';

const withoutComment = (line: string): string => line.replace(/\s+#.*$/, '');

/** Les entrées `paths:` du déclencheur `trigger` d'un workflow, commentaires retirés. */
const pathsOf = (workflow: string, trigger: string): readonly string[] => {
  const lines = readFileSync(join(REPO, '.github/workflows', workflow), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .map(withoutComment);
  const start = lines.findIndex((line) => line === `  ${trigger}:`);
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  const block = lines.slice(start + 1, end < 0 ? lines.length : end);
  const pathsAt = block.findIndex((line) => /^ {4}paths:\s*$/.test(line));
  if (pathsAt < 0) return [];
  const after = block.slice(pathsAt + 1);
  const stop = after.findIndex((line) => !/^ {6}-\s/.test(line) && line.trim() !== '');
  return (stop < 0 ? after : after.slice(0, stop))
    .map((line) => line.trim())
    .filter((line) => line.startsWith('-'))
    .map((line) => line.slice(1).trim().replace(/^['"]|['"]$/g, ''));
};

const covers = (glob: string, input: string): boolean =>
  glob.endsWith('/**') ? input.startsWith(glob.slice(0, -2)) : glob === input;

const fixtures = (): readonly string[] =>
  readdirSync(join(REPO, FIXTURES))
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${FIXTURES}/${name}`)
    .sort();

const NATIVE_SUITES = [
  { workflow: 'sdk-tests.yml', own: 'packages/MeeshySDK/**' },
  { workflow: 'android.yml', own: 'apps/android/**' },
] as const;

const CASES = NATIVE_SUITES.flatMap((suite) => (['push', 'pull_request'] as const).map((trigger) => ({ ...suite, trigger })));

describe('une fixture d’apparence qui change rejoue les miroirs Swift et Kotlin', () => {
  it('le dossier porte les fixtures des deux lois (le garde n’est pas vide)', () => {
    expect(fixtures()).toEqual(
      expect.arrayContaining([`${FIXTURES}/avatar-adornments-fixtures.json`, `${FIXTURES}/entity-banner-fixtures.json`]),
    );
  });

  it.each(CASES)('$workflow — le filtre $trigger couvre chaque fixture du dossier', ({ workflow, own, trigger }) => {
    const paths = pathsOf(workflow, trigger);
    expect(paths).toContain(own);
    expect(fixtures().filter((fixture) => !paths.some((glob) => covers(glob, fixture)))).toEqual([]);
  });
});
