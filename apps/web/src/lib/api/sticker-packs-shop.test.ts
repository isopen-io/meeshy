import { afterEach, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadStickerShop, resetFixturePacksForTests } from './sticker-packs';

/**
 * **LA BOUTIQUE DE STICKERS LIT LE CATALOGUE MEESHY** (#26352) — le rayon
 * `sticker` de la vitrine unique (`GET /packs/shop?domains=sticker`) : les
 * intégrés, les packs officiels versionnés et ceux des tiers. La route figée
 * `GET /sticker-packs` ne sert jamais les officiels ; elle n'est plus lue que
 * face à un serveur qui ne connaît pas la vitrine.
 */

type Answer = (request: HttpRequest) => ApiResult<unknown>;

const depsAnswering = (answer: Answer): { deps: ConversationsDeps; calls: HttpRequest[] } => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return answer(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport }, calls };
};

const summary = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: slug,
  description: '',
  author: 'Meeshy',
  builtin: false,
  status: 'approved',
  itemCount: 24,
  kinds: [],
  coverUrl: `/api/v1/pack-assets/${slug}.webp`,
  installed: false,
  installCount: 0,
  ...extra,
});

const official = (slug: string, extra: Record<string, unknown> = {}) =>
  summary(slug, {
    domain: 'sticker',
    origin: 'official',
    removable: true,
    installedByDefault: false,
    version: 3,
    names: { fr: { name: 'Amour', description: 'Les mots doux.' }, en: { name: 'Love', description: 'Sweet words.' } },
    publisher: { slug: 'meeshy', name: 'Meeshy', verified: true, official: true },
    ...extra,
  });

afterEach(() => resetFixturePacksForTests());

describe('loadStickerShop', () => {
  test('lit le rayon des stickers de la vitrine unique : intégrés, officiels et tiers, dans l’ordre servi', async () => {
    const { deps, calls } = depsAnswering(() => ({
      ok: true,
      data: {
        domains: [
          {
            domain: 'sticker',
            packs: [
              summary('mee', { domain: 'sticker', builtin: true, installed: true, removable: false, coverUrl: null, itemCount: 0 }),
              official('amour'),
              summary('chats-de-paris', { domain: 'sticker', author: 'Studio Minou' }),
              { slug: 'illisible' },
            ],
          },
          { domain: 'wallpaper', packs: [summary('fond')] },
        ],
        balance: 12,
      },
    }));
    const result = await loadStickerShop(deps);
    expect(calls.map((call) => call.path)).toEqual(['/api/v1/packs/shop?domains=sticker']);
    expect(result.ok && result.data.map((pack) => pack.slug)).toEqual(['mee', 'amour', 'chats-de-paris']);
    const [mee, amour, chats] = result.ok ? result.data : [];
    expect(mee).toMatchObject({ builtin: true, installed: true, removable: false });
    expect(mee?.origin).toBeUndefined();
    expect(amour).toMatchObject({ origin: 'official', removable: true, itemCount: 24, installed: false });
    expect(amour?.names?.en).toEqual({ name: 'Love', description: 'Sweet words.' });
    expect(chats?.origin).toBeUndefined();
    expect(chats?.removable).toBeUndefined();
  });

  test('un serveur qui ne connaît pas la vitrine (404) : la boutique historique des stickers', async () => {
    const { deps, calls } = depsAnswering((request) =>
      request.path === '/api/v1/sticker-packs' ? { ok: true, data: [summary('chats-de-paris')] } : { ok: false, status: 404, error: 'Not found' },
    );
    const result = await loadStickerShop(deps);
    expect(calls.map((call) => call.path)).toEqual(['/api/v1/packs/shop?domains=sticker', '/api/v1/sticker-packs']);
    expect(result.ok && result.data.map((pack) => pack.slug)).toEqual(['chats-de-paris']);
  });

  test('une panne n’est pas une boutique vide, et une réponse illisible non plus', async () => {
    const down = await loadStickerShop(depsAnswering(() => ({ ok: false, status: 503, error: 'indisponible' })).deps);
    expect(down).toMatchObject({ ok: false, status: 503 });
    const unreadable = await loadStickerShop(depsAnswering(() => ({ ok: true, data: { packs: [] } })).deps);
    expect(unreadable).toMatchObject({ ok: false, code: 'DECODE' });
  });

  test('la démonstration montre ses packs intégrés, sans réseau', async () => {
    const { deps, calls } = depsAnswering(() => ({ ok: false, status: 500, error: 'ne doit pas partir' }));
    const result = await loadStickerShop({ ...deps, source: 'fixtures' });
    expect(calls).toEqual([]);
    expect(result.ok && result.data.map((pack) => pack.slug)).toEqual(['mee', 'meo', 'mee-et-meo']);
  });
});
