import { describe, expect, test } from 'bun:test';

import { COMPOSE_MIN_LETTERS, letterCount } from './compose-language';

describe('letterCount — \\p{L} par grapheme, jamais [a-z]', () => {
  test('les chiffres et la ponctuation ne comptent pas', () => {
    expect(letterCount('ok!')).toBe(2);
    expect(letterCount('12:34')).toBe(0);
  });

  test('les écritures non latines comptent (arabe, japonais)', () => {
    expect(letterCount('مرحبا')).toBe(5);
    expect(letterCount('こんにちは')).toBe(5);
  });

  test(`le seuil du dépôt vaut ${COMPOSE_MIN_LETTERS}`, () => {
    expect(COMPOSE_MIN_LETTERS).toBe(4);
  });
});
