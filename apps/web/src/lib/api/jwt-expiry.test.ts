import { describe, expect, test } from 'bun:test';

import { JWT_RENEWAL_MARGIN_MS, isJwtDue, jwtExpiresAtMs } from './jwt-expiry';

const segment = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const jwtExpiringAt = (epochSeconds: unknown): string => `${segment({ alg: 'HS256' })}.${segment({ userId: 'u-1', exp: epochSeconds })}.signature`;

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

describe('jwtExpiresAtMs — l’échéance se lit dans le jeton, jamais dans `expiresIn`', () => {
  test('rend `exp` en millisecondes', () => {
    expect(jwtExpiresAtMs(jwtExpiringAt(NOW / 1000 + 3600))).toBe(NOW + 3_600_000);
  });

  test('lit une charge encodée en base64url, caractères non ASCII compris', () => {
    const token = `${segment({ alg: 'HS256' })}.${segment({ name: '???>>>~~~ÿ', exp: 1_800_000_000 })}.s`;
    expect(jwtExpiresAtMs(token)).toBe(1_800_000_000_000);
  });

  for (const [cause, token] of [
    ['un jeton qui n’est pas un JWT', 'jwt-1'],
    ['une chaîne vide', ''],
    ['une charge qui n’est pas du JSON', 'a.%%%.c'],
    ['une charge sans `exp`', `${segment({})}.${segment({ userId: 'u-1' })}.s`],
    ['un `exp` qui n’est pas un nombre', jwtExpiringAt('demain')],
  ] as const) {
    test(`${cause} ⇒ échéance inconnue`, () => {
      expect(jwtExpiresAtMs(token)).toBeNull();
    });
  }
});

describe('isJwtDue — échu, ou proche de l’être', () => {
  test('un jeton loin de son échéance n’est pas dû', () => {
    expect(isJwtDue(jwtExpiringAt(NOW / 1000 + 3600), NOW)).toBe(false);
  });

  test('un jeton échu est dû', () => {
    expect(isJwtDue(jwtExpiringAt(NOW / 1000 - 1), NOW)).toBe(true);
  });

  test('un jeton qui échoit dans la marge est dû avant d’être refusé', () => {
    expect(isJwtDue(jwtExpiringAt((NOW + JWT_RENEWAL_MARGIN_MS - 1) / 1000), NOW)).toBe(true);
  });

  test('une échéance illisible n’est jamais « due » : seul un 401 dira que le jeton ne vaut plus', () => {
    expect(isJwtDue('jwt-1', NOW)).toBe(false);
  });
});
