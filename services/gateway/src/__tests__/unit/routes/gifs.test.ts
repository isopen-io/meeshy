/**
 * `/gifs` (#22996) — le relais KLIPY traverse le VRAI sérialiseur : un champ
 * oublié au schéma serait retiré en silence, et la clé ne doit jamais sortir.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

import { gifProviderFromEnv, gifsRoutes } from '../../../routes/gifs';
import { gifItemFromKlipy, klipyGifProvider, type GifProvider } from '../../../services/gifs/klipyGifs';

const KEY = 'sk-klipy-secret';

const klipyItem = (slug: string, extra: Record<string, unknown> = {}) => ({
  id: 1,
  slug,
  title: `Titre ${slug}`,
  file: {
    sm: { webp: { url: `https://static.klipy.com/${slug}-sm.webp`, width: 220, height: 160 } },
    md: { gif: { url: `https://static.klipy.com/${slug}-md.gif`, width: 480, height: 350 } },
  },
  ...extra,
});

type Call = { readonly url: string };

function fakeFetch(pages: readonly unknown[], calls: Call[] = []) {
  let index = 0;
  return {
    calls,
    fetch: async (url: string) => {
      calls.push({ url });
      const body = pages[Math.min(index, pages.length - 1)];
      index += 1;
      return { ok: true, status: 200, json: async () => body };
    },
  };
}

const klipyPage = (items: readonly unknown[], hasNext = true) => ({ result: true, data: { data: items, current_page: 1, per_page: 24, has_next: hasNext } });

async function buildApp(options: { provider?: GifProvider | null; anonymous?: boolean } = {}) {
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = options.anonymous
      ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1', participantId: 'p1' }
      : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: 'u1', registeredUser: { id: 'u1', role: 'USER' } };
  });
  await app.register(gifsRoutes, { provider: options.provider === undefined ? null : options.provider });
  await app.ready();
  return app;
}

describe('la recherche de GIF passe par la passerelle (#22996)', () => {
  it('sans clé configurée, la route dit que la recherche n’est pas disponible', async () => {
    const app = await buildApp({ provider: null });
    const res = await app.inject({ method: 'GET', url: '/trending' });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('GIFS_UNAVAILABLE');
    await app.close();
  });

  it('les tendances arrivent sous une forme indépendante du fournisseur, et la clé ne sort jamais', async () => {
    const upstream = fakeFetch([klipyPage([klipyItem('chat'), klipyItem('chien')])]);
    const app = await buildApp({ provider: klipyGifProvider({ apiKey: KEY, fetch: upstream.fetch }) });
    const res = await app.inject({ method: 'GET', url: '/trending?locale=fr_FR' });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      items: [
        { id: 'chat', title: 'Titre chat', preview: { url: 'https://static.klipy.com/chat-sm.webp', width: 220, height: 160 }, full: { url: 'https://static.klipy.com/chat-md.gif', width: 480, height: 350 } },
        { id: 'chien', title: 'Titre chien', preview: { url: 'https://static.klipy.com/chien-sm.webp', width: 220, height: 160 }, full: { url: 'https://static.klipy.com/chien-md.gif', width: 480, height: 350 } },
      ],
      page: 1,
      hasNext: true,
    });
    expect(res.body).not.toContain(KEY);
    expect(upstream.calls[0]?.url).toContain(`/${KEY}/gifs/trending?`);
    expect(upstream.calls[0]?.url).toContain('locale=fr_FR');
    expect(upstream.calls[0]?.url).toContain('rating=pg');
    await app.close();
  });

  it('la recherche relaie le terme, exige un terme, et ne relaie aucun identifiant de compte', async () => {
    const upstream = fakeFetch([klipyPage([klipyItem('bravo')], false)]);
    const app = await buildApp({ provider: klipyGifProvider({ apiKey: KEY, fetch: upstream.fetch }) });

    expect((await app.inject({ method: 'GET', url: '/search' })).statusCode).toBe(400);
    const res = await app.inject({ method: 'GET', url: '/search?q=bravo%20%C3%A0%20toi&page=2' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.hasNext).toBe(false);
    const url = new URL(upstream.calls[0]?.url ?? '');
    expect(url.searchParams.get('q')).toBe('bravo à toi');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.toString()).not.toContain('u1');
    await app.close();
  });

  it('un compte anonyme est refusé', async () => {
    const app = await buildApp({ anonymous: true, provider: klipyGifProvider({ apiKey: KEY, fetch: fakeFetch([klipyPage([])]).fetch }) });
    expect((await app.inject({ method: 'GET', url: '/trending' })).statusCode).toBe(403);
    await app.close();
  });

  it('un fournisseur en panne rend 502, sans rien dire de la clé', async () => {
    const provider = klipyGifProvider({ apiKey: KEY, fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
    const app = await buildApp({ provider });
    const res = await app.inject({ method: 'GET', url: '/trending' });
    expect(res.statusCode).toBe(502);
    expect(res.json().code).toBe('GIFS_UPSTREAM');
    expect(res.body).not.toContain(KEY);
    await app.close();
  });
});

describe('ce que le relais garde de la réponse amont', () => {
  it('écarte une publicité, une URL non https ou hors du CDN de KLIPY, et un élément sans fichier', () => {
    expect(gifItemFromKlipy(klipyItem('pub', { type: 'ad' }))).toBeNull();
    expect(gifItemFromKlipy({ slug: 'nu' })).toBeNull();
    expect(gifItemFromKlipy({ slug: 'http', file: { sm: { gif: { url: 'http://x.test/a.gif', width: 1, height: 1 } }, md: { gif: { url: 'http://x.test/b.gif', width: 1, height: 1 } } } })).toBeNull();
    const elsewhere = { url: 'https://tracker.example/a.gif', width: 1, height: 1 };
    expect(gifItemFromKlipy({ slug: 'ailleurs', file: { sm: { gif: elsewhere }, md: { gif: elsewhere } } })).toBeNull();
    expect(gifItemFromKlipy({ slug: 'pluriel', files: klipyItem('pluriel').file })?.id).toBe('pluriel');
  });

  it('sert la même requête depuis son cache pendant cinq minutes', async () => {
    let clock = 0;
    const upstream = fakeFetch([klipyPage([klipyItem('a')]), klipyPage([klipyItem('b')])]);
    const provider = klipyGifProvider({ apiKey: KEY, fetch: upstream.fetch, now: () => clock });

    expect((await provider.trending({ page: 1 })).items[0]?.id).toBe('a');
    clock = 4 * 60 * 1000;
    expect((await provider.trending({ page: 1 })).items[0]?.id).toBe('a');
    expect(upstream.calls).toHaveLength(1);
    clock = 6 * 60 * 1000;
    expect((await provider.trending({ page: 1 })).items[0]?.id).toBe('b');
    expect(upstream.calls).toHaveLength(2);
  });

  it('un fournisseur qui ne répond pas à temps rend une erreur de délai', async () => {
    const provider = klipyGifProvider({
      apiKey: KEY,
      timeoutMs: 10,
      fetch: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
    });
    await expect(provider.trending({ page: 1 })).rejects.toMatchObject({ reason: 'timeout' });
  });
});

describe('le relais lit la clé KLIPY de la plateforme web, la seule qui l’appelle (#23011)', () => {
  const WEB_KEY = 'klipy-web-key-0123456789abcdef';

  it('la clé web suffit à configurer le relais', () => {
    expect(gifProviderFromEnv({ KLIPY_WEB_API_KEY: WEB_KEY })).not.toBeNull();
  });

  it('une variable sans plateforme ne configure rien : KLIPY_API_KEY n’existe pas', () => {
    expect(gifProviderFromEnv({ KLIPY_API_KEY: WEB_KEY })).toBeNull();
  });

  it('la clé d’une autre plateforme ne configure pas le relais du web', () => {
    expect(gifProviderFromEnv({ KLIPY_IOS_API_KEY: WEB_KEY, KLIPY_ANDROID_API_KEY: WEB_KEY })).toBeNull();
  });
});
