import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from './http';
import { mediaLibraryAvailability } from './media-library-availability';
import { fetchMediaLibrary, keepableOf, mediaLibraryQueryOptions, scenesInOrder, type SceneMedia, type ScenesPage } from './media-library';
import { estClefNonPersistable } from './souverain';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'm1', mimeType: 'image/jpeg', fileUrl: '/uploads/plage.jpg', thumbnailUrl: '/uploads/plage-mini.jpg', duration: null, fileSize: 42, originalName: null,
  origin: { postId: 'p1', type: 'STORY', createdAt: '2026-12-02T10:00:00.000Z', mediaIndex: 0, mediaCount: 1, excerpt: 'À la plage', copiesEphemeralSource: false },
  ...over,
});

const answering = (answer: ApiResult<unknown>) => {
  const sent: HttpRequest[] = [];
  return { sent, transport: { request: async <T>(request: HttpRequest) => (sent.push(request), answer as ApiResult<T>) } };
};

describe('mes Scènes, une à une (#21489)', () => {
  test('la page se demande par genre et par curseur, et chaque média garde la date de sa publication', async () => {
    const { sent, transport } = answering({ ok: true, data: [row()], pagination: { limit: 30, hasMore: true, nextCursor: 'c2' } as never });
    const page = await fetchMediaLibrary({ transport }, { kind: 'story', cursor: 'c1' });
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /api/v1/me/media-library?kind=story&limit=30&cursor=c1']);
    expect(page).toEqual({
      items: [{ id: 'm1', mimeType: 'image/jpeg', fileUrl: '/uploads/plage.jpg', thumbnailUrl: '/uploads/plage-mini.jpg', fileSize: 42, originalName: '', postedAt: Date.parse('2026-12-02T10:00:00.000Z'), postId: 'p1', postType: 'STORY', mediaIndex: 0, mediaCount: 1, excerpt: 'À la plage', isCopy: false }],
      nextCursor: 'c2',
    });
  });

  test('un texte cherché part avec la demande, et la page dit à quelle recherche elle répond (#24418)', async () => {
    const { sent, transport } = answering({ ok: true, data: [row()], pagination: { nextCursor: 'c2' } as never });
    const options = mediaLibraryQueryOptions({ transport }, ['story'], 'été & mer');
    const page = await options.queryFn({ pageParam: options.initialPageParam });
    expect(sent.map(({ path }) => new URL(path, 'https://x.test').searchParams.get('q'))).toEqual(['été & mer']);
    expect([page.term, page.next]).toEqual(['été & mer', { story: 'c2' }]);
  });

  test('sans recherche, la clé et la page restent celles d’avant ; une recherche ne se range pas sur le disque (#24418)', async () => {
    const { transport } = answering({ ok: true, data: [] });
    const plain = mediaLibraryQueryOptions({ transport }, ['story', 'reel']);
    const searched = mediaLibraryQueryOptions({ transport }, ['story', 'reel'], 'mer');
    expect(plain.queryKey).toEqual(['me', 'scenes', 'story,reel']);
    expect(await plain.queryFn({ pageParam: plain.initialPageParam })).toEqual({ items: [], next: {} });
    expect([estClefNonPersistable(plain.queryKey), estClefNonPersistable(searched.queryKey), searched.queryKey.at(-1)]).toEqual([false, true, 'mer']);
  });

  test('une ancienne passerelle ne dit pas la place du média dans sa publication', async () => {
    const { mediaIndex: _index, mediaCount: _count, ...older } = row().origin;
    const { transport } = answering({ ok: true, data: [row({ origin: older })] });
    const { items } = await fetchMediaLibrary({ transport }, { kind: 'story', cursor: null });
    expect(items.map((media) => ['mediaIndex' in media, 'mediaCount' in media])).toEqual([[false, false]]);
  });

  test('la copie de la story d’un autre se reconnaît, une ligne illisible s’écarte', async () => {
    const copied = row({ id: 'm2', origin: { ...row().origin, copiesEphemeralSource: true } });
    const { transport } = answering({ ok: true, data: [copied, { id: 'casse' }, null] });
    const page = await fetchMediaLibrary({ transport }, { kind: 'reel', cursor: null });
    expect(page.items.map(({ id, isCopy }) => [id, isCopy])).toEqual([['m2', true]]);
    expect(page.nextCursor).toBeNull();
  });

  test('une origine qui ne dit pas « pas une copie » n’est pas gardable', async () => {
    const { copiesEphemeralSource: _unsaid, ...silent } = row().origin;
    const { transport } = answering({ ok: true, data: [row({ origin: silent }), row({ id: 'm2', origin: { ...silent, copiesEphemeralSource: null } })] });
    const { items } = await fetchMediaLibrary({ transport }, { kind: 'story', cursor: null });
    expect(items.map((media) => keepableOf(media, items))).toEqual([null, null]);
  });

  test('une passerelle sans la route : les Scènes sont absentes, pas en panne', async () => {
    const { transport } = answering({ ok: false, status: 404, error: 'Not Found' } as never);
    try {
      expect(await fetchMediaLibrary({ transport }, { kind: 'story', cursor: null })).toEqual({ items: [], nextCursor: null });
      expect(mediaLibraryAvailability.isAbsent()).toBe(true);
    } finally {
      mediaLibraryAvailability.learnServed();
    }
  });

  test('un refus est une erreur, et la page suivante suit le curseur', async () => {
    const { transport } = answering({ ok: false, status: 500, error: 'x' } as never);
    expect(await fetchMediaLibrary({ transport }, { kind: 'post', cursor: null }).then(() => 'lue', () => 'refusée')).toBe('refusée');
    const { getNextPageParam } = mediaLibraryQueryOptions({ transport }, ['post']);
    expect([getNextPageParam({ items: [], next: { post: 'c3' } }), getNextPageParam({ items: [], next: {} })]).toEqual([{ post: 'c3' }, undefined]);
  });

  describe('toutes les Scènes ensemble (#23089)', () => {
    const at = (day: string) => ({ origin: { ...row().origin, createdAt: `2026-12-${day}T10:00:00.000Z` } });
    const byKind = (answers: Readonly<Record<string, ApiResult<unknown>>>) => {
      const asked: string[] = [];
      const transport = {
        request: async <T>({ path }: HttpRequest) => {
          const query = new URL(path, 'https://x.test').searchParams;
          asked.push(`${query.get('kind')}@${query.get('cursor') ?? 'début'}`);
          return (answers[query.get('kind') ?? ''] ?? { ok: false, status: 500, error: 'x' }) as ApiResult<T>;
        },
      };
      return { asked, options: mediaLibraryQueryOptions({ transport }, ['story', 'reel', 'post']) };
    };

    test('les trois genres se lisent d’un coup, le plus récent d’abord ; seul un genre qui a une suite se redemande', async () => {
      const { asked, options } = byKind({
        story: { ok: true, data: [row({ id: 's', ...at('02') })], pagination: { nextCursor: 'c2' } as never },
        reel: { ok: true, data: [row({ id: 'r', ...at('09') })] },
        post: { ok: true, data: [row({ id: 'p', ...at('05') })] },
      });
      const page = await options.queryFn({ pageParam: options.initialPageParam });
      expect([asked, page.items.map(({ id }) => id), page.next]).toEqual([['story@début', 'reel@début', 'post@début'], ['r', 'p', 's'], { story: 'c2' }]);
    });

    test('un genre en panne laisse voir les autres et se redemande ; tous en panne, la panne se dit', async () => {
      const { options } = byKind({ story: { ok: true, data: [row()] }, post: { ok: true, data: [] } });
      const page = await options.queryFn({ pageParam: options.initialPageParam });
      expect([page.items.length, page.next]).toEqual([1, { reel: null }]);
      expect(await options.queryFn({ pageParam: page.next }).then(() => 'lue', () => 'refusée')).toBe('refusée');
    });
  });
});

const media = (id: string, over: Partial<SceneMedia> = {}): SceneMedia => ({ id, mimeType: 'image/jpeg', fileUrl: `/${id}`, thumbnailUrl: null, originalName: id, postedAt: 0, postId: 'p1', postType: 'REEL', excerpt: '', isCopy: false, ...over });

describe('l’ordre des Scènes de tous les genres (#23089)', () => {
  const story = (postedAt: number): SceneMedia => media(`s${postedAt}`, { postType: 'STORY', postedAt });
  const post = (postedAt: number): SceneMedia => media(`p${postedAt}`, { postType: 'POST', postedAt });
  const shown = (...pages: readonly ScenesPage[]): readonly string[] => scenesInOrder(pages).map(({ id }) => id);

  test('ce qui est plus vieux qu’un genre à suite attend cette suite : rien ne s’intercale au-dessus de ce qui est déjà montré', () => {
    const first: ScenesPage = { items: [story(9), story(8), post(7), post(2)], next: { story: 'c1' } };
    const second: ScenesPage = { items: [story(6), story(5)], next: { story: 'c2' } };
    const last: ScenesPage = { items: [story(1)], next: {} };
    expect([shown(first), shown(first, second), shown(first, second, last)]).toEqual([['s9', 's8'], ['s9', 's8', 'p7', 's6', 's5'], ['s9', 's8', 'p7', 's6', 's5', 'p2', 's1']]);
  });

  test('deux genres à suite : le moins avancé retient', () => {
    expect(shown({ items: [story(9), story(3), post(8), post(6)], next: { story: 'c1', post: 'c1' } })).toEqual(['s9', 'p8', 'p6']);
  });

  test('un genre en panne ne retient pas les autres, à la première page comme aux suivantes', () => {
    const first: ScenesPage = { items: [post(7), post(2)], next: { story: null } };
    expect(shown(first)).toEqual(['p7', 'p2']);
    const both: ScenesPage = { items: [story(9), post(7), post(2)], next: { story: 'c1', post: 'c1' } };
    expect(shown(both, { items: [post(1)], next: { story: 'c1' } })).toEqual(['s9', 'p7', 'p2', 'p1']);
  });

  test('un genre dont la page n’a aucun média ne retient rien', () => {
    expect(shown({ items: [story(4)], next: { post: 'c1' } })).toEqual(['s4']);
    expect(shown()).toEqual([]);
  });
});

describe('ce qu’un appui long garde dans le Kernel (#26059)', () => {
  test('le lien de la publication, quel que soit le média touché', () => {
    expect([media('a'), media('b')].map((one, _index, all) => keepableOf(one, all))).toEqual([{ kind: 'post', id: 'p1', type: 'REEL' }, { kind: 'post', id: 'p1', type: 'REEL' }]);
  });

  test('sans l’adresse de sa publication : rien', () => {
    expect(keepableOf(media('a', { postId: '' }), [])).toBeNull();
  });

  test('la story d’un autre, même par un seul de ses médias : rien', () => {
    expect(keepableOf(media('c', { isCopy: true }), [])).toBeNull();
    expect(keepableOf(media('b'), [media('b'), media('a', { isCopy: true })])).toBeNull();
  });
});
