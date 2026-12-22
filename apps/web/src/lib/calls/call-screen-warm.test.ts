import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { warmCallScreen } from './call-screen-warm';

const ACTIONS = readFileSync(join(import.meta.dir, 'call-actions.ts'), 'utf8');

describe('l’écran d’un appel sortant se charge dès l’intention (#25561)', () => {
  test('le chunk de l’écran et son catalogue partent ensemble, sans s’attendre', () => {
    const asked: string[] = [];
    warmCallScreen({
      loadScreen: () => (asked.push('screen'), new Promise<unknown>(() => undefined)),
      loadCatalog: () => (asked.push('catalog'), new Promise<unknown>(() => undefined)),
    });
    expect(asked).toEqual(['screen', 'catalog']);
  });

  test('un échec de chargement se tait : l’appel part quand même, le secours de la coquille reste', async () => {
    const warm = () =>
      warmCallScreen({
        loadScreen: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
        loadCatalog: () => {
          throw new Error('synchrone');
        },
      });
    expect(warm).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  test('composer, appeler quand même et rejoindre le demandent avant le moteur', () => {
    const dial = /const dial = [^]*?\n};/.exec(ACTIONS)?.[0] ?? '';
    expect(dial.indexOf('warmCallScreen()')).toBeGreaterThan(-1);
    expect(dial.indexOf('warmCallScreen()')).toBeLessThan(dial.indexOf('run(fn)'));
    const dialed = ['start', 'startAnyway', 'join'].filter((action) => new RegExp(`\\n  ${action}: [^\\n]*(?:\\n    [^\\n]*)*?dial\\(\\(engine\\) => engine\\.(?:start|join)\\(`).test(ACTIONS));
    expect(dialed).toEqual(['start', 'startAnyway', 'join']);
  });

  test('ni répondre ni les autres gestes ne le demandent : seul un appel sortant paie ce préchargement', () => {
    const run = /const run = [^]*?\n};/.exec(ACTIONS)?.[0] ?? '';
    expect(run).not.toContain('warmCallScreen');
  });
});
