import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { ApiError } from './client';
import { createAppQueryClient } from './query-client';
import { retryDelay } from './query-retry';
import { installReturnAuthority } from './return-rereads';

/**
 * **UN REDÉPLOIEMENT OU UN 429 NE FAIT PLUS DE RAFALE** (#26657) — la passerelle
 * s'absente trente à cinquante secondes : trois essais en trois secondes
 * tombaient tous dans le trou, sur toutes les requêtes à la fois.
 */
const refused = (status: number, retryAfter?: number): ApiError => new ApiError({ ok: false, status, error: 'indisponible', ...(retryAfter === undefined ? {} : { retryAfter }) });

const realSetTimeout = globalThis.setTimeout;
const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  globalThis.setTimeout = realSetTimeout;
});

/** Les reculs d'une seconde et plus passent sur-le-champ, et se notent. */
function watchedDelays(): readonly number[] {
  const delays: number[] = [];
  globalThis.setTimeout = ((run: () => void, ms?: number) => {
    const isRecoil = ms !== undefined && ms >= 900 && ms <= 120_000;
    if (isRecoil) delays.push(ms);
    return realSetTimeout(run, isRecoil ? 0 : ms);
  }) as unknown as typeof setTimeout;
  return delays;
}

const expectWithin = (ms: number | undefined, from: number, to: number): void => {
  expect(ms).toBeGreaterThanOrEqual(from * 1000);
  expect(ms).toBeLessThanOrEqual(to * 1000);
};

const appClient = () => {
  const memory = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  return createAppQueryClient({ storage: memory, buster: 'b' });
};

async function attemptsOf(error: ApiError, options: { readonly held?: unknown; readonly live?: boolean } = {}) {
  const queryClient = appClient();
  if (options.held !== undefined) queryClient.setQueryData(['probe'], options.held, { updatedAt: 1 });
  if (options.live === true) running.push(installReturnAuthority({ queryClient, holds: () => true, rereads: () => undefined }));
  const delays = watchedDelays();
  let attempts = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey: ['probe'],
    queryFn: () => {
      attempts += 1;
      return Promise.reject(error);
    },
  });
  await new Promise<void>((resolve) => {
    running.push(observer.subscribe(({ isFetching, isError }) => (!isFetching && isError ? resolve() : undefined)));
  });
  return { attempts, delays, data: observer.getCurrentResult().data };
}

describe('la passerelle est absente (#26657)', () => {
  test('502, 503, 504 : quatre essais étalés sur 35 à 53 secondes, avant de dire l’erreur', async () => {
    for (const status of [502, 503, 504]) {
      const { attempts, delays } = await attemptsOf(refused(status));
      expect(attempts).toBe(4);
      expectWithin(delays[0], 5, 7.5);
      expectWithin(delays[1], 10, 15);
      expectWithin(delays[2], 20, 30);
      globalThis.setTimeout = realSetTimeout;
    }
  });

  test('chaque appareil revient à son propre instant', () => {
    expect(new Set(Array.from({ length: 20 }, () => retryDelay(0, refused(503)))).size).toBeGreaterThan(10);
  });

  test('une relecture de fond ne rejoue pas : la reconnexion la relancera, et l’écran garde ce qu’il montrait', async () => {
    const { attempts, data } = await attemptsOf(refused(503), { held: 'en cache' });
    expect(attempts).toBe(1);
    expect(data).toBe('en cache');
  });

  test('connecté, rien ne la relancerait : elle garde ses reculs', async () => {
    expect((await attemptsOf(refused(503), { held: 'en cache', live: true })).attempts).toBe(4);
  });
});

describe('Retry-After (#26657)', () => {
  test('l’attente demandée se respecte, jamais raccourcie', () => {
    expectWithin(retryDelay(0, refused(429, 30)), 30, 45);
    expectWithin(retryDelay(2, refused(429, 3)), 20, 30);
  });

  test('au-delà d’une minute, l’erreur se dit au lieu de faire attendre l’écran', async () => {
    expect((await attemptsOf(refused(429, 900))).attempts).toBe(1);
  });
});

describe('ce qui ne change pas', () => {
  test('une panne réseau ou un 500 : trois essais, une puis deux secondes, même devant un cache', async () => {
    const { attempts, delays } = await attemptsOf(refused(500), { held: 'en cache' });
    expect(attempts).toBe(3);
    expect(delays).toEqual([1_000, 2_000]);
  });

  test('un refus ne se rejoue pas', async () => {
    expect((await attemptsOf(refused(403))).attempts).toBe(1);
  });
});
