import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from './http';
import { mediaLibraryAvailability } from './media-library-availability';
import { fetchMediaLibrary, keepableOf, mediaLibraryQueryOptions, type SceneMedia } from './media-library';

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
      items: [{ id: 'm1', mimeType: 'image/jpeg', fileUrl: '/uploads/plage.jpg', thumbnailUrl: '/uploads/plage-mini.jpg', fileSize: 42, originalName: '', postedAt: Date.parse('2026-12-02T10:00:00.000Z'), postId: 'p1', mediaIndex: 0, mediaCount: 1, isCopy: false }],
      nextCursor: 'c2',
    });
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

describe('ce qu’un appui long garde dans le Kernel (#24422)', () => {
  const media = (id: string, over: Partial<SceneMedia> = {}): SceneMedia => ({ id, mimeType: 'image/jpeg', fileUrl: `/${id}`, thumbnailUrl: null, originalName: id, postedAt: 0, postId: 'p1', mediaIndex: 0, mediaCount: 1, isCopy: false, ...over });
  const pair = [media('b', { mediaIndex: 1, mediaCount: 2 }), media('a', { mediaCount: 2 })] as const;

  test('la publication entière, dans son ordre, et la place du média touché', () => {
    const keep = keepableOf(pair[0], [...pair, media('z', { postId: 'p2' })]);
    expect([keep?.medias.map(({ id }) => id), keep?.shown]).toEqual([['a', 'b'], 1]);
  });

  test('une publication lue à moitié : le seul média touché, jamais « toute la publication »', () => {
    expect(keepableOf(pair[0], [pair[0]])?.medias.map(({ id }) => id)).toEqual(['b']);
  });

  test('la story d’un autre, même par un seul de ses médias : rien', () => {
    expect(keepableOf(media('c', { isCopy: true }), [])).toBeNull();
    expect(keepableOf(pair[0], [pair[0], { ...pair[1], isCopy: true }])).toBeNull();
  });
});
