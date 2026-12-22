import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { build, type Plugin } from 'vite';

import { buildOutcome } from '../vite/build-outcome';

/**
 * UNE CONSTRUCTION EN ÉCHEC NE SE PRÉCHAUFFE PAS, ET SA VRAIE CAUSE RESTE
 * VISIBLE (#25657, audit de #25662) — par le vrai bundler : rolldown appelle
 * `closeBundle` après un échec sans lui passer l'erreur, et un préchauffage
 * qui y échouait à son tour masquait la cause.
 */
const WORKSPACE = mkdtempSync(join(tmpdir(), 'build-outcome-'));
afterAll(() => rmSync(WORKSPACE, { recursive: true, force: true }));

const counter = { next: 0 };

type Run = { readonly failure: string | null; readonly prewarmed: boolean };

async function run(culprit: Plugin): Promise<Run> {
  counter.next += 1;
  const root = join(WORKSPACE, `app-${counter.next}`);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
  writeFileSync(join(root, 'src/main.ts'), 'export const app = 1;\n');
  const outcome = buildOutcome();
  const state = { prewarmed: false };
  const prewarm: Plugin = {
    name: 'prewarm',
    closeBundle: {
      sequential: true,
      handler() {
        if (!outcome.written()) return;
        state.prewarmed = true;
        throw new Error('le préchauffage a échoué');
      },
    },
  };
  try {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [culprit, outcome.plugin, prewarm] });
    return { failure: null, prewarmed: state.prewarmed };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error), prewarmed: state.prewarmed };
  }
}

describe('une construction en échec ne se préchauffe pas (#25657)', () => {
  test('un greffon qui lève en generateBundle : sa cause reste visible, le préchauffage ne tourne pas', async () => {
    const result = await run({ name: 'boom', generateBundle() { throw new Error('BOOM-REAL-CAUSE'); } });
    expect(result).toEqual({ failure: expect.stringContaining('BOOM-REAL-CAUSE'), prewarmed: false });
  }, 60_000);

  test('un greffon qui lève en writeBundle : sa cause reste visible, le préchauffage ne tourne pas', async () => {
    const result = await run({ name: 'boom', writeBundle() { throw new Error('BOOM-WRITE'); } });
    expect(result).toEqual({ failure: expect.stringContaining('BOOM-WRITE'), prewarmed: false });
  }, 60_000);

  test('une construction écrite se préchauffe', async () => {
    const result = await run({ name: 'quiet' });
    expect(result).toEqual({ failure: expect.stringContaining('le préchauffage a échoué'), prewarmed: true });
  }, 60_000);
});
