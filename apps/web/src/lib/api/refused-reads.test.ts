import { InfiniteQueryObserver, QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { loadPhotoSource } from '@/lib/appearance/photo-source';
import { watchRecoils } from '@/test-support/recoil-watch';
import { SERVED_COMMENTS_PAGE, SERVED_POST } from '@/test-support/served-comments-page';

import { ApiError } from './client';
import { repliesInfiniteOptions } from './comment-replies';
import { bannedMembersQueryOptions } from './conversation-banned-members';
import { createHttpTransport, type HttpTransport } from './http';
import { pollQueryOptions } from './polls';
import { commentsInfiniteOptions, commentsQueryKey } from './publication-comments';
import { createAppQueryClient } from './query-client';
import { installReturnAuthority } from './return-rereads';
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

async function reading(read: Read, answers: readonly (() => Response)[], cache: { readonly held?: unknown; readonly live?: boolean } = {}) {
  const asked: string[] = [];
  const answerAt = (index: number) => answers[Math.min(index, answers.length - 1)] ?? draining;
  const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => answerAt(asked.push(String(input)) - 1)();
  const transport = createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 });
  const queryClient = createAppQueryClient({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, buster: 'b' });
  const options = read.options({ source: 'gateway', transport });
  if (cache.held !== undefined) queryClient.setQueryData(options.queryKey, cache.held, { updatedAt: 1 });
  if (cache.live === true) undo.push(installReturnAuthority({ queryClient, holds: () => true, rereads: () => undefined }));

  const { recoils, restore } = watchRecoils();
  undo.push(restore, () => queryClient.clear());
  const observer = read.kind === 'list' ? new InfiniteQueryObserver(queryClient, options as never) : new QueryObserver(queryClient, options as never);
  await new Promise<void>((resolve) => {
    undo.push(observer.subscribe(({ isFetching }) => (isFetching ? undefined : resolve())));
  });
  return { asked, recoils: recoils.map((ms) => ms / 1000), result: observer.getCurrentResult(), queryClient };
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

  const held = { pages: [{ comments: [{ id: 'c1' }], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] };

  test('des commentaires déjà là et le temps réel coupé : un seul essai, la reconnexion relira', async () => {
    const { asked, result } = await reading(COMMENTS, [draining], { held });
    expect(asked).toHaveLength(1);
    expect(result.data).toEqual(held as never);
  });

  test('des commentaires déjà là et le temps réel tenu : rien ne relirait, les quatre essais restent', async () => {
    const { asked, result } = await reading(COMMENTS, [draining], { held, live: true });
    expect(asked).toHaveLength(4);
    expect(result.data).toEqual(held as never);
  });

  test('une publication retirée se demande une fois : la redemander ne la ferait pas revenir', async () => {
    const { asked, result } = await reading(COMMENTS, [gone]);
    expect(asked).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 404, code: 'POST_NOT_FOUND' });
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
