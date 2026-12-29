/**
 * `GET /posts/:postId/comments?replies=N` — les premières réponses arrivent avec leurs racines (#26655).
 *
 * Le service et la porte du fil sont les vrais ; le double de base APPLIQUE les filtres reçus, pour que
 * chaque aperçu se compare à ce que la route des réponses sert pour la même racine.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { registerCommentRoutes } from '../../../../routes/posts/comments';
import { REPLY_PREVIEW_PAGES_PER_MINUTE } from '../../../../routes/posts/reply-preview-budget';
import { accountsByHandle } from '../../../helpers/accounts-by-handle';
import { withBlockRawRead } from '../../../helpers/block-raw-read';

const id = (n: number) => n.toString(16).padStart(24, '0');
const [READER, ALICE, BOB, SOURCE_AUTHOR] = [id(1), id(2), id(3), id(4)];
const [POST, SOURCE] = [id(10), id(11)];
const [ROOT, OTHER_ROOT, QUIET_ROOT, HIDDEN_ROOT] = [id(101), id(102), id(103), id(104)];
const HANDLE: Readonly<Record<string, string>> = { [READER]: 'lea', [ALICE]: 'alice', [BOB]: 'bob', [SOURCE_AUTHOR]: 'source' };

type Row = { readonly id: string; readonly parentId: string | null; readonly authorId: string; readonly createdAt: Date; readonly content: string; readonly metadata: unknown };
type Where = Record<string, unknown>;

const at = (minute: number) => new Date(Date.UTC(2026, 11, 27, 9, minute));
const row = (n: number, parentId: string | null, authorId: string, content = `texte ${n}`, metadata: unknown = null): Row =>
  ({ id: id(n), parentId, authorId, createdAt: at(n % 60), content, metadata });

const PLACE = { latitude: 48.85, longitude: 2.35 };
const ROWS: readonly Row[] = [
  row(101, null, ALICE), row(102, null, ALICE), row(103, null, ALICE), row(104, null, BOB),
  row(201, ROOT, ALICE, 'salut @bob'), row(202, ROOT, BOB), row(203, ROOT, ALICE, 'ici', { location: PLACE }), row(204, ROOT, ALICE),
  row(211, OTHER_ROOT, BOB),
  row(221, HIDDEN_ROOT, ALICE),
];

const field = (value: unknown, condition: unknown): boolean => {
  if (condition === null) return value === null;
  if (condition instanceof Date) return value instanceof Date && value.getTime() === condition.getTime();
  if (typeof condition !== 'object') return value === condition;
  const c = condition as { in?: unknown[]; notIn?: unknown[]; gt?: Date | string; lt?: Date | string; isSet?: boolean };
  if (c.in) return c.in.includes(value);
  if (c.notIn) return !c.notIn.includes(value);
  if (c.gt !== undefined) return (value as Date) > (c.gt as Date);
  if (c.lt !== undefined) return (value as Date) < (c.lt as Date);
  return c.isSet === false && value === undefined;
};
const matches = (candidate: Row, where: Where): boolean =>
  Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Where[]).every((clause) => matches(candidate, clause));
    if (key === 'OR') return (condition as Where[]).some((clause) => matches(candidate, clause));
    if (key === 'postId') return condition === POST;
    if (key === 'deletedAt') return true;
    return field((candidate as unknown as Record<string, unknown>)[key], condition);
  });

const oldestFirst = (a: Row, b: Row) => a.createdAt.getTime() - b.createdAt.getTime();
const served = (r: Row) => ({
  id: r.id, content: r.content, originalLanguage: 'fr', translations: null, likeCount: 0, reactionSummary: null, reactionCount: 0, effectFlags: 0,
  replyCount: ROWS.filter((reply) => reply.parentId === r.id).length, parentId: r.parentId, createdAt: r.createdAt, metadata: r.metadata, postId: POST,
  author: { id: r.authorId, username: HANDLE[r.authorId], displayName: HANDLE[r.authorId], avatar: null, equippedAvatarRing: null }, media: [],
});

type World = { readonly blockedByReader?: readonly string[]; readonly blockersOfReader?: readonly string[]; readonly quoting?: boolean; readonly previewsFail?: boolean };

function makePrisma({ blockedByReader = [], blockersOfReader = [], quoting = false, previewsFail = false }: World) {
  const post = {
    id: POST, authorId: ALICE, visibility: 'PUBLIC', visibilityUserIds: [], expiresAt: null, isQuote: quoting,
    repostOfId: quoting ? SOURCE : null, originalRepostOfId: null, snapshotAuthorId: null, commentsDisabled: false, type: 'POST', createdAt: at(0),
    repostOf: quoting ? { authorId: SOURCE_AUTHOR } : null,
  };
  const pair = async ({ where }: { where: { OR?: ReadonlyArray<{ id: string; blockedUserIds?: { has?: string } }> } }) => {
    const hit = (where.OR ?? []).find((clause) => clause.id === READER ? blockedByReader.includes(clause.blockedUserIds?.has ?? '') : blockersOfReader.includes(clause.id));
    return hit ? { id: hit.id } : null;
  };
  return {
    post: { findFirst: jest.fn(async () => post), findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (where.id === SOURCE ? { ...post, id: SOURCE, authorId: SOURCE_AUTHOR } : post)), findMany: jest.fn(async () => (quoting ? [{ id: SOURCE, authorId: SOURCE_AUTHOR }] : [])) },
    postComment: {
      findFirst: jest.fn(async ({ where }: { where: Where }) => {
        const found = ROWS.find((r) => matches(r, where));
        return found ? { id: found.id, postId: POST, authorId: found.authorId, post } : null;
      }),
      findMany: jest.fn(async ({ where, take = 1000, orderBy }: { where: Where; take?: number; orderBy?: ReadonlyArray<{ createdAt?: string }> }) => {
        const rows = ROWS.filter((r) => matches(r, where)).sort(oldestFirst);
        return (orderBy?.[0]?.createdAt === 'desc' ? rows.reverse() : rows).slice(0, take).map(served);
      }),
      aggregateRaw: jest.fn(async ({ pipeline }: { pipeline: readonly any[] }) => {
        if (previewsFail) throw new Error('base indisponible');
        const [{ $match }, { $lookup }] = pipeline;
        const [{ $match: kept }, , { $limit }] = $lookup.pipeline;
        const hidden = new Set((kept.authorId?.$nin ?? []).map((oid: { $oid: string }) => oid.$oid));
        return $match._id.$in.map(({ $oid }: { $oid: string }) => ({
          _id: { $oid },
          first: ROWS.filter((r) => r.parentId === $oid && !hidden.has(r.authorId)).sort(oldestFirst).slice(0, $limit).map((r) => ({ $oid: r.id })),
        }));
      }),
    },
    commentReaction: { findMany: jest.fn(async ({ where }: { where: { commentId: { in: string[] } } }) => (where.commentId.in.includes(id(202)) ? [{ commentId: id(202), emoji: '🔥' }] : [])) },
    commentMention: { findMany: jest.fn(async ({ where }: { where: { commentId: { in: string[] } } }) => (where.commentId.in.includes(id(201)) ? [{ mentionedUser: { username: 'bob' } }] : [])) },
    postMedia: { findMany: jest.fn(async () => []) },
    user: withBlockRawRead({
      aggregateRaw: accountsByHandle(() => [{ id: BOB, username: 'bob' }]),
      findUnique: jest.fn(async () => ({ blockedUserIds: [...blockedByReader] })),
      findFirst: jest.fn(pair),
      findMany: jest.fn(async ({ where }: { where?: { blockedUserIds?: unknown; username?: unknown } }) => {
        if (where?.blockedUserIds) return blockersOfReader.map((blocker) => ({ id: blocker }));
        return [{ id: BOB, username: 'bob', displayName: 'Bob', firstName: 'Bob', lastName: '', avatar: null }];
      }),
    }),
  };
}

async function world(options: World = {}): Promise<{ app: FastifyInstance; prisma: ReturnType<typeof makePrisma> }> {
  const prisma = makePrisma(options);
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as unknown as PrismaClient);
  registerCommentRoutes(app, prisma as unknown as PrismaClient, async (request: FastifyRequest) => {
    (request as FastifyRequest & { authContext: unknown }).authContext = { type: 'user', isAnonymous: false, isAuthenticated: true, userId: READER, registeredUser: { id: READER, role: 'USER' } };
  });
  await app.ready();
  return { app, prisma };
}

type Preview = { readonly items: ReadonlyArray<Record<string, unknown> & { readonly id: string }>; readonly hasMore: boolean; readonly nextCursor: string | null };
type Page = { readonly data: ReadonlyArray<Record<string, unknown> & { readonly id: string; readonly repliesPreview?: Preview }>; readonly meta: { readonly mentionedUsers: ReadonlyArray<{ readonly username: string }> }; readonly pagination: { readonly hasMore: boolean; readonly nextCursor: string | null } };

const page = async (app: FastifyInstance, query = ''): Promise<Page> => {
  const answer = await app.inject({ method: 'GET', url: `/posts/${POST}/comments${query}` });
  expect(answer.statusCode).toBe(200);
  return answer.json() as Page;
};
const replies = async (app: FastifyInstance, root: string, query: string): Promise<Page> =>
  (await app.inject({ method: 'GET', url: `/posts/${POST}/comments/${root}/replies${query}` })).json() as Page;
const previewOf = (served: Page, root: string) => served.data.find((comment) => comment.id === root)?.repliesPreview;

describe('GET /posts/:postId/comments?replies=N — les premières réponses avec leurs racines (#26655)', () => {
  it('chaque aperçu est la première page de la route des réponses, et son curseur s’y passe tel quel', async () => {
    const { app } = await world();
    const listed = await page(app, '?replies=2');
    const alone = await replies(app, ROOT, '?limit=2');
    const preview = previewOf(listed, ROOT);

    expect(alone.data.map((reply) => reply.id)).toEqual([id(201), id(202)]);
    expect(preview).toEqual({ items: alone.data, hasMore: true, nextCursor: alone.pagination.nextCursor });
    expect(preview?.items[1]).toMatchObject({ currentUserReactions: ['🔥'], isLikedByMe: true });
    const next = await replies(app, ROOT, `?limit=2&cursor=${preview?.nextCursor}`);
    expect(next.data.map((reply) => reply.id)).toEqual([id(203), id(204)]);
    await app.close();
  });

  it('un fil servi en entier le dit, et une racine sans réponse ne porte aucun aperçu', async () => {
    const { app } = await world();
    const listed = await page(app, '?replies=3');

    expect(previewOf(listed, OTHER_ROOT)).toMatchObject({ items: [{ id: id(211) }], hasMore: false, nextCursor: null });
    expect(previewOf(listed, ROOT)?.items[2]).toMatchObject({ location: PLACE });
    expect(previewOf(listed, ROOT)?.items[0]?.author).not.toHaveProperty('equippedAvatarRing');
    expect(listed.data.find((comment) => comment.id === QUIET_ROOT)).not.toHaveProperty('repliesPreview');
    await app.close();
  });

  it('sous `identity-ref-comments`, les auteurs des racines ET des réponses jointes partent réduits ; sans lui, entiers (#23294)', async () => {
    const { app } = await world();
    const reduced = (await app.inject({
      method: 'GET', url: `/posts/${POST}/comments?replies=2`, headers: { 'x-meeshy-capabilities': 'identity-ref-comments' },
    })).json() as Page;
    const whole = await page(app, '?replies=2');
    const authors = (served: Page) => served.data.flatMap((comment) => [comment, ...(comment.repliesPreview?.items ?? [])]).map((comment) => comment.author as Record<string, unknown>);

    expect(authors(reduced).length).toBeGreaterThan(reduced.data.length);
    expect(authors(reduced)).toEqual(authors(whole).map(({ id: account, identityVersion }) => ({ id: account, identityVersion })));
    expect(authors(whole).every((author) => typeof author.username === 'string' && typeof author.identityVersion === 'string')).toBe(true);
    await app.close();
  });

  it('les personnes citées dans les réponses jointes sont décrites avec celles de la page', async () => {
    const { app } = await world();
    expect((await page(app)).meta.mentionedUsers).toEqual([]);
    expect((await page(app, '?replies=1')).meta.mentionedUsers.map((user) => user.username)).toEqual(['bob']);
    await app.close();
  });

  it('sans le paramètre, ou à zéro, la réponse est celle d’avant et rien de plus n’est lu', async () => {
    const { app, prisma } = await world();
    const before = await page(app);

    expect(await page(app, '?replies=0')).toEqual(before);
    expect(before.data.some((comment) => 'repliesPreview' in comment)).toBe(false);
    expect(prisma.postComment.aggregateRaw).not.toHaveBeenCalled();
    expect(prisma.postComment.findMany).toHaveBeenCalledTimes(2);
    await app.close();
  });

  it('une seule lecture groupée, quel que soit le nombre de racines, et jamais plus de réponses que demandé', async () => {
    const { app, prisma } = await world();
    await page(app, '?replies=1');

    expect(prisma.postComment.aggregateRaw).toHaveBeenCalledTimes(1);
    expect(prisma.postComment.findMany).toHaveBeenCalledTimes(2);
    const hydrated = prisma.postComment.findMany.mock.calls[1]?.[0].where.id as { in: string[] };
    expect([...hydrated.in].sort()).toEqual([id(201), id(211), id(221)]);
    await app.close();
  });

  it.each<[string, World]>([
    ['le lecteur a bloqué', { blockedByReader: [BOB] }],
    ['le lecteur est bloqué par', { blockersOfReader: [BOB] }],
  ])('tait les réponses d’un auteur que %s, sous un compte et un curseur justes', async (_sens, blocks) => {
    const { app } = await world(blocks);
    const listed = await page(app, '?replies=2');
    const alone = await replies(app, ROOT, '?limit=2');

    expect(listed.data.map((comment) => comment.id)).not.toContain(HIDDEN_ROOT);
    expect(alone.data.map((reply) => reply.id)).toEqual([id(201), id(203)]);
    expect(previewOf(listed, ROOT)).toEqual({ items: alone.data, hasMore: true, nextCursor: alone.pagination.nextCursor });
    expect(previewOf(listed, OTHER_ROOT)).toEqual({ items: [], hasMore: false, nextCursor: null });
    await app.close();
  });

  it('ne sert aucun aperçu là où la route des réponses refuse le fil : la publication cite un auteur séparé', async () => {
    const { app } = await world({ quoting: true, blockersOfReader: [SOURCE_AUTHOR] });
    const refused = await app.inject({ method: 'GET', url: `/posts/${POST}/comments/${ROOT}/replies` });
    const listed = await page(app, '?replies=2');

    expect(refused.statusCode).toBe(404);
    expect(listed.data.some((comment) => 'repliesPreview' in comment)).toBe(false);
    await app.close();
  });

  it('une lecture des réponses en échec laisse la page, sans aperçu', async () => {
    const { app } = await world({ previewsFail: true });
    const listed = await page(app, '?replies=2');

    expect(listed.data).toHaveLength(4);
    expect(listed.data.some((comment) => 'repliesPreview' in comment)).toBe(false);
    await app.close();
  });

  it('au-delà de la limite du compte, la page part sans aperçu, jamais en 429, et une page simple ne la consomme pas', async () => {
    const { app, prisma } = await world();
    for (let read = 0; read < REPLY_PREVIEW_PAGES_PER_MINUTE; read += 1) await page(app);
    for (let read = 0; read < REPLY_PREVIEW_PAGES_PER_MINUTE; read += 1) await page(app, '?replies=1');
    expect(prisma.postComment.aggregateRaw).toHaveBeenCalledTimes(REPLY_PREVIEW_PAGES_PER_MINUTE);

    const beyond = await page(app, '?replies=1');

    expect(beyond).toEqual(await page(app));
    expect(prisma.postComment.aggregateRaw).toHaveBeenCalledTimes(REPLY_PREVIEW_PAGES_PER_MINUTE);
    await app.close();
  });

  it.each(['4', '-1', '1.5', 'abc'])('refuse replies=%s', async (value) => {
    const { app } = await world();
    expect((await app.inject({ method: 'GET', url: `/posts/${POST}/comments?replies=${value}` })).statusCode).toBe(400);
    await app.close();
  });
});
