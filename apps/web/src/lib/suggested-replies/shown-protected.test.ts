import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { forgetShownProtected, noteShownProtected, shownProtectedAt, subscribeShownProtected } from './shown-protected';

const NOW = 1_000_000;

/* La mémoire est celle du processus : le vrai fil d'un autre fichier de témoins l'a peut-être
   remplie avant ce fichier-ci. Chaque témoin part d'une mémoire vide, et la rend vide. */
beforeEach(() => forgetShownProtected());
afterEach(() => forgetShownProtected());

describe('ce que le lecteur a sous les yeux, des contenus protégés', () => {
  test('un flou révélé est à l’écran jusqu’à son échéance, puis n’y est plus', () => {
    noteShownProtected('b', { phase: 'revealed', until: NOW + 5_000 });
    expect([...shownProtectedAt(NOW)]).toEqual(['b']);
    expect([...shownProtectedAt(NOW + 5_000)]).toEqual([]);
  });

  test('le brouillard, le voile revenu et la vue unique consommée le retirent aussitôt', () => {
    for (const phase of [
      { phase: 'fogging', until: NOW + 400, next: 'hidden' },
      { phase: 'hidden' },
      { phase: 'consumed' },
    ] as const) {
      noteShownProtected('b', { phase: 'revealed', until: Number.POSITIVE_INFINITY });
      noteShownProtected('b', phase);
      expect(shownProtectedAt(NOW).has('b')).toBe(false);
    }
  });

  test('une vue unique ouverte reste à l’écran tant que sa fenêtre est ouverte', () => {
    noteShownProtected('v', { phase: 'revealed', until: Number.POSITIVE_INFINITY });
    expect(shownProtectedAt(NOW + 3_600_000).has('v')).toBe(true);
  });

  test('les abonnés apprennent l’ouverture, la fermeture, et l’échéance passée sans nouvel événement', async () => {
    let calls = 0;
    const stop = subscribeShownProtected(() => {
      calls += 1;
    });
    noteShownProtected('b', { phase: 'revealed', until: Date.now() + 10 });
    expect(calls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(calls).toBe(2);
    expect(shownProtectedAt(Date.now()).has('b')).toBe(false);
    noteShownProtected('b', { phase: 'hidden' });
    expect(calls).toBe(2);
    stop();
  });

  test('quitter le fil oublie tout', () => {
    noteShownProtected('v', { phase: 'revealed', until: Number.POSITIVE_INFINITY });
    forgetShownProtected();
    expect(shownProtectedAt(NOW).size).toBe(0);
  });
});
