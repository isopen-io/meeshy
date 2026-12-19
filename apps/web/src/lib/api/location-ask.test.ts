import { describe, expect, test } from 'bun:test';

import { askWhereAreYou } from './location-ask';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * « TU ES OÙ ? » (#23175, #23316) — la demande part par le jumeau REST de `location:ask`, sans position jointe ;
 * chaque refus de la passerelle se dit par son nom, jamais par un échec générique.
 */

const PEER = '65a1b2c3d4e5f60718293a4b';

function transport(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const port = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return reply as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport: port }, calls };
}

describe('demander « Tu es où ? »', () => {
  test('la demande part vers la route de la personne, sans position jointe', async () => {
    const { deps, calls } = transport({ ok: true, data: { askId: '0123456789abcdef0123456789abcdef', askedAt: '2026-12-11T10:00:00.000Z' } });
    expect(await askWhereAreYou({ deps, userId: PEER })).toBe('sent');
    expect(calls).toEqual([{ method: 'POST', path: `/api/v1/relations/${PEER}/location/ask`, body: {} }]);
  });

  const REFUSALS = [
    ['SHARED_LOCATION_REQUEST_TOO_SOON', 429, 'too-soon'],
    ['SHARED_LOCATION_REQUEST_FORBIDDEN', 403, 'forbidden'],
    ['SHARED_LOCATION_UNAVAILABLE', 503, 'unavailable'],
    ['SHARED_LOCATION_RATE_LIMITED', 429, 'failed'],
  ] as const;
  for (const [code, status, outcome] of REFUSALS) {
    test(`le refus ${code} se dit par son nom`, async () => {
      const { deps } = transport({ ok: false, code, status, error: 'refus' } as unknown as ApiResult<unknown>);
      expect(await askWhereAreYou({ deps, userId: PEER })).toBe(outcome);
    });
  }

  test('sans réseau : hors ligne ; un autre échec : non envoyée', async () => {
    expect(await askWhereAreYou({ deps: transport({ ok: false, status: 0, error: 'réseau' } as unknown as ApiResult<unknown>).deps, userId: PEER })).toBe('offline');
    expect(await askWhereAreYou({ deps: transport({ ok: false, status: 500, error: 'boum' } as unknown as ApiResult<unknown>).deps, userId: PEER })).toBe('failed');
  });
});
