import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { apiDeps } from '@/lib/api/deps';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import type { InCommonMedia } from '@/lib/api/in-common';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createFakeIntersectionObservers } from '@/test-support/fake-intersection-observer';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { kitMount } from '@/test-support/kit-mount';

import { ProfileSharedMedia } from './user-profile-shared-media';

/**
 * NOS MÉDIAS PARTAGÉS, PAR SIX (#20539) — deux rangées et le bout de la troisième, qui défile dans son cadre ; la suite
 * au curseur servi, une page à la fois, et jamais une boucle sur un échec.
 */

const { mount } = kitMount();
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const FIXTURES = { source: apiDeps.source, transport: apiDeps.transport };
let asked: HttpRequest[] = [];
let failing = false;
let observers = createFakeIntersectionObservers();
let restore: RendreGlobal = () => undefined;

const photo = (index: number): InCommonMedia => ({ id: `m${index}`, kind: 'image', conversationId: 'c1', src: `/t/${index}.jpg`, name: `p${index}` });
const photos = (count: number, from = 0): readonly InCommonMedia[] => Array.from({ length: count }, (_, index) => photo(from + index));
const wire = (items: readonly InCommonMedia[], nextCursor: string | null) => ({
  parts: {
    media: {
      state: 'open',
      circle: 'ACQUAINTANCE',
      counts: { image: 20 },
      items: items.map((item) => ({ id: item.id, kind: item.kind, conversationId: item.conversationId, thumbnailUrl: item.src, originalName: item.name })),
      pagination: { limit: 12, hasMore: nextCursor !== null, nextCursor },
    },
  },
});

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});
beforeEach(() => {
  asked = [];
  failing = false;
  observers = createFakeIntersectionObservers();
  restore = stubGlobal(globalThis, 'IntersectionObserver', observers.FakeIntersectionObserver);
  deps.source = 'gateway';
  deps.transport = {
    request: async (request: HttpRequest) => {
      asked = [...asked, request];
      if (failing) return { ok: false, status: 500, error: 'panne' };
      /* La page rend une photo déjà tenue : elle ne se peint pas deux fois. */
      return { ok: true, data: wire([photo(11), ...photos(4, 12)], null) };
    },
  } as HttpTransport;
});
afterEach(() => {
  Object.assign(deps, FIXTURES);
  appQueryClient.clear();
  restore();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const show = (count: number, cursor: string | null) => mount(<ProfileSharedMedia language="fr" userId="u1" media={photos(count)} total={20} cursor={cursor} />);
const tiles = (host: ParentNode): number => host.querySelectorAll('[data-in-common-media] img').length;
const reach = async (host: ParentNode): Promise<void> => {
  if (host.querySelector('[data-shared-media-more]') === null) throw new Error('aucune sentinelle à atteindre');
  act(() => observers.emitAll(1));
  await settle();
};

describe('ProfileSharedMedia', () => {
  test('six médias ou moins : la grille entière, sans cadre ni suite', () => {
    const host = show(6, null);
    expect(host.querySelector('[data-shared-media-frame]')?.getAttribute('data-shared-media-frame')).toBe('whole');
    expect(host.querySelector('[data-shared-media-more]')).toBeNull();
  });

  test('au-delà de six, la grille défile dans son cadre ; rien n’est demandé avant que le défilement n’approche du bout', async () => {
    const host = show(12, 'm11');
    await settle();
    expect(host.querySelector('[data-shared-media-frame]')?.getAttribute('data-shared-media-frame')).toBe('scrolls');
    expect(tiles(host)).toBe(12);
    expect(asked).toHaveLength(0);
  });

  test('au bout, la page suivante part du curseur servi, s’ajoute sans doublon, et la dernière page ferme la suite', async () => {
    const host = show(12, 'm11');
    await reach(host);
    expect(asked).toHaveLength(1);
    const query = new URL(asked[0]?.path ?? '', 'http://x').searchParams;
    expect([query.get('parts'), query.get('cursor')]).toEqual(['media', 'm11']);
    expect(tiles(host)).toBe(16);
    expect(host.querySelector('[data-shared-media-more]')).toBeNull();
  });

  test('un échec garde les photos et ne se rejoue qu’au défilement suivant', async () => {
    failing = true;
    const host = show(12, 'm11');
    await reach(host);
    await reach(host);
    expect(asked).toHaveLength(1);
    expect(tiles(host)).toBe(12);
    failing = false;
    act(() => void host.querySelector('[data-shared-media-frame]')?.dispatchEvent(new Event('scroll')));
    await settle();
    expect(tiles(host)).toBe(16);
  });
});
