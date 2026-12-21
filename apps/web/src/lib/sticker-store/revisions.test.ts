import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import { createStickerRevisionStore, type RevisionFetcher } from './revisions';

const vectors = JSON.parse(
  readFileSync(new URL('../../../../../packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json', import.meta.url), 'utf8'),
) as { readonly base: { readonly pack: string; readonly rev: number } & Record<string, unknown> };

const BASE = vectors.base;

const served = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const counting = (answer: (url: string) => Response | Promise<Response>) => {
  const urls: string[] = [];
  const fetcher: RevisionFetcher = async (url) => {
    urls.push(url);
    return answer(url);
  };
  return { urls, fetcher };
};

describe('le magasin des manifestes de version (#23217, #23218)', () => {
  test('télécharge le manifeste IMMUABLE d’une paire (pack, version) à son adresse, puis le sert sans réseau', async () => {
    const { urls, fetcher } = counting(() => served(BASE));
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher });
    expect(store.peek('chats-mignons', 3)).toBeUndefined();
    const revision = await store.load('chats-mignons', 3);
    expect(revision?.items.map((item) => item.key)).toEqual(['miaou', 'ronron', 'bonne-nuit', 'carte']);
    expect(urls).toEqual(['https://gate.example/api/v1/sticker-packs/chats-mignons/revisions/3']);
    expect(store.peek('chats-mignons', 3)).toBe(revision ?? undefined);
    await store.load('chats-mignons', 3);
    expect(urls).toHaveLength(1);
  });

  test('deux lectures simultanées font UN téléchargement', async () => {
    const { urls, fetcher } = counting(() => served(BASE));
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher });
    const [a, b] = await Promise.all([store.load('chats-mignons', 3), store.load('chats-mignons', 3)]);
    expect(a).toBe(b);
    expect(urls).toHaveLength(1);
  });

  test('un manifeste d’une AUTRE paire que celle demandée est refusé', async () => {
    const { fetcher } = counting(() => served({ ...BASE, rev: 4 }));
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher });
    expect(await store.load('chats-mignons', 3)).toBeNull();
    expect(store.peek('chats-mignons', 3)).toBeUndefined();
  });

  test('un manifeste que la loi partagée refuse n’est jamais servi', async () => {
    const { fetcher } = counting(() => served({ ...BASE, items: 'rien' }));
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher });
    expect(await store.load('chats-mignons', 3)).toBeNull();
  });

  test('un échec n’est pas retenté avant son délai, puis l’est', async () => {
    let clock = 0;
    let status = 503;
    const { urls, fetcher } = counting(() => served(status === 200 ? BASE : { error: 'x' }, status));
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher, now: () => clock, retryAfterMs: 1000 });
    expect(await store.load('chats-mignons', 3)).toBeNull();
    expect(await store.load('chats-mignons', 3)).toBeNull();
    expect(urls).toHaveLength(1);
    clock = 1001;
    status = 200;
    expect((await store.load('chats-mignons', 3))?.rev).toBe(3);
    expect(urls).toHaveLength(2);
  });

  test('un réseau coupé rend null, jamais une exception', async () => {
    const store = createStickerRevisionStore({
      origin: 'https://gate.example',
      fetcher: async () => {
        throw new TypeError('offline');
      },
    });
    expect(await store.load('chats-mignons', 3)).toBeNull();
  });

  test('la mémoire est BORNÉE : le manifeste le moins récemment lu sort le premier', async () => {
    const { fetcher } = counting((url) => {
      const rev = Number(url.split('/').pop());
      return served({ ...BASE, rev });
    });
    const store = createStickerRevisionStore({ origin: 'https://gate.example', fetcher, capacity: 2 });
    await store.load('chats-mignons', 1);
    await store.load('chats-mignons', 2);
    store.peek('chats-mignons', 1);
    await store.load('chats-mignons', 3);
    expect(store.peek('chats-mignons', 1)?.rev).toBe(1);
    expect(store.peek('chats-mignons', 2)).toBeUndefined();
    expect(store.peek('chats-mignons', 3)?.rev).toBe(3);
  });
});
