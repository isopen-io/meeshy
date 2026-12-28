import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { unsentComments } from '@/lib/comments/unsent-comments';
import { ownerPresent } from '@/test-support/comment-owner';
import {
  BARE_ROOT,
  LONG_ROOT,
  SERVED_COMMENTS_PAGE,
  SERVED_POST,
  SERVED_REPLIES_PAGE,
  SHORT_ROOT,
  withoutReplyPreviews,
} from '@/test-support/served-comments-page';

import { performCommentLike } from './comment-gestures';
import { appendReply, commentRepliesQueryKey, repliesInfiniteOptions } from './comment-replies';
import { replayUnsentComment } from './comment-replay';
import { createHttpTransport } from './http';
import {
  applyCommentAdded,
  applyCommentDeleted,
  commentsInfiniteOptions,
  commentsQueryKey,
  flattenCommentPages,
  performComment,
  type CommentInfiniteData,
  type PostComment,
} from './publication-comments';

/**
 * **LES PREMIÈRES RÉPONSES ARRIVENT AVEC LA PAGE** (#26655) — la charge relevée sur la passerelle passe par le vrai
 * transport, le vrai décodeur et de vrais observateurs TanStack ; seul `fetch` est simulé, et il compte. Une passerelle
 * d'avant ignore `replies=2` et sert la même page sans `repliesPreview` : le fil se lit alors au dépliage, comme avant.
 */
const THREAD = SERVED_REPLIES_PAGE.data.map(({ id }) => id);

type Gateway = { page: unknown; slowness: number; readonly asked: string[]; readonly refuse: Set<string>; replies: (cursor: string | null) => unknown; writeRefused: number | null };

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const world = (page: unknown = SERVED_COMMENTS_PAGE) => {
  const gateway: Gateway = { page, slowness: 0, asked: [], refuse: new Set(), replies: () => SERVED_REPLIES_PAGE, writeRefused: null };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    gateway.asked.push(`${method} ${url.pathname.replace(/^.*\/posts\//, '')}${url.search}`);
    if (method === 'POST') {
      if (gateway.writeRefused !== null) return reply(gateway.writeRefused, { success: false, error: 'refus' });
      const { content, parentId } = JSON.parse(String(init?.body)) as { readonly content: string; readonly parentId: string };
      return reply(201, { success: true, data: { ...SERVED_REPLIES_PAGE.data[0], id: 'reponse-envoyee', content, parentId, createdAt: '2026-12-28T08:00:00.000Z' } });
    }
    if (!url.pathname.endsWith('/replies')) {
      const { page: served } = gateway;
      await new Promise((resolve) => setTimeout(resolve, gateway.slowness));
      return reply(200, served);
    }
    return gateway.refuse.has('replies') ? reply(400, { success: false, error: 'refus' }) : reply(200, gateway.replies(url.searchParams.get('cursor')));
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  const deps = {
    source: 'gateway' as const,
    transport: createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 }),
  };
  const page$ = () => queryClient.fetchInfiniteQuery({ ...commentsInfiniteOptions({ ...deps, postId: SERVED_POST }), staleTime: 0 });
  /** Le fil d'une racine tel que l'écran le tient : monté replié, il ne lit que déplié. */
  const thread = (parentId: string) => {
    const options = repliesInfiniteOptions({ ...deps, postId: SERVED_POST, parentId });
    const observer = new InfiniteQueryObserver(queryClient, { ...options, enabled: false });
    const leave = observer.subscribe(() => undefined);
    return {
      observer,
      leave,
      expand: () => observer.setOptions({ ...options, enabled: true }),
      fold: () => observer.setOptions({ ...options, enabled: false }),
    };
  };
  const held = (parentId: string) => queryClient.getQueryData<CommentInfiniteData>(commentRepliesQueryKey(SERVED_POST, parentId));
  const idsOf = (parentId: string) => flattenCommentPages(held(parentId)).map(({ id }) => id);
  const repliesAsked = () => gateway.asked.filter((asked) => asked.includes('/replies'));
  return { gateway, queryClient, deps, readPage: page$, thread, held, idsOf, repliesAsked };
};

const quiet = () => new Promise((resolve) => setTimeout(resolve, 20));

const settled = async (done: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  /* Un tour de plus : une requête de trop partirait ici. */
  await new Promise((resolve) => setTimeout(resolve, 5));
};

/** La même page, l'aperçu d'une racine remplacé. */
const pageWith = (rootId: string, patch: Readonly<Record<string, unknown>>) => ({
  ...SERVED_COMMENTS_PAGE,
  data: SERVED_COMMENTS_PAGE.data.map((root) => (root.id === rootId ? { ...root, ...patch } : root)),
});

afterEach(() => unsentComments.getState().forgetScope('u_me'));

describe('la page de commentaires apporte les premières réponses', () => {
  test('elle les demande, et afficher les fils ne lit aucune réponse', async () => {
    const { gateway, readPage, thread, idsOf, repliesAsked } = world();
    await readPage();
    const threads = SERVED_COMMENTS_PAGE.data.map(({ id }) => thread(id));
    await quiet();

    expect(gateway.asked).toEqual([`GET ${SERVED_POST}/comments?limit=20&replies=2`]);
    expect(repliesAsked()).toEqual([]);
    expect(idsOf(LONG_ROOT)).toEqual(THREAD.slice(0, 2));
    expect(idsOf(SHORT_ROOT)).toEqual(['0000000000000000000000dd']);
    threads.forEach(({ leave }) => leave());
  });

  test('les racines gardées ne portent pas une seconde copie des réponses', async () => {
    const { queryClient, readPage } = world();
    await readPage();
    const roots = flattenCommentPages(queryClient.getQueryData<CommentInfiniteData>(commentsQueryKey(SERVED_POST)));
    expect(roots.map(({ id }) => id)).toEqual(SERVED_COMMENTS_PAGE.data.map(({ id }) => id));
    expect(roots.some((root) => 'repliesPreview' in root)).toBe(false);
  });

  test('« voir plus » lit le fil en une requête, et ne montre jamais moins qu’avant', async () => {
    const { readPage, thread, idsOf, repliesAsked } = world();
    await readPage();
    const { observer, expand, leave } = thread(LONG_ROOT);
    expand();
    expect(flattenCommentPages(observer.getCurrentResult().data as CommentInfiniteData | undefined)).toHaveLength(2);
    await settled(() => idsOf(LONG_ROOT).length > 2);

    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    expect(repliesAsked()).toEqual([`GET ${SERVED_POST}/comments/${LONG_ROOT}/replies?limit=20`]);
    leave();
  });

  test('un aperçu qui porte tout le fil suffit : le déplier ne lit rien', async () => {
    const { readPage, thread, repliesAsked } = world();
    await readPage();
    const { expand, leave } = thread(SHORT_ROOT);
    expand();
    await quiet();
    expect(repliesAsked()).toEqual([]);
    leave();
  });

  test('un aperçu vide est une réponse : aucune réponse lisible, rien à redemander', async () => {
    const { readPage, thread, held, idsOf, repliesAsked } = world(
      pageWith(SHORT_ROOT, { repliesPreview: { items: [], hasMore: false, nextCursor: null } }),
    );
    await readPage();
    const { expand, leave } = thread(SHORT_ROOT);
    expand();
    await quiet();
    expect(held(SHORT_ROOT)?.pages[0]?.pagination.hasMore).toBe(false);
    expect(idsOf(SHORT_ROOT)).toEqual([]);
    expect(repliesAsked()).toEqual([]);
    leave();
  });

  test('une page suivante demande ses réponses aussi', async () => {
    const { gateway, queryClient, deps } = world({ ...SERVED_COMMENTS_PAGE, pagination: { limit: 20, hasMore: true, nextCursor: 'suite' } });
    const observer = new InfiniteQueryObserver(queryClient, commentsInfiniteOptions({ ...deps, postId: SERVED_POST }));
    const leave = observer.subscribe(() => undefined);
    await settled(() => observer.getCurrentResult().hasNextPage);
    await observer.fetchNextPage();
    expect(gateway.asked.map((asked) => asked.split('?')[1])).toEqual(['limit=20&replies=2', 'limit=20&replies=2&cursor=suite']);
    leave();
  });
});

describe('une page relue rafraîchit les fils repliés, jamais le fil ouvert', () => {
  const FRESH = { ...SERVED_REPLIES_PAGE.data[0], id: 'reponse-neuve', createdAt: '2026-12-27T09:20:00.000Z' };
  const refreshed = pageWith(LONG_ROOT, {
    repliesPreview: { items: [FRESH, SERVED_REPLIES_PAGE.data[0]], hasMore: true, nextCursor: 'curseur-neuf' },
  });

  test('replié : le nouvel aperçu prend la place, les réponses déjà lues plus loin restent', async () => {
    const { gateway, readPage, thread, idsOf } = world();
    await readPage();
    const { expand, fold, leave } = thread(LONG_ROOT);
    expand();
    await settled(() => idsOf(LONG_ROOT).length > 2);
    fold();
    gateway.page = refreshed;
    await readPage();
    expect(idsOf(LONG_ROOT)).toEqual(['reponse-neuve', ...THREAD]);
    leave();
  });

  test('un fil lu sur deux pages, replié puis rouvert après une relecture, se relit sans rien perdre à l’écran', async () => {
    const { gateway, readPage, thread, idsOf, repliesAsked } = world();
    const { data, ...envelope } = SERVED_REPLIES_PAGE;
    gateway.replies = (cursor) =>
      cursor === null
        ? { ...envelope, data: data.slice(0, 3), pagination: { limit: 20, hasMore: true, nextCursor: 'suite-du-fil' } }
        : { ...envelope, data: data.slice(3) };
    await readPage();
    const { observer, expand, fold, leave } = thread(LONG_ROOT);
    expand();
    await settled(() => idsOf(LONG_ROOT).length > 2);
    await observer.fetchNextPage();
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);

    fold();
    await readPage();
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    gateway.asked.splice(0);
    expand();
    await settled(() => repliesAsked().length > 1);
    expect(repliesAsked().map((asked) => asked.split('?')[1])).toEqual(['limit=20', 'limit=20&cursor=suite-du-fil']);
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });

  test('une réponse supprimée pendant la lecture de la page ne revient pas avec elle', async () => {
    const { gateway, queryClient, readPage, idsOf } = world();
    await readPage();
    await new Promise((resolve) => setTimeout(resolve, 5));
    gateway.slowness = 40;
    const reading = readPage();
    await new Promise((resolve) => setTimeout(resolve, 5));
    applyCommentDeleted(queryClient, { postId: SERVED_POST, commentId: THREAD[0], commentCount: 5 });
    await reading;
    expect(idsOf(LONG_ROOT)).toEqual([THREAD[1] ?? '']);
  });

  test('déplié : le fil lu garde ses lignes', async () => {
    const { gateway, readPage, thread, idsOf } = world();
    await readPage();
    const { expand, leave } = thread(LONG_ROOT);
    expand();
    await settled(() => idsOf(LONG_ROOT).length > 2);
    gateway.page = refreshed;
    await readPage();
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });

  test('une liste de deux pages ne relit que sa tête, et son aperçu arrive aussi', async () => {
    const { gateway, queryClient, deps, idsOf } = world({ ...SERVED_COMMENTS_PAGE, pagination: { limit: 20, hasMore: true, nextCursor: 'suite' } });
    const observer = new InfiniteQueryObserver(queryClient, commentsInfiniteOptions({ ...deps, postId: SERVED_POST }));
    const leave = observer.subscribe(() => undefined);
    await settled(() => observer.getCurrentResult().hasNextPage);
    await observer.fetchNextPage();
    gateway.asked.splice(0);
    gateway.page = { ...refreshed, pagination: { limit: 20, hasMore: true, nextCursor: 'suite' } };
    await observer.refetch();
    expect(gateway.asked).toEqual([`GET ${SERVED_POST}/comments?limit=20&replies=2`]);
    expect(idsOf(LONG_ROOT)[0]).toBe('reponse-neuve');
    leave();
  });

  test('une réponse en attente d’envoi survit au nouvel aperçu', async () => {
    const { queryClient, readPage, idsOf } = world();
    await readPage();
    const waiting: PostComment = { id: 'cid_attente', content: 'en route', createdAt: '2026-12-28T08:00:00.000Z', author: { id: 'u-me' }, parentId: SHORT_ROOT, pending: true };
    queryClient.setQueryData<CommentInfiniteData>(commentRepliesQueryKey(SERVED_POST, SHORT_ROOT), (data) =>
      data === undefined ? data : { ...data, pages: data.pages.map((page) => ({ ...page, comments: [...page.comments, waiting] })) },
    );
    await readPage();
    expect(idsOf(SHORT_ROOT)).toEqual(['0000000000000000000000dd', 'cid_attente']);
  });
});

describe('l’aperçu suit le temps réel et l’envoi', () => {
  test('une réponse supprimée ailleurs quitte l’aperçu, une réponse reçue le rejoint', async () => {
    const { queryClient, readPage, idsOf } = world();
    await readPage();
    applyCommentDeleted(queryClient, { postId: SERVED_POST, commentId: THREAD[0], commentCount: 5 });
    expect(idsOf(LONG_ROOT)).toEqual([THREAD[1] ?? '']);
    applyCommentAdded(queryClient, {
      postId: SERVED_POST,
      comment: { ...SERVED_REPLIES_PAGE.data[0], id: 'recue', parentId: SHORT_ROOT, createdAt: '2026-12-28T08:00:00.000Z' },
      commentCount: 6,
    });
    expect(idsOf(SHORT_ROOT)).toEqual(['0000000000000000000000dd', 'recue']);
  });

  test('répondre sous un fil non lu en montre la suite une fois l’envoi confirmé', async () => {
    const { queryClient, deps, gateway, readPage, thread, idsOf, repliesAsked } = world();
    await readPage();
    const { expand, leave } = thread(LONG_ROOT);
    const sending = performComment({
      postId: SERVED_POST,
      content: 'je réponds',
      author: { id: 'u-me', username: 'moi' },
      parentId: LONG_ROOT,
      deps: { ...deps, queryClient, owner: ownerPresent },
    });
    expand();
    expect(idsOf(LONG_ROOT).slice(0, 2)).toEqual(THREAD.slice(0, 2));
    expect(idsOf(LONG_ROOT)).toHaveLength(3);
    expect(repliesAsked()).toEqual([]);
    await sending;
    await settled(() => repliesAsked().length > 0);
    expect(gateway.asked.slice(1).map((asked) => asked.split('?')[0])).toEqual([
      `POST ${SERVED_POST}/comments`,
      `GET ${SERVED_POST}/comments/${LONG_ROOT}/replies`,
    ]);
    leave();
  });
});

describe('une réponse partie au rejeu', () => {
  test('posée sous un aperçu déplié, elle libère la lecture du fil', async () => {
    const { queryClient, deps, readPage, thread, idsOf, repliesAsked } = world();
    await readPage();
    const row: PostComment = { id: 'cid_rejeu', content: 'enfin', createdAt: '2026-12-28T08:00:00.000Z', author: { id: 'u-me' }, parentId: LONG_ROOT, pending: true };
    queryClient.setQueryData<CommentInfiniteData>(commentRepliesQueryKey(SERVED_POST, LONG_ROOT), (data) => appendReply(data, row));
    unsentComments.getState().park({ tempId: row.id, scope: 'u_me', postId: SERVED_POST, parentId: LONG_ROOT, clientMutationId: 'cmid_rejeu', body: { content: row.content, parentId: LONG_ROOT }, row, pieces: [], state: 'unsent' });
    const { expand, leave } = thread(LONG_ROOT);
    expand();
    await quiet();
    expect(repliesAsked()).toEqual([]);

    expect(await replayUnsentComment({ ...deps, queryClient, owner: ownerPresent }, row.id)).toBe('sent');
    await settled(() => repliesAsked().length > 0);
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });
});

describe('un fil replié se relit par la page qui porte ses premières réponses', () => {
  const opened = async () => {
    const seen = world();
    const page = new InfiniteQueryObserver(seen.queryClient, commentsInfiniteOptions({ ...seen.deps, postId: SERVED_POST }));
    const leavePage = page.subscribe(() => undefined);
    await settled(() => seen.idsOf(LONG_ROOT).length > 0);
    const threads = [seen.thread(LONG_ROOT), seen.thread(SHORT_ROOT)];
    seen.gateway.asked.splice(0);
    return { ...seen, leave: () => [leavePage, ...threads.map(({ leave }) => leave)].forEach((close) => close()) };
  };

  test('réaction refusée pour plafond atteint : la réponse visible reprend ses réactions servies', async () => {
    const { gateway, queryClient, deps, held, leave } = await opened();
    const [first, second] = SERVED_REPLIES_PAGE.data;
    gateway.writeRefused = 409;
    gateway.page = pageWith(LONG_ROOT, {
      repliesPreview: { items: [first, { ...second, reactionSummary: { '🔥': 5 } }], hasMore: true, nextCursor: 'curseur' },
    });
    const result = await performCommentLike({ postId: SERVED_POST, commentId: THREAD[1] ?? '', parentId: LONG_ROOT, on: true, emoji: '🎉', deps: { ...deps, queryClient } });
    expect(result.ok).toBe(false);
    await settled(() => gateway.asked.length > 1);
    expect(gateway.asked).toEqual([`POST ${SERVED_POST}/comments/${THREAD[1]}/like`, `GET ${SERVED_POST}/comments?limit=20&replies=2`]);
    expect(flattenCommentPages(held(LONG_ROOT)).at(1)?.reactionSummary).toEqual({ '🔥': 5 });
    leave();
  });

  test('réponse déjà créée au rejeu (410) : elle revient avec la page, elle ne disparaît pas', async () => {
    const { gateway, queryClient, deps, idsOf, leave } = await opened();
    const row: PostComment = { id: 'cid_deja', content: 'déjà partie', createdAt: '2026-12-28T08:00:00.000Z', author: { id: 'u-me' }, parentId: SHORT_ROOT, pending: true };
    queryClient.setQueryData<CommentInfiniteData>(commentRepliesQueryKey(SERVED_POST, SHORT_ROOT), (data) => appendReply(data, row));
    unsentComments.getState().park({ tempId: row.id, scope: 'u_me', postId: SERVED_POST, parentId: SHORT_ROOT, clientMutationId: 'cmid_deja', body: { content: row.content, parentId: SHORT_ROOT }, row, pieces: [], state: 'unsent' });
    const [only] = SERVED_COMMENTS_PAGE.data[0]?.repliesPreview?.items ?? [];
    gateway.writeRefused = 410;
    gateway.page = pageWith(SHORT_ROOT, {
      replyCount: 2,
      repliesPreview: { items: [only, { ...SERVED_REPLIES_PAGE.data[0], id: 'servie', parentId: SHORT_ROOT, createdAt: '2026-12-28T08:00:00.000Z' }], hasMore: false, nextCursor: null },
    });
    expect(await replayUnsentComment({ ...deps, queryClient, owner: ownerPresent }, row.id)).toBe('sent');
    await settled(() => gateway.asked.length > 1);
    expect(idsOf(SHORT_ROOT)).toEqual(['0000000000000000000000dd', 'servie']);
    leave();
  });
});

describe('une passerelle d’avant sert la page sans aperçu', () => {
  const FORMER = withoutReplyPreviews<object>(SERVED_COMMENTS_PAGE);

  test('aucune réponse n’est inventée, et le fil se lit au dépliage comme avant', async () => {
    const { readPage, thread, held, idsOf, repliesAsked } = world(FORMER);
    await readPage();
    const { expand, leave } = thread(LONG_ROOT);
    await quiet();
    expect(repliesAsked()).toEqual([]);
    expect(held(LONG_ROOT)).toBeUndefined();

    expand();
    await settled(() => idsOf(LONG_ROOT).length > 0);
    expect(repliesAsked()).toEqual([`GET ${SERVED_POST}/comments/${LONG_ROOT}/replies?limit=20`]);
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });

  test('un fil lu chez elle n’est pas effacé par la relecture de la page', async () => {
    const { readPage, thread, idsOf } = world(FORMER);
    await readPage();
    const { expand, fold, leave } = thread(LONG_ROOT);
    expand();
    await settled(() => idsOf(LONG_ROOT).length > 0);
    fold();
    await readPage();
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });

  test('une page sans aperçu après une page qui en portait : le fil replié revient à sa lecture au geste', async () => {
    const { gateway, readPage, thread, held, idsOf, repliesAsked } = world();
    await readPage();
    const { expand, leave } = thread(LONG_ROOT);
    gateway.page = FORMER;
    await readPage();
    expect(held(LONG_ROOT)).toBeUndefined();
    expand();
    await settled(() => idsOf(LONG_ROOT).length > 0);
    expect(repliesAsked()).toHaveLength(1);
    expect(idsOf(LONG_ROOT)).toEqual(THREAD);
    leave();
  });

  test('un aperçu illisible vaut un aperçu absent', async () => {
    const { readPage, held } = world(pageWith(LONG_ROOT, { repliesPreview: { items: 'illisible' } }));
    await readPage();
    expect(held(LONG_ROOT)).toBeUndefined();
    expect(held(BARE_ROOT)).toBeUndefined();
  });
});
