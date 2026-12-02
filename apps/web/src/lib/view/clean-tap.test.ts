import { describe, expect, test } from 'bun:test';

import { LONG_PRESS_MS } from './long-press';
import { swipeMinimumDistance } from './swipe';
import { isCleanTap } from './clean-tap';

/**
 * **UN TOUCHER FRANC, ET SEULEMENT LUI, OUVRE CE QUE LA CARTE MONTRE** (#21175) —
 * un doigt qui a glissé au-delà du seuil d'un balayage, ou qui est resté posé
 * jusqu'à l'appui long, appartient à la bulle : répondre, transférer, menu.
 */

const down = { x: 100, y: 100, at: 1_000 };

describe('le toucher franc (#21175)', () => {
  test('relâché sur place, avant l’appui long : il ouvre', () => {
    expect(isCleanTap(down, { x: 103, y: 98, at: 1_120 })).toBe(true);
  });

  test('glissé au-delà du seuil d’un balayage, dans un sens ou dans l’autre : il n’ouvre pas', () => {
    const limit = swipeMinimumDistance('normal');
    expect(isCleanTap(down, { x: 100 + limit, y: 100, at: 1_100 })).toBe(true);
    expect(isCleanTap(down, { x: 101 + limit, y: 100, at: 1_100 })).toBe(false);
    expect(isCleanTap(down, { x: 99 - limit, y: 100, at: 1_100 })).toBe(false);
  });

  test('tenu jusqu’au délai de l’appui long : il n’ouvre pas', () => {
    expect(isCleanTap(down, { x: 100, y: 100, at: 999 + LONG_PRESS_MS })).toBe(true);
    expect(isCleanTap(down, { x: 100, y: 100, at: 1_000 + LONG_PRESS_MS })).toBe(false);
  });

  test('sans appui connu (clavier, clic de script) : il ouvre', () => {
    expect(isCleanTap(null, { x: 0, y: 0, at: 5_000 })).toBe(true);
  });
});
