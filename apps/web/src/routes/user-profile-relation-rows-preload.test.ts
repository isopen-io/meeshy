import { describe, expect, test } from 'bun:test';

import { preloadRelationRowsWhenIdle } from './user-profile-relation-rows';

/**
 * LES RANGÉES DE LA FACE « ACTIONS » SE PRÉCHARGENT UNE À UNE, AUX MOMENTS LIBRES (#25254).
 *
 * L'ouverture d'un profil les lançait toutes ensemble, dans l'effet qui suit le premier rendu : dix-huit `import()`,
 * chacun relisant les `<link>` du document et y posant ses préchargements — 61 ms d'un seul tenant (processeur ÷4,
 * `scripts/measure-profile-main-thread.mjs`), dans le geste même d'ouvrir la page. Même loi que les écrans
 * (`lib/view/screen-preload.ts`) : un chargement lancé par moment d'inactivité, un à un.
 */
describe('preloadRelationRowsWhenIdle', () => {
  test('rien ne part avant le premier moment libre, et chaque moment n’en lance qu’une', () => {
    const waiting: (() => void)[] = [];
    preloadRelationRowsWhenIdle((run) => waiting.push(run));
    expect(waiting.length).toBe(1);

    let moments = 0;
    while (waiting.length > 0) {
      waiting.shift()?.();
      moments += 1;
      expect(waiting.length).toBeLessThanOrEqual(1);
    }
    expect(moments).toBeGreaterThan(1);
  });
});
