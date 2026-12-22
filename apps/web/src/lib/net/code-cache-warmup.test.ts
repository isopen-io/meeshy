import { describe, expect, test } from 'bun:test';

import { codeAssetsToWarm, warmCodeCache, type CodeCacheWarmupEnvironment } from './code-cache-warmup';

const ORIGIN = 'https://meeshy.me';

const environment = (overrides: Partial<CodeCacheWarmupEnvironment> = {}) => {
  const fetched: string[] = [];
  const env: CodeCacheWarmupEnvironment = {
    origin: ORIGIN,
    loaded: () => [
      `${ORIGIN}/assets/index-a.js`,
      `${ORIGIN}/assets/thread-b.js`,
      `${ORIGIN}/assets/thread-b.css`,
      `${ORIGIN}/assets/thread-b.js`,
      `${ORIGIN}/brand/logo.png`,
      `${ORIGIN}/api/v1/conversations`,
      'https://gate.meeshy.me/assets/autre-origine.js',
    ],
    controlled: () => Promise.resolve(),
    cached: (url) => Promise.resolve(url.endsWith('/index-a.js')),
    fetch: (url) => {
      fetched.push(url);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { env, fetched };
};

describe('le code chargé avant le contrôle du worker rejoint son seau (#25664, D-269)', () => {
  test("seuls les scripts et feuilles de `/assets/` de l'origine sont retenus, une fois chacun", () => {
    const { env } = environment();
    expect(codeAssetsToWarm(env.loaded(), ORIGIN)).toEqual([
      `${ORIGIN}/assets/index-a.js`,
      `${ORIGIN}/assets/thread-b.js`,
      `${ORIGIN}/assets/thread-b.css`,
    ]);
  });

  test('une fois la page contrôlée, ce que aucun seau ne porte est redemandé à travers le worker', async () => {
    const { env, fetched } = environment();
    expect(await warmCodeCache(env)).toEqual([`${ORIGIN}/assets/thread-b.js`, `${ORIGIN}/assets/thread-b.css`]);
    expect(fetched).toEqual([`${ORIGIN}/assets/thread-b.js`, `${ORIGIN}/assets/thread-b.css`]);
  });

  test('rien ne part avant que le worker contrôle la page : une requête non contrôlée ne rangerait rien', async () => {
    const order: string[] = [];
    const { env } = environment({
      controlled: () => Promise.resolve().then(() => void order.push('contrôlée')),
      fetch: (url) => {
        order.push(url);
        return Promise.resolve();
      },
    });
    await warmCodeCache(env);
    expect(order[0]).toBe('contrôlée');
  });

  test('un échec réseau ne lève pas : le réchauffage est un bonus, jamais une condition', async () => {
    const { env } = environment({ fetch: () => Promise.reject(new Error('hors ligne')) });
    expect(await warmCodeCache(env)).toEqual([`${ORIGIN}/assets/thread-b.js`, `${ORIGIN}/assets/thread-b.css`]);
  });
});
