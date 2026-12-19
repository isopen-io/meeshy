import { describe, expect, test } from 'bun:test';

import { JWT_RENEWAL_MARGIN_MS, isJwtDue, jwtExpiresAtMs } from './jwt-expiry';
import { isJwtSuperseded } from './jwt-order';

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

const stamped = (claims: Record<string, unknown>): string => `${segment({ alg: 'HS256' })}.${segment({ userId: 'u-1', ...claims })}.signature`;

describe('isJwtSuperseded — un jeton plus ancien de la MÊME session se reconnaît (#24006)', () => {
  test('même session, génération plus haute ⇒ dépassé', () => {
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 1, iat: 200 }), stamped({ sid: 's-1', gen: 2, iat: 100 }))).toBe(true);
  });

  test('même session, génération plus basse ⇒ pas dépassé, même émis plus tard', () => {
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 2, iat: 100 }), stamped({ sid: 's-1', gen: 1, iat: 200 }))).toBe(false);
  });

  test('même génération : l’émission la plus récente gagne', () => {
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 3, iat: 100 }), stamped({ sid: 's-1', gen: 3, iat: 101 }))).toBe(true);
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 3, iat: 101 }), stamped({ sid: 's-1', gen: 3, iat: 100 }))).toBe(false);
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 3, iat: 100 }), stamped({ sid: 's-1', gen: 3, iat: 100 }))).toBe(false);
  });

  test('un jeton sans `gen` se lit génération 0, comme la passerelle', () => {
    expect(isJwtSuperseded(stamped({ sid: 's-1', iat: 100 }), stamped({ sid: 's-1', gen: 1, iat: 100 }))).toBe(true);
    expect(isJwtSuperseded(stamped({ iat: 100 }), stamped({ iat: 200 }))).toBe(true);
  });

  test('deux sessions différentes ne se comparent pas : rien n’est dit dépassé', () => {
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 5, iat: 100 }), stamped({ sid: 's-2', iat: 900 }))).toBe(false);
    expect(isJwtSuperseded(stamped({ sid: 's-2', iat: 900 }), stamped({ sid: 's-1', gen: 5, iat: 100 }))).toBe(false);
    expect(isJwtSuperseded(stamped({ iat: 100 }), stamped({ sid: 's-1', gen: 5, iat: 900 }))).toBe(false);
  });

  test('un jeton illisible ne dépasse rien et n’est dépassé par rien', () => {
    expect(isJwtSuperseded('jwt-1', stamped({ sid: 's-1', gen: 9, iat: 900 }))).toBe(false);
    expect(isJwtSuperseded(stamped({ sid: 's-1', gen: 9, iat: 900 }), 'jwt-2')).toBe(false);
    expect(isJwtSuperseded('jwt-1', 'jwt-2')).toBe(false);
  });
});
