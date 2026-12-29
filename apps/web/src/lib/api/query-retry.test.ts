import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { stubGlobal } from '@/test-support/global-patch';
import { watchRecoils } from '@/test-support/recoil-watch';

import { ApiError } from './client';
import { createAppQueryClient } from './query-client';
import { retryDelay } from './query-retry';
import { installReturnAuthority, type ReturnAuthority } from './return-rereads';

/**
 * **UN REDÉPLOIEMENT OU UN 429 NE FAIT PLUS DE RAFALE** (#26657) — la passerelle
 * s'absente trente à cinquante secondes : trois essais en trois secondes
 * tombaient tous dans le trou, sur toutes les requêtes à la fois.
 */
const refused = (status: number, retryAfter?: number, code?: string): ApiError =>
  new ApiError({ ok: false, status, error: 'indisponible', ...(retryAfter === undefined ? {} : { retryAfter }), ...(code === undefined ? {} : { code }) });

const running: (() => void)[] = [];
afterEach(() => running.splice(0).forEach((stop) => stop()));

const expectWithin = (ms: number | undefined, from: number, to: number): void => {
  expect(ms).toBeGreaterThanOrEqual(from * 1000);
  expect(ms).toBeLessThanOrEqual(to * 1000);
};

const appClient = () => {
  const memory = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  return createAppQueryClient({ storage: memory, buster: 'b' });
};

type Connection = Pick<ReturnAuthority, 'holds' | 'relaunches'>;
const LIVE: Connection = { holds: () => true };
const CUT: Connection = { holds: () => false, relaunches: ({ queryKey }) => queryKey[0] === 'relue' };

async function attemptsOf(error: ApiError, options: { readonly held?: unknown; readonly connection?: Connection; readonly family?: string } = {}) {
  const queryClient = appClient();
  const queryKey = [options.family ?? 'relue', 'probe'];
  if (options.held !== undefined) queryClient.setQueryData(queryKey, options.held, { updatedAt: 1 });
  if (options.connection !== undefined) running.push(installReturnAuthority({ queryClient, rereads: () => undefined, ...options.connection }));
  const { recoils: delays, restore } = watchRecoils();
  running.push(restore);
  let attempts = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey,
    queryFn: () => {
      attempts += 1;
      return Promise.reject(error);
    },
  });
  await new Promise<void>((resolve) => {
    running.push(observer.subscribe(({ isFetching, isError }) => (!isFetching && isError ? resolve() : undefined)));
  });
  restore();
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
    }
  });

  test('chaque appareil revient à son propre instant', () => {
    expect(new Set(Array.from({ length: 20 }, () => retryDelay(0, refused(503)))).size).toBeGreaterThan(10);
  });

  test('une relecture de fond ne rejoue pas : la reconnexion la relancera, et l’écran garde ce qu’il montrait', async () => {
    const { attempts, data } = await attemptsOf(refused(503), { held: 'en cache', connection: CUT });
    expect(attempts).toBe(1);
    expect(data).toBe('en cache');
  });

  test('connecté, rien ne la relancerait : elle garde ses reculs', async () => {
    expect((await attemptsOf(refused(503), { held: 'en cache', connection: LIVE })).attempts).toBe(4);
  });

  test('la reconnexion ne la relit pas, ou aucune connexion n’existe : elle garde ses reculs', async () => {
    expect((await attemptsOf(refused(503), { held: 'en cache', connection: CUT, family: 'laissée' })).attempts).toBe(4);
    expect((await attemptsOf(refused(503), { held: 'en cache' })).attempts).toBe(4);
  });

  test('sans rien en cache, une lecture se rejoue même si la reconnexion la relira : quelqu’un attend devant un écran vide', async () => {
    expect((await attemptsOf(refused(503), { connection: CUT })).attempts).toBe(4);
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

/**
 * **LES MÊMES ATTENTES QU'IOS** — les règles d'`APIRetryPolicy`
 * (`APIRequestPipelineTests.swift`), gigue nulle. `waits` : l'attente avant chaque
 * rejeu, en secondes ; la lecture se dit en erreur après la dernière. Android
 * (`RetryDecision.kt`) partage l'échelle longue, pas encore l'échelle courte du
 * `503` signé ni l'abandon au-delà d'une minute.
 */
type RetryVector = { readonly name: string; readonly status: number; readonly code?: string; readonly retryAfter?: number; readonly waits: readonly number[] };

const VECTORS: readonly RetryVector[] = [
  { name: 'un proxy sans passerelle derrière', status: 503, waits: [5, 10, 20] },
  { name: 'la vidange, délai lisible', status: 503, code: 'SERVICE_SHUTTING_DOWN', retryAfter: 5, waits: [5, 10, 20] },
  { name: 'la vidange, délai non exposé', status: 503, code: 'SERVICE_SHUTTING_DOWN', waits: [5, 10, 20] },
  { name: 'un verrou pris', status: 503, code: 'SOS_BUSY', waits: [2, 4] },
  { name: 'une fonction absente', status: 503, code: 'KERNEL_UNAVAILABLE', waits: [2, 4] },
  { name: 'un refus signé qui demande un délai', status: 503, code: 'SOS_BUSY', retryAfter: 5, waits: [5, 10, 20] },
  { name: 'un 429 signé', status: 429, code: 'SOS_BUSY', waits: [5, 10, 20] },
  { name: 'un 429 qui demande plus que le barreau', status: 429, retryAfter: 12, waits: [12, 12, 20] },
  { name: 'un 429 de plus d’une minute', status: 429, retryAfter: 900, waits: [] },
  { name: 'un refus définitif', status: 404, code: 'POST_NOT_FOUND', waits: [] },
];

describe('les vecteurs communs avec iOS (#26657)', () => {
  for (const { name, status, code, retryAfter, waits } of VECTORS) {
    test(`${name} : ${waits.length === 0 ? 'aucun rejeu' : `${waits.join(', ')} s`}`, async () => {
      running.push(stubGlobal(Math, 'random', () => 0));
      const { attempts, delays } = await attemptsOf(refused(status, retryAfter, code));
      expect(delays).toEqual(waits.map((seconds) => seconds * 1_000));
      expect(attempts).toBe(waits.length + 1);
    });
  }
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
