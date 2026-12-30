import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { fixtureAuthorPosts } from '@/lib/api/fixtures-rich-text';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createFakeIntersectionObservers } from '@/test-support/fake-intersection-observer';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { kitMount } from '@/test-support/kit-mount';

import { ProfilePostsPanel, type ProfilePostGestures } from './user-profile-posts';

/** LES PUBLICATIONS PAR SIX (#20539) — six cartes à l'ouverture, la suite à mesure que la colonne défile, une page échouée qui ne coûte rien de ce qui est lu. */

const { mount } = kitMount();
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const FIXTURES = { source: apiDeps.source, transport: apiDeps.transport };
const PAGE = 8;
let asked = 0;
let failing = false;
const DEFAULTS = appQueryClient.getDefaultOptions();
let observers = createFakeIntersectionObservers();
let restore: RendreGlobal = () => undefined;

const gestures = { onGesture: () => undefined, onShare: () => undefined, onComment: () => undefined, onRepost: () => undefined, menu: undefined } as unknown as ProfilePostGestures;

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});
beforeEach(() => {
  asked = 0;
  failing = false;
  /* Un échec est rendu tout de suite : la patience des réessais automatiques n'est pas ce que ce fichier mesure. */
  appQueryClient.setDefaultOptions({ ...DEFAULTS, queries: { ...DEFAULTS.queries, retry: false } });
  observers = createFakeIntersectionObservers();
  restore = stubGlobal(globalThis, 'IntersectionObserver', observers.FakeIntersectionObserver);
  const model = fixtureAuthorPosts('u-rich-kwame', null).posts[0];
  if (model === undefined) throw new Error('la fixture ne sert aucune publication');
  deps.source = 'gateway';
  deps.transport = {
    request: async (request: HttpRequest) => {
      asked += 1;
      if (failing) return { ok: false, status: 500, error: 'panne' };
      const isNext = new URL(request.path, 'http://x').searchParams.has('cursor');
      return {
        ok: true,
        data: Array.from({ length: PAGE }, (_, index) => ({ ...model, id: `${isNext ? 'b' : 'a'}${index}` })),
        pagination: isNext ? { limit: 20, hasMore: false, nextCursor: null } : { limit: 20, hasMore: true, nextCursor: 'k1' },
      };
    },
  } as unknown as HttpTransport;
});
afterEach(() => {
  Object.assign(deps, FIXTURES);
  appQueryClient.setDefaultOptions(DEFAULTS);
  appQueryClient.clear();
  restore();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const open = async (): Promise<HTMLElement> => {
  const host = mount(
    <main id="contenu">
      <ProfilePostsPanel language="fr" authorId="u1" stats={null} online gestures={gestures} announce={() => undefined} />
    </main>,
  );
  await settle();
  await settle();
  return host;
};
const cards = (host: HTMLElement): number => host.querySelectorAll('[data-feed-card-id]').length;
const reachEnd = async (host: HTMLElement): Promise<void> => {
  act(() => void host.querySelector('#contenu')?.dispatchEvent(new Event('scroll')));
  act(() => observers.emitAll(1));
  await settle();
};

describe('ProfilePostsPanel — par six, au défilement', () => {
  test('six cartes d’abord ; sans défiler, le bout visible ne découvre ni ne demande rien', async () => {
    const host = await open();
    expect(cards(host)).toBe(6);
    act(() => observers.emitAll(1));
    await settle();
    expect([cards(host), asked]).toEqual([6, 1]);
  });

  test('en défilant, la suite se découvre et la page suivante part, jusqu’à la dernière', async () => {
    const host = await open();
    await reachEnd(host);
    expect(asked).toBe(2);
    expect(cards(host)).toBe(12);
    await reachEnd(host);
    expect(cards(host)).toBe(16);
    expect([asked, host.querySelector('[data-profile-posts-more]')]).toEqual([2, null]);
  });

  test('une page suivante en échec garde ce qui est lu, ne boucle pas, et « Charger plus » la redemande', async () => {
    const host = await open();
    failing = true;
    await reachEnd(host);
    await settle();
    const afterFailure = asked;
    act(() => observers.emitAll(1));
    await settle();
    expect(asked).toBe(afterFailure);
    expect(cards(host)).toBe(8);
    failing = false;
    act(() => host.querySelector<HTMLButtonElement>('[data-profile-posts-more]')?.click());
    await settle();
    await settle();
    expect(cards(host)).toBeGreaterThan(8);
  });
});
