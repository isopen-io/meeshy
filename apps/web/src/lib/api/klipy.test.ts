import { describe, expect, test } from 'bun:test';

import { createGifSource } from './gif-source';
import type { HttpRequest } from './http';
import { KLIPY_UNREACHABLE, createKlipyClient, klipyCustomerId } from './klipy';
import { createProviderMediaStore } from '../stickers/provider-media';

/** KLIPY appelé par le navigateur (#26642) : l'adresse, l'absence d'en-tête, ce qui s'écarte, et le repli sur le relais. */
const KEY = 'cle-de-temoin-0123456789';
const media = (url: string) => ({ url, width: 220, height: 124 });
const raw = (slug: string, extra: object = {}) => ({
  type: 'gif',
  slug,
  title: ` ${slug} `,
  file: { sm: { webp: media(`https://static.klipy.com/${slug}-sm.webp`) }, md: { gif: { url: `https://static.klipy.com/${slug}-md.gif`, width: 480, height: 270 } } },
  ...extra,
});
const answer = (data: unknown): Response => new Response(JSON.stringify({ result: true, data }));

const klipyOf = (respond: (url: string) => Response | Promise<Response>) => {
  const calls: { readonly url: URL; readonly init: RequestInit | undefined }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url: new URL(url), init });
    return respond(url);
  };
  return { calls, fetchImpl };
};

describe('le client KLIPY', () => {
  test('une recherche est un GET simple : aucun en-tête ajouté, aucun cookie, aucune adresse de page', async () => {
    const { calls, fetchImpl } = klipyOf(() => answer({ data: [raw('chat')], current_page: 2, has_next: true }));
    const result = await createKlipyClient({ key: KEY, customerId: () => 'c-1', fetchImpl }).page({ query: ' bravo ! ', page: 2, locale: 'fr' });

    const { url, init } = calls[0]!;
    expect(`${url.origin}${url.pathname}`).toBe(`https://api.klipy.com/api/v1/${KEY}/gifs/search`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ page: '2', per_page: '24', customer_id: 'c-1', rating: 'pg', q: 'bravo !', locale: 'fr' });
    expect(init?.headers).toBeUndefined();
    expect(init?.method).toBeUndefined();
    expect([init?.credentials, init?.referrerPolicy]).toEqual(['omit', 'no-referrer']);
    expect(result).toEqual({
      ok: true,
      data: {
        items: [{ id: 'chat', title: 'chat', preview: media('https://static.klipy.com/chat-sm.webp'), full: { url: 'https://static.klipy.com/chat-md.gif', width: 480, height: 270 } }],
        page: 2,
        hasNext: true,
        direct: true,
      },
    });
  });

  test('sans recherche, les tendances ; publicité, hôte étranger, http et slug impossible s’écartent', async () => {
    const elsewhere = (url: string) => ({ file: { sm: { webp: media(url) }, md: { gif: media(url) } } });
    const { calls, fetchImpl } = klipyOf(() =>
      answer({ data: [raw('pub', { type: 'ad' }), raw('a/../b'), raw('x', elsewhere('https://klipy.com.example/x.gif')), raw('y', elsewhere('http://static.klipy.com/y.gif')), raw('bon')] }),
    );
    const result = await createKlipyClient({ key: KEY, customerId: () => 'c', fetchImpl }).page({ query: '', page: 1, locale: 'fr' });
    expect(calls[0]?.url.pathname.endsWith('/gifs/trending')).toBe(true);
    expect(result.ok && result.data.items.map((item) => item.id)).toEqual(['bon']);
  });

  test('l’envoi se signale, avec la recherche, et son échec ne remonte pas', async () => {
    const { calls, fetchImpl } = klipyOf(() => Promise.reject(new TypeError('Failed to fetch')));
    createKlipyClient({ key: KEY, customerId: () => 'c-1', fetchImpl }).reportShare('chat', ' miaou ');
    await Promise.resolve();
    expect(calls[0]?.url.pathname).toBe(`/api/v1/${KEY}/gifs/share/chat`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ customer_id: 'c-1', q: 'miaou' });
  });

  test('le customer_id est tiré une fois par installation, sans rien du compte', () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    const first = klipyCustomerId(storage);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(klipyCustomerId(storage)).toBe(first);
  });
});

const gatewayOf = (integrations: 'served' | 'null' | 404 | 500) => {
  const requests: HttpRequest[] = [];
  const request = async (one: HttpRequest) => {
    requests.push(one);
    if (one.path.includes('/integrations')) {
      if (typeof integrations === 'number') return { ok: false as const, status: integrations, error: 'x' };
      return { ok: true as const, data: { klipy: integrations === 'served' ? { key: KEY } : null } };
    }
    return { ok: true as const, data: { items: [], page: 1, hasNext: false } };
  };
  const count = (part: string) => requests.filter(({ path }) => path.includes(part)).length;
  return { deps: { source: 'gateway', transport: { request } } as unknown as Parameters<typeof createGifSource>[0]['deps'], requests, count };
};
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

describe('d’où viennent les GIF', () => {
  test('clé servie : une lecture de /integrations pour la session, la plateforme déclarée, et aucun relais', async () => {
    const gateway = gatewayOf('served');
    const { calls, fetchImpl } = klipyOf(() => answer({ data: [raw('chat')] }));
    const source = createGifSource({ deps: gateway.deps, fetchImpl, customerId: () => 'c' });
    expect(await source.offered()).toBe(true);
    await source.page({ query: '', page: 1 });
    await source.page({ query: 'chat', page: 1 });
    expect(gateway.count('/integrations')).toBe(1);
    expect(gateway.requests[0]?.headers).toEqual({ 'X-Meeshy-Platform': 'web' });
    expect(gateway.count('/gifs')).toBe(0);
    expect(calls).toHaveLength(2);
  });

  test('`null` : la fonction n’existe pas', async () => {
    const source = createGifSource({ deps: gatewayOf('null').deps });
    expect(await source.offered()).toBe(false);
    expect(await source.klipy()).toBeNull();
  });

  test('passerelle d’avant /integrations (404) : le relais, retenu pour la session', async () => {
    const gateway = gatewayOf(404);
    const { calls, fetchImpl } = klipyOf(() => answer({ data: [] }));
    const source = createGifSource({ deps: gateway.deps, fetchImpl, customerId: () => 'c' });
    expect(await source.offered()).toBe(true);
    await source.page({ query: '', page: 1 });
    await source.page({ query: 'a', page: 1 });
    expect([gateway.count('/integrations'), gateway.count('/gifs'), calls.length]).toEqual([1, 2, 0]);
  });

  test('une panne passagère de /integrations ne se retient pas', async () => {
    const gateway = gatewayOf(500);
    const source = createGifSource({ deps: gateway.deps });
    await source.page({ query: '', page: 1 });
    await source.page({ query: '', page: 1 });
    expect(gateway.count('/integrations')).toBe(2);
  });

  test('appel direct bloqué (CORS) : le relais répond, et la session n’y retourne plus', async () => {
    const gateway = gatewayOf('served');
    const { calls, fetchImpl } = klipyOf(offline);
    const source = createGifSource({ deps: gateway.deps, fetchImpl, customerId: () => 'c', online: () => true });
    const first = await source.page({ query: '', page: 1 });
    await source.page({ query: 'a', page: 1 });
    expect(first.ok && first.data.direct).toBeUndefined();
    expect([calls.length, gateway.count('/gifs')]).toEqual([1, 2]);
  });

  test('hors ligne, le relais n’est pas adopté : l’appel direct reprend au retour', async () => {
    const gateway = gatewayOf('served');
    const { fetchImpl } = klipyOf(offline);
    const result = await createGifSource({ deps: gateway.deps, fetchImpl, customerId: () => 'c', online: () => false }).page({ query: '', page: 1 });
    expect(!result.ok && result.code).toBe(KLIPY_UNREACHABLE);
    expect(gateway.count('/gifs')).toBe(0);
  });

  test('autre compte : la clé se relit', async () => {
    const gateway = gatewayOf('served');
    const source = createGifSource({ deps: gateway.deps });
    await source.offered();
    source.forget();
    await source.offered();
    expect(gateway.count('/integrations')).toBe(2);
  });
});

describe('les GIF reçus par référence', () => {
  const reference = (slug: string) => ({ kind: 'provider', provider: 'klipy', media: 'gif', slug, title: slug, width: 480, height: 270 }) as const;
  const storeOver = (served: readonly string[] | null) => {
    const lots: (readonly string[])[] = [];
    let time = 0;
    const store = createProviderMediaStore({
      batchMs: 0,
      now: () => time,
      klipy: async () => ({
        items: async (slugs) => {
          lots.push(slugs);
          return served === null ? null : slugs.filter((slug) => served.includes(slug)).map((id) => ({ id, title: id, preview: media(`https://static.klipy.com/${id}.webp`), full: media('https://static.klipy.com/f.gif') }));
        },
      }),
    });
    return { store, lots, wait: (ms: number) => void (time += ms) };
  };

  test('ceux qui paraissent ensemble partent en une requête, puis restent en mémoire jusqu’au changement de compte', async () => {
    const { store, lots } = storeOver(['a', 'b']);
    const [a] = await Promise.all([store.load(reference('a')), store.load(reference('b')), store.load(reference('a'))]);
    await store.load(reference('a'));
    expect(lots).toEqual([['a', 'b']]);
    expect(a?.url).toBe('https://static.klipy.com/a.webp');
    store.clear();
    expect(store.peek(reference('a'))).toBeUndefined();
  });

  test('retiré chez KLIPY : retenu cinq minutes ; un échec passager ne l’est pas', async () => {
    const gone = storeOver([]);
    expect(await gone.store.load(reference('x'))).toBeNull();
    await gone.store.load(reference('x'));
    expect(gone.lots).toHaveLength(1);
    gone.wait(5 * 60_000);
    expect(gone.store.peek(reference('x'))).toBeUndefined();

    const down = storeOver(null);
    await down.store.load(reference('x'));
    await down.store.load(reference('x'));
    expect(down.lots).toHaveLength(2);
  });

  test('cinquante slugs par requête', async () => {
    const { calls, fetchImpl } = klipyOf(() => answer([raw('s1')]));
    const found = await createKlipyClient({ key: KEY, customerId: () => 'c', fetchImpl }).items(Array.from({ length: 51 }, (_, i) => `s${i}`));
    expect(calls.map(({ url }) => url.searchParams.get('slugs')?.split(',').length)).toEqual([50, 1]);
    expect(found?.[0]?.id).toBe('s1');
  });
});
