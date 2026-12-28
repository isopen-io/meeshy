import { InfiniteQueryObserver, QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { loadPhotoSource } from '@/lib/appearance/photo-source';
import { listPage, row, settle } from '@/test-support/live-relecture';
import { openHeldConnection, type HeldConnection } from '@/test-support/live-connection';
import { watchRecoils } from '@/test-support/recoil-watch';
import { SERVED_COMMENTS_PAGE, SERVED_POST } from '@/test-support/served-comments-page';

import { ApiError, unwrap } from './client';
import { repliesInfiniteOptions } from './comment-replies';
import { bannedMembersQueryOptions } from './conversation-banned-members';
import { conversationMembersQueryOptions } from './conversation-members';
import { conversationsInfiniteOptions, CONVERSATIONS_QUERY_KEY } from './conversations';
import type { ConversationsInfiniteData } from './conversations-pages';
import { createHttpTransport, type HttpTransport } from './http';
import { pollQueryOptions } from './polls';
import { commentsInfiniteOptions, commentsQueryKey } from './publication-comments';
import { anchoredMessagesQueryKey, loadMessagesWindow } from './messages-window';
import { createAppQueryClient } from './query-client';
import { PACK_SUBMISSION_RULES_QUERY_KEY, loadSubmissionRules } from './sticker-packs';

/**
 * **UNE LECTURE REFUSÉE GARDE SON STATUT ET SON DÉLAI** (#26657) — la loi de
 * rejeu (`query-retry.ts`) lit un `ApiError`. Une lecture qui n'en gardait que
 * la phrase passait pour une panne réseau : trois essais en trois secondes dans
 * une passerelle absente trente à cinquante secondes, `Retry-After` ignoré, un
 * refus définitif redemandé deux fois.
 *
 * Tout est réel ici, sauf `fetch` : la requête de l'écran, son transport, le
 * client de requêtes de l'application, et les refus tels que la passerelle les
 * écrit (`utils/shutdown-drain.ts`, `utils/rate-limiter.ts`, `routes/posts/comments.ts`).
 */
const signed = (status: number, body: unknown, headers: Readonly<Record<string, string>> = {}) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const DRAIN = { success: false, error: 'Service momentanément indisponible', code: 'SERVICE_SHUTTING_DOWN' };
const draining = signed(503, DRAIN, { 'Retry-After': '5' });
/** La passerelle en production au 24/12 n'expose pas `Retry-After` : d'une autre origine, le navigateur lit `null`. */
const drainingUnexposed = signed(503, DRAIN);
/** Le proxy, le temps que le nouveau conteneur soit routé : ni JSON, ni signature. */
const proxyAlone = (): Response => new Response('404 page not found', { status: 404, headers: { 'content-type': 'text/plain' } });
const throttled = (seconds: number) =>
  signed(429, { success: false, message: 'Trop de requêtes', error: 'RATE_LIMIT_EXCEEDED', retryAfter: seconds, limit: 300 }, { 'Retry-After': String(seconds) });
const gone = signed(404, { success: false, error: 'Post not found', code: 'POST_NOT_FOUND' });
const servedPage = signed(200, SERVED_COMMENTS_PAGE);

const undo: (() => void)[] = [];
afterEach(() => undo.splice(0).reverse().forEach((run) => run()));

type Deps = { readonly source: 'gateway'; readonly transport: HttpTransport };
type Read = { readonly kind: 'list' | 'single'; readonly options: (deps: Deps) => { readonly queryKey: QueryKey } };

const COMMENTS: Read = { kind: 'list', options: (deps) => commentsInfiniteOptions({ ...deps, postId: SERVED_POST }) };

/** Le temps réel quand la lecture part : tenu, en train de se prouver après un sommeil, coupé, ou jamais encore accepté. Absent : aucune connexion n'existe. */
type Realtime = 'tenu' | 'en preuve' | 'coupé' | 'jamais accepté';

async function reading(read: Read, answers: readonly (() => Response)[], cache: { readonly held?: unknown; readonly heldSince?: number; readonly realtime?: Realtime } = {}) {
  const asked: string[] = [];
  const answerAt = (index: number) => answers[Math.min(index, answers.length - 1)] ?? draining;
  const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => answerAt(asked.push(String(input)) - 1)();
  const transport = createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 });
  const queryClient = createAppQueryClient({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, buster: 'b' });
  const options = read.options({ source: 'gateway', transport });
  if (cache.held !== undefined) queryClient.setQueryData(options.queryKey, cache.held, { updatedAt: cache.heldSince ?? 1 });
  const net = cache.realtime === undefined ? undefined : openHeldConnection(queryClient);
  if (net !== undefined) undo.push(() => net.connection.destroy());
  if (net !== undefined && cache.realtime !== 'jamais accepté') net.authenticate();
  if (net !== undefined && cache.realtime === 'coupé') net.drop();
  if (net !== undefined && cache.realtime === 'en preuve') net.connection.returns.returning();

  const { recoils, restore } = watchRecoils();
  undo.push(restore, () => queryClient.clear());
  const observer = read.kind === 'list' ? new InfiniteQueryObserver(queryClient, options as never) : new QueryObserver(queryClient, options as never);
  await new Promise<void>((resolve) => {
    undo.push(observer.subscribe(({ isFetching }) => (isFetching ? undefined : resolve())));
  });
  const reconnects = async (): Promise<void> => {
    net?.authenticate();
    await settle(queryClient);
  };
  const proves = async (): Promise<void> => {
    net?.connection.returns.proven();
    await settle(queryClient);
  };
  return { asked, recoils: recoils.map((ms) => ms / 1000), result: observer.getCurrentResult(), queryClient, reconnects, proves };
}

const expectRecoils = (recoils: readonly number[], from: readonly number[]): void => {
  expect(recoils).toHaveLength(from.length);
  from.forEach((seconds, index) => {
    expect(recoils[index]).toBeGreaterThanOrEqual(seconds);
    expect(recoils[index]).toBeLessThanOrEqual(seconds * 1.5);
  });
};

describe('les commentaires d’une publication face à un refus (#26657)', () => {
  test('la passerelle se vide : quatre essais, à 5, 10 puis 20 secondes, avant de dire l’erreur', async () => {
    const { asked, recoils, result } = await reading(COMMENTS, [draining]);
    expect(asked).toHaveLength(4);
    expectRecoils(recoils, [5, 10, 20]);
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error).toMatchObject({ status: 503, code: 'SERVICE_SHUTTING_DOWN', retryAfter: 5, message: DRAIN.error });
  });

  test('elle revient au bout de l’attente : les commentaires s’affichent, aucune erreur ne se montre', async () => {
    const { asked, result, queryClient } = await reading(COMMENTS, [draining, draining, draining, servedPage]);
    expect(asked).toHaveLength(4);
    expect(result.isError).toBe(false);
    expect(queryClient.getQueryData<{ readonly pages: readonly { readonly comments: readonly unknown[] }[] }>(commentsQueryKey(SERVED_POST))?.pages[0]?.comments).toHaveLength(SERVED_COMMENTS_PAGE.data.length);
  });

  test('un 429 : l’attente demandée se respecte, jamais raccourcie', async () => {
    expectRecoils((await reading(COMMENTS, [throttled(30)])).recoils, [30, 30, 30]);
  });

  test('un 429 de plus d’une minute se dit tout de suite', async () => {
    expect((await reading(COMMENTS, [throttled(900)])).asked).toHaveLength(1);
  });

  test('une publication retirée se demande une fois : la redemander ne la ferait pas revenir', async () => {
    const { asked, result } = await reading(COMMENTS, [gone]);
    expect(asked).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 404, code: 'POST_NOT_FOUND' });
  });
});

/**
 * **ON NE COUPE LES REJEUX QUE LÀ OÙ LA RECONNEXION RELIT** (#26657) — devant un
 * cache et temps réel coupé, la relecture vient avec la connexion pour la liste,
 * les fils et les familles de `CATCH_UP_FAMILIES`. Pour tout le reste, rien ne
 * viendrait : couper les rejeux laissait l'écran sur son cache.
 */
describe('un écran déjà rempli, passerelle absente (#26657)', () => {
  const heldComments = { pages: [{ comments: [{ id: 'c1' }], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] };
  const heldList = { pages: [listPage([row({ title: 'Avant' })])], pageParams: [undefined] };
  const heldWindow = { pages: [{ messages: [], hasOlder: false, hasNewer: false, nextCursor: null }], pageParams: [{ around: 'm-1' }] };
  const heldPeople = { pages: [{ members: [], nextCursor: null, totalCount: 0 }], pageParams: [null] };

  const LIST: Read = { kind: 'list', options: (deps) => conversationsInfiniteOptions(deps) };
  const PEOPLE: Read = { kind: 'list', options: (deps) => conversationMembersQueryOptions(deps, 'c-a') };
  const WINDOW: Read = {
    kind: 'list',
    options: (deps) => ({
      queryKey: anchoredMessagesQueryKey('c-a', 'm-1'),
      initialPageParam: { around: 'm-1' },
      queryFn: async () => unwrap(await loadMessagesWindow({ ...deps, conversationId: 'c-a', param: { around: 'm-1' } })),
      getNextPageParam: () => undefined,
    }),
  };
  const servedList = signed(200, { success: true, data: [row({ title: 'Après' })], pagination: { limit: 30, offset: 0, total: 1, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } });
  const servedNothing = signed(200, { success: true, data: [], pagination: { limit: 30, offset: 0, total: 0, hasMore: false }, cursorPagination: { limit: 50, hasMore: false, nextCursor: null } });
  const shownTitle = (queryClient: QueryClient) => queryClient.getQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY)?.pages[0]?.conversations[0]?.title;

  test('temps réel coupé, la liste part une fois ; la reconnexion la relit, une fois', async () => {
    const { asked, result, queryClient, reconnects } = await reading(LIST, [draining, servedList], { held: heldList, realtime: 'coupé' });
    expect(asked).toHaveLength(1);
    expect(result.data).toEqual(heldList as never);
    await reconnects();
    expect(asked).toHaveLength(2);
    expect(shownTitle(queryClient)).toBe('Après');
  });

  test('temps réel coupé, une famille rattrapée part une fois elle aussi', async () => {
    const { asked, reconnects } = await reading(PEOPLE, [draining, servedNothing], { held: heldPeople, realtime: 'coupé' });
    expect(asked).toHaveLength(1);
    await reconnects();
    expect(asked).toHaveLength(2);
  });

  test('temps réel coupé, les commentaires gardent leurs rejeux : la reconnexion ne les relit pas', async () => {
    const { asked, recoils, result, reconnects } = await reading(COMMENTS, [draining], { held: heldComments, realtime: 'coupé' });
    expect(asked).toHaveLength(4);
    expectRecoils(recoils, [5, 10, 20]);
    expect(result.data).toEqual(heldComments as never);
    await reconnects();
    expect(asked).toHaveLength(4);
  });

  test('la passerelle revient avant la connexion : les nouveaux commentaires s’affichent sans geste', async () => {
    const { asked, result } = await reading(COMMENTS, [draining, draining, servedPage], { held: heldComments, realtime: 'coupé' });
    expect(asked).toHaveLength(3);
    expect(result.isError).toBe(false);
    expect((result.data as unknown as typeof heldComments).pages[0]?.comments).toHaveLength(SERVED_COMMENTS_PAGE.data.length);
  });

  test('temps réel tenu : rien ne relirait, les quatre essais restent partout', async () => {
    expect((await reading(COMMENTS, [draining], { held: heldComments, realtime: 'tenu' })).asked).toHaveLength(4);
    expect((await reading(LIST, [draining], { held: heldList, realtime: 'tenu' })).asked).toHaveLength(4);
  });

  test('au réveil, une connexion qui prouve qu’elle vit relit ce qui n’a pas été rejoué, même gardé depuis une minute', async () => {
    for (const heldSince of [1, Date.now() - 60_000]) {
      const { asked, proves } = await reading(LIST, [draining, servedList], { held: heldList, heldSince, realtime: 'en preuve' });
      expect(asked).toHaveLength(1);
      await proves();
      expect(asked).toHaveLength(2);
    }
  });

  test('connexion jamais encore acceptée : la liste attend la première, qui la relit', async () => {
    const { asked, reconnects } = await reading(LIST, [draining, servedList], { held: heldList, realtime: 'jamais accepté' });
    expect(asked).toHaveLength(1);
    await reconnects();
    expect(asked).toHaveLength(2);
  });

  test('un passé ouvert autour d’un message : la première connexion ne le relit pas, il garde ses rejeux ; une reconnexion le relit', async () => {
    const first = await reading(WINDOW, [draining], { held: heldWindow, realtime: 'jamais accepté' });
    expect(first.asked).toHaveLength(4);
    await first.reconnects();
    expect(first.asked).toHaveLength(4);

    const cut = await reading(WINDOW, [draining, servedNothing], { held: heldWindow, realtime: 'coupé' });
    expect(cut.asked).toHaveLength(1);
    await cut.reconnects();
    expect(cut.asked).toHaveLength(2);
  });

  test('sans aucune connexion, personne ne relira : la liste garde ses rejeux', async () => {
    expect((await reading(LIST, [draining], { held: heldList })).asked).toHaveLength(4);
  });
});

/**
 * **UNE PAGE DEMANDÉE AU DÉFILEMENT GARDE SES REJEUX** (#26657) — la reconnexion
 * relit les pages déjà là, jamais celle qu'on n'a pas encore : ne pas la rejouer
 * montrait « Réessayer » au premier refus, devant quelqu'un qui attend.
 */
describe('la page suivante, demandée passerelle absente (#26657)', () => {
  const held = { pages: [{ ...listPage([row({ id: 'c-a', title: 'Avant' })]), cursorPagination: { limit: 30, hasMore: true, nextCursor: 'c-a' } }], pageParams: [undefined] };
  const served = (id: string, title: string, nextCursor: string | null) =>
    signed(200, { success: true, data: [row({ id, title })], pagination: { limit: 30, offset: 0, total: 2, hasMore: false }, cursorPagination: { limit: 30, hasMore: nextCursor !== null, nextCursor } });
  const olderPage = served('c-b', 'Plus ancienne', null);

  async function scrolling(answer: (path: string, index: number, net: HeldConnection) => Response, realtime: 'coupé' | 'jamais accepté') {
    const asked: string[] = [];
    const queryClient = createAppQueryClient({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, buster: 'b' });
    const net = openHeldConnection(queryClient);
    if (realtime === 'coupé') {
      net.authenticate();
      net.drop();
    }
    const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => answer(String(input), asked.push(String(input)) - 1, net);
    const transport = createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 });
    queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, held);
    const observer = new InfiniteQueryObserver(queryClient, conversationsInfiniteOptions({ source: 'gateway', transport }));
    const { recoils, restore } = watchRecoils();
    undo.push(() => net.connection.destroy(), restore, () => queryClient.clear(), observer.subscribe(() => undefined));
    await observer.fetchNextPage();
    await settle(queryClient);
    const titles = queryClient.getQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY)?.pages.map((page) => page.conversations[0]?.title);
    return { asked, recoils: recoils.map((ms) => ms / 1000), titles, result: observer.getCurrentResult() };
  }

  test('temps réel coupé : elle se rejoue à 5 puis 10 secondes, et s’affiche au retour', async () => {
    for (const realtime of ['coupé', 'jamais accepté'] as const) {
      const { asked, recoils, titles, result } = await scrolling((_path, index) => (index < 2 ? draining() : olderPage()), realtime);
      expect(asked).toHaveLength(3);
      expectRecoils(recoils, [5, 10]);
      expect(titles).toEqual(['Avant', 'Plus ancienne']);
      expect(result.isFetchNextPageError).toBe(false);
    }
  });

  test('la connexion s’ouvre pendant l’attente : ce qui est déjà à l’écran se relit quand même', async () => {
    for (const realtime of ['coupé', 'jamais accepté'] as const) {
      const { titles } = await scrolling((path, index, net) => {
        if (index === 0) return draining();
        if (index === 1) net.authenticate();
        return path.includes('before=') ? olderPage() : served('c-a', 'Après', 'c-a')();
      }, realtime);
      expect(titles?.[0]).toBe('Après');
    }
  });
});

/**
 * **UN `503` SIGNÉ SANS DÉLAI VIENT D'UNE PASSERELLE DEBOUT** (#26657) — un verrou
 * se libère en un instant, une fonction absente se dit vite. Refus tels que
 * `routes/me/sos.ts`, `routes/me/kernel-http.ts` et `middleware/auth.ts` les écrivent.
 */
describe('une passerelle debout qui refuse un instant', () => {
  const refusal = (error: string, code: string) => ({ success: false, error, message: error, code });
  const busy = signed(503, refusal('Réessayez dans un instant', 'SOS_BUSY'));
  const absent = signed(503, refusal('My Kernel is not available', 'KERNEL_UNAVAILABLE'));
  const unsettled = signed(503, refusal('Authentification momentanément indisponible', 'AUTH_UNAVAILABLE'));

  for (const [name, answer] of Object.entries({ 'un verrou pris': busy, 'une fonction absente': absent, 'une session illisible': unsettled })) {
    test(`${name} : deux rejeux, à 2 puis 4 secondes, puis l’erreur se dit`, async () => {
      const { asked, recoils, result } = await reading(COMMENTS, [answer]);
      expect(asked).toHaveLength(3);
      expectRecoils(recoils, [2, 4]);
      expect(result.isError).toBe(true);
    });
  }

  test('le verrou se libère : l’écran se remplit au premier rejeu', async () => {
    const { asked, recoils, result } = await reading(COMMENTS, [busy, servedPage]);
    expect(asked).toHaveLength(2);
    expectRecoils(recoils, [2]);
    expect(result.isError).toBe(false);
  });

  test('un refus signé qui demande un délai garde la longue attente, jamais raccourcie', async () => {
    const { asked, recoils } = await reading(COMMENTS, [signed(503, refusal('Réessayez dans un instant', 'SOS_BUSY'), { 'Retry-After': '12' })]);
    expect(asked).toHaveLength(4);
    expectRecoils(recoils, [12, 12, 20]);
  });
});

describe('la passerelle en production, qui n’expose pas `Retry-After`', () => {
  test('sans délai lisible, les reculs de 5, 10 et 20 secondes suffisent', async () => {
    const { asked, recoils, result } = await reading(COMMENTS, [drainingUnexposed]);
    expect(asked).toHaveLength(4);
    expectRecoils(recoils, [5, 10, 20]);
    expect((result.error as ApiError).retryAfter).toBeUndefined();
  });

  test('le 404 du proxy pendant le redémarrage est une absence, pas une publication retirée', async () => {
    const { asked, recoils } = await reading(COMMENTS, [proxyAlone]);
    expect(asked).toHaveLength(4);
    expectRecoils(recoils, [5, 10, 20]);
  });
});

describe('les autres lectures d’un écran suivent la même loi', () => {
  const READS: Readonly<Record<string, Read>> = {
    'les réponses d’un commentaire': { kind: 'list', options: (deps) => repliesInfiniteOptions({ ...deps, postId: SERVED_POST, parentId: 'c1' }) },
    'un sondage': { kind: 'single', options: ({ transport }) => pollQueryOptions({ transport, conversationId: 'c-a', messageId: 'm-1' }) },
    'les personnes bannies': { kind: 'single', options: (deps) => bannedMembersQueryOptions(deps, 'c-a') },
    'la photo d’un fond': {
      kind: 'single',
      options: (deps) => ({
        queryKey: ['appearance', 'photo', 'c-a', 'a-1'],
        queryFn: () => loadPhotoSource({ queryClient: new QueryClient(), deps, conversationId: 'c-a', attachmentId: 'a-1' }),
      }),
    },
    'ce que le dépôt de stickers admet': { kind: 'single', options: (deps) => ({ queryKey: PACK_SUBMISSION_RULES_QUERY_KEY, queryFn: () => loadSubmissionRules(deps) }) },
  };

  for (const [name, read] of Object.entries(READS)) {
    test(`${name} : quatre essais étalés, puis un refus qui garde son statut`, async () => {
      const { asked, recoils, result } = await reading(read, [draining]);
      expect(asked).toHaveLength(4);
      expectRecoils(recoils, [5, 10, 20]);
      expect(result.error).toMatchObject({ status: 503, retryAfter: 5 });
    });
  }
});
