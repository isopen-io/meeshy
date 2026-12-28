/**
 * Aimer un commentaire s'annonce UNE fois : répéter le même emoji ne rediffuse rien et ne notifie personne,
 * la route a le plafond de sa jumelle (`POST /posts/:postId/like`), et les notifications d'une même paire
 * partagent le budget des réactions. Service, limiteur et fabriques sont les vrais.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { registerCommentRoutes } from '../../../../routes/posts/comments';
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { noBlockUserDelegate } from '../../../helpers/separation-double';

const READER = '507f1f77bcf86cd799430001';
const SECOND_READER = '507f1f77bcf86cd799430002';
const COMMENT_AUTHOR = '507f1f77bcf86cd799430003';
const POST_AUTHOR = '507f1f77bcf86cd799430004';
const POST = '507f1f77bcf86cd799430005';
const COMMENT = '507f1f77bcf86cd799430006';

type Reaction = { readonly id: string; readonly commentId: string; readonly userId: string; readonly emoji: string };

/** La table des réactions, tenue en mémoire : c'est elle que le service lit pour dire si le geste est nouveau. */
function reactionTable() {
  const rows: Reaction[] = [];
  const same = (where: Partial<Reaction>) => (row: Reaction) => Object.entries(where).every(([key, value]) => row[key as keyof Reaction] === value);
  return {
    findFirst: async ({ where }: { where: Partial<Reaction> }) => rows.find(same(where)) ?? null,
    findMany: async ({ where }: { where: Partial<Reaction> }) => rows.filter(same(where)),
    count: async ({ where }: { where: Partial<Reaction> }) => rows.filter(same(where)).length,
    create: async ({ data }: { data: Omit<Reaction, 'id'> }) => {
      const row = { ...data, id: `reaction-${rows.length + 1}` };
      rows.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: Partial<Reaction> }) => {
      const gone = rows.filter(same(where));
      rows.splice(0, rows.length, ...rows.filter((row) => !gone.includes(row)));
      return { count: gone.length };
    },
    summary: () => Object.fromEntries([...new Set(rows.map(({ emoji }) => emoji))].map((emoji) => [emoji, rows.filter((row) => row.emoji === emoji).length])),
    total: () => rows.length,
  };
}

async function buildApp() {
  const acl = { authorId: POST_AUTHOR, visibility: 'PUBLIC', visibilityUserIds: [] };
  const comment = { id: COMMENT, postId: POST, authorId: COMMENT_AUTHOR, content: 'Superbe' };
  const reactions = reactionTable();
  const prisma = {
    postComment: {
      findFirst: async () => ({ ...comment, post: acl }),
      findUnique: async () => ({ ...comment, likeCount: reactions.total(), reactionSummary: reactions.summary() }),
    },
    post: { findFirst: async () => acl, findUnique: async () => ({ type: 'POST' }) },
    commentReaction: reactions,
    $runCommandRaw: async () => ({ ok: 1 }),
    user: noBlockUserDelegate(),
  };
  const broadcastCommentLiked = jest.fn();
  const createCommentLikeNotification = jest.fn(async (_params: { emoji: string }) => null);
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false });
  app.decorate('prisma', prisma as never);
  app.decorate('socialEvents', { broadcastCommentLiked, broadcastCommentUnliked: jest.fn(), commentActivitySeparation: async () => [] } as never);
  app.decorate('notificationService', { createCommentLikeNotification } as never);
  registerCommentRoutes(app, prisma as never, async (request: FastifyRequest) => {
    const id = String(request.headers['x-account'] ?? READER);
    Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: id, registeredUser: { id, role: 'USER' } } });
  });
  await app.ready();
  const like = (emoji: string, account = READER) =>
    app.inject({ method: 'POST', url: `/posts/${POST}/comments/${COMMENT}/like`, headers: { 'x-account': account }, payload: { emoji } });
  const unlike = (emoji: string) => app.inject({ method: 'DELETE', url: `/posts/${POST}/comments/${COMMENT}/like`, payload: { emoji } });
  return { app, like, unlike, broadcastCommentLiked, createCommentLikeNotification };
}

describe('POST /posts/:postId/comments/:commentId/like', () => {
  let world: Awaited<ReturnType<typeof buildApp>>;
  beforeEach(async () => {
    world = await buildApp();
  });
  afterEach(async () => {
    await world.app.close();
  });

  const announced = () => [world.broadcastCommentLiked.mock.calls.length, world.createCommentLikeNotification.mock.calls.length];

  it('un second « j’aime » du même emoji répond pareil, sans rediffuser ni notifier', async () => {
    const [first, again] = [await world.like('❤️'), await world.like('❤️')];

    expect(first.json()).toEqual({ success: true, data: { liked: true, likeCount: 1, reactionSummary: { '❤️': 1 } } });
    expect([again.statusCode, again.json()]).toEqual([200, first.json()]);
    expect(announced()).toEqual([1, 1]);
  });

  it('un autre emoji, une autre personne et un emoji reposé après retrait restent annoncés', async () => {
    await world.like('❤️');
    await world.like('🔥');
    await world.like('❤️', SECOND_READER);
    await world.unlike('❤️');
    await world.like('❤️');

    expect(announced()).toEqual([4, 4]);
  });

  it('le trente et unième geste d’une minute est refusé, compte par compte, et le retrait reste ouvert', async () => {
    for (let gesture = 0; gesture < 30; gesture += 1) expect((await world.like('❤️')).statusCode).toBe(200);

    const refused = await world.like('❤️');
    expect([refused.statusCode, refused.headers['retry-after'] !== undefined]).toEqual([429, true]);
    expect((await world.like('❤️', SECOND_READER)).statusCode).toBe(200);
    expect((await world.unlike('❤️')).statusCode).toBe(200);
  });
});

describe('createCommentLikeNotification — le budget de la paire', () => {
  const savedSwitch = process.env.RATE_LIMIT_DISABLED;
  beforeEach(() => {
    delete process.env.RATE_LIMIT_DISABLED;
  });
  afterEach(() => {
    if (savedSwitch !== undefined) process.env.RATE_LIMIT_DISABLED = savedSwitch;
  });

  const notifier = () => {
    const created: Array<{ readonly userId: string }> = [];
    const service = new NotificationService({
      user: {
        findFirst: async () => null,
        findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, username: 'grace', displayName: 'Grace', avatar: null, systemLanguage: 'fr' }),
        findMany: async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in ?? []).map((id) => ({ id, systemLanguage: 'fr' })),
      },
      post: { findFirst: async () => ({ authorId: POST_AUTHOR, visibility: 'PUBLIC', visibilityUserIds: [] }) },
      userPreferences: { findUnique: async () => null },
      notification: {
        create: async ({ data }: { data: { userId: string } }) => {
          created.push(data);
          return { id: `n${created.length}`, ...data, createdAt: new Date() };
        },
        count: async () => 0,
      },
    } as never);
    const like = (commentId: string, actorId = READER) =>
      service.createCommentLikeNotification({ actorId, postId: POST, commentId, commentAuthorId: COMMENT_AUTHOR, emoji: '❤️', commentPreview: 'Superbe' });
    return { service, created, like };
  };

  it('six « j’aime » d’une même personne pour un même auteur créent cinq lignes', async () => {
    const { created, like } = notifier();
    for (const rank of [1, 2, 3, 4, 5, 6]) await like(`commentaire-${rank}`);
    expect(created).toHaveLength(5);
  });

  it('ce budget est celui des réactions : cinq « j’aime » de post l’épuisent, et une autre personne garde le sien', async () => {
    const { service, created, like } = notifier();
    for (const rank of [1, 2, 3, 4, 5]) await service.createPostLikeNotification({ actorId: READER, postId: `post-${rank}`, postAuthorId: COMMENT_AUTHOR, emoji: '❤️' });
    expect(created).toHaveLength(5);

    expect(await like('commentaire-1')).toBeNull();
    expect(await like('commentaire-1', SECOND_READER)).not.toBeNull();
    expect(created).toHaveLength(6);
  });
});
