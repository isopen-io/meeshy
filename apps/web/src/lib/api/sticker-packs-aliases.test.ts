import { describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadStickerAliases } from './sticker-packs';

/**
 * **LA TABLE D'ALIAS DES STICKERS** (#23999) — `GET /api/v1/sticker-packs/aliases`. Une passerelle d'avant le
 * découpage, un réseau absent ou une réponse illisible rendent `null` : rien ne se traduit sur une supposition.
 */

const depsAnswering = (answer: (request: HttpRequest) => ApiResult<unknown>): { deps: ConversationsDeps; paths: string[] } => {
  const paths: string[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      paths.push(`${request.method} ${request.path}`);
      return answer(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport } as unknown as ConversationsDeps, paths };
};

const TABLE = {
  version: 1,
  publisher: 'meeshy',
  packs: { 'meeshy-fait-main': { dir: 'fait-main', successors: ['humour'] } },
  items: { 'fait-main.combo-fiche-0': 'humour/combo-fiche-0' },
};

describe('loadStickerAliases', () => {
  test('lit la table que la passerelle sert, à l’adresse du catalogue', async () => {
    const { deps, paths } = depsAnswering(() => ({ ok: true, data: TABLE }));
    expect(await loadStickerAliases(deps)).toEqual(TABLE);
    expect(paths).toEqual(['GET /api/v1/sticker-packs/aliases']);
  });

  test('une passerelle d’avant le découpage, qui ne connaît pas l’adresse, ne traduit rien', async () => {
    const { deps } = depsAnswering(() => ({ ok: false, status: 404, error: 'Not found' }));
    expect(await loadStickerAliases(deps)).toBeNull();
  });

  test('une réponse illisible ne traduit rien', async () => {
    const { deps } = depsAnswering(() => ({ ok: true, data: { version: 2 } }));
    expect(await loadStickerAliases(deps)).toBeNull();
  });
});
