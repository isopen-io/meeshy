import { describe, expect, test } from 'bun:test';

import * as gifsEndpoints from '@meeshy/shared/api/endpoints/gifs';

import { gifFileOf, loadGifs } from './gifs';
import type { ConversationsDeps } from './conversations';

/** Le port de la recherche de GIF (#22997) : la bonne route, et rien qu'une URL https ne sort. */

type Request = { readonly method: string; readonly path: string };

const depsAnswering = (data: unknown, seen: Request[]): ConversationsDeps =>
  ({
    source: 'api',
    transport: {
      request: async (request: Request) => {
        seen.push(request);
        return { ok: true, data };
      },
    },
  }) as unknown as ConversationsDeps;

const media = (url: string) => ({ url, width: 10, height: 10 });

describe('loadGifs', () => {
  test('sans requête, ce sont les tendances ; avec une requête, la recherche', async () => {
    const seen: Request[] = [];
    const deps = depsAnswering({ items: [], page: 1, hasNext: false }, seen);
    await loadGifs(deps, { query: '  ', page: 1 });
    await loadGifs(deps, { query: ' bravo ', page: 2, locale: 'fr' });

    expect(seen[0]?.path).toBe(`${gifsEndpoints.trending}?page=1`);
    expect(seen[1]?.path).toBe(`${gifsEndpoints.search}?page=2&q=bravo&locale=fr`);
  });

  test('un élément dont un média n’est pas en https ne sort pas', async () => {
    const items = [
      { id: 'ok', title: '', preview: media('https://a/p.webp'), full: media('https://a/f.gif') },
      { id: 'http', title: '', preview: media('https://a/p.webp'), full: media('http://a/f.gif') },
      { id: 'cassé' },
    ];
    const result = await loadGifs(depsAnswering({ items, page: 1, hasNext: true }, []), { query: '', page: 1 });

    expect(result.ok && result.data.items.map((item) => item.id)).toEqual(['ok']);
    expect(result.ok && result.data.hasNext).toBe(true);
  });
});

describe('gifFileOf', () => {
  test('le GIF téléchargé devient un fichier nommé par son id', async () => {
    const file = await gifFileOf({ id: 'chat', full: media('https://a/f.gif') }, async () => new Response(new Uint8Array([0x47, 0x49, 0x46]), { headers: { 'content-type': 'image/gif' } }));

    expect(file?.name).toBe('gif-chat.gif');
    expect(file?.size).toBe(3);
  });

  test('un téléchargement refusé rend null', async () => {
    expect(await gifFileOf({ id: 'chat', full: media('https://a/f.gif') }, async () => new Response('', { status: 404 }))).toBeNull();
    expect(await gifFileOf({ id: 'chat', full: media('https://a/f.gif') }, async () => Promise.reject(new Error('réseau')))).toBeNull();
  });
});
