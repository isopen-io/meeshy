/**
 * #21501 — DÉFAIRE CE QU'ON N'A JAMAIS POSÉ, AU NIVEAU POST.
 *
 * Jumeau de #21495, qui l'a fermé au niveau COMMENTAIRE. `DELETE
 * /posts/:postId/like` se garde par `canUserInteractWithPost`, **qui ne lit
 * aucun blocage** — voulu, puisque la décision du porteur du 2026-12-03 garde
 * PERMIS le retrait d'une réaction réellement posée.
 *
 * Mais `unlikePost` ne rend `null` que pour une publication ABSENTE : sans
 * aucune réaction de l'acteur, il rend la publication ENTIÈRE, et la route sert
 * sa carte `reactionSummary`. Un lecteur qu'un blocage écarte — qui depuis
 * #20717 et #20720 ne peut ni la lire, ni rejoindre sa salle, ni y compter une
 * vue — obtenait donc, par cette seule porte, **la confirmation de son
 * existence et son compte exact de réactions par emoji**.
 *
 * > Le site avait déjà compris que « rien retiré » n'est pas un ÉVÉNEMENT (sa
 * > diffusion est gardée sur `removedEmoji`, avec la raison écrite). Il n'en
 * > avait pas tiré que « rien retiré » n'est pas non plus une RÉPONSE : la
 * > garde portait sur ce qui PART vers les autres, jamais sur ce qui REVIENT à
 * > l'appelant.
 *
 * **Ce fichier ne mocke PAS `withMutationLog`** — même raison que
 * `likeIdempotency.test.ts` : le critère de fin exige qu'un appel REFUSÉ
 * n'inscrive aucune mutation idempotente, et un double du helper rendrait cette
 * assertion verte quelle que soit la route.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import { MutationLogDuplicate } from '../../../../services/MutationLogService';
import { registerClientMutationIdHook } from '../../../../middleware/clientMutationId';

const CAROL = '507f1f77bcf86cd799439011';
const ALICE = '507f1f77bcf86cd7994390aa';
const POST_ID = '507f1f77bcf86cd799439022';
const CMID = 'cmid_550e8400-e29b-41d4-a716-446655440009';

const mockUnlikePost = jest.fn<any>();
const mockGetPostById = jest.fn<any>();

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    unlikePost: (...args: any[]) => mockUnlikePost(...args),
    getPostById: (...args: any[]) => mockGetPostById(...args),
  })),
}));

jest.mock('../../../../services/MediaService', () => ({ MediaService: jest.fn().mockImplementation(() => ({})) }));
jest.mock('../../../../services/MentionService', () => ({ resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]) }));
jest.mock('../../../../services/TrackingLinkService', () => ({
  resolveFrontendBaseUrl: jest.fn<any>().mockReturnValue('https://app.example.com'),
  TrackingLinkService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('../../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}) }));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ getNativeClient: () => ({ incr: async () => 1, pexpire: async () => 1, pttl: async () => -1 }) }),
}));

import { registerInteractionRoutes } from '../../../../routes/posts/interactions';

function makeFakeMutationLogService() {
  const store = new Map<string, { resultId: string | null; kind: string }>();
  const recordOrReturn = jest.fn(async ({ userId, clientMutationId, kind, op }: any) => {
    const key = `${userId}|${clientMutationId}`;
    const existing = store.get(key);
    if (existing) throw new MutationLogDuplicate(existing.resultId, existing.kind);
    const result = await op();
    store.set(key, { resultId: result.id, kind });
    return result;
  });
  return { recordOrReturn, store };
}

const PUBLIC_ACL = {
  id: POST_ID,
  authorId: ALICE,
  visibility: 'PUBLIC',
  visibilityUserIds: [] as string[],
  expiresAt: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId: null,
};

const SERVED_POST = {
  id: POST_ID,
  type: 'POST',
  authorId: ALICE,
  likeCount: 12,
  reactionSummary: { '❤️': 12, '🔥': 3 },
  content: 'bonjour',
  createdAt: new Date('2026-12-04T00:00:00Z'),
  expiresAt: null,
};

/**
 * Le double répond PAR SUJET sur `where.OR` d'`isBlockedBetween` : un double à
 * valeur fixe ne distinguerait pas Alice d'un tiers, et le témoin passerait
 * quelle que soit la garde interrogée.
 */
async function buildApp(opts: { blockedBy?: readonly string[]; blocking?: readonly string[]; ownReaction?: boolean } = {}) {
  const by = new Set(opts.blockedBy ?? []);
  const mine = new Set(opts.blocking ?? []);
  const reactionFindFirst = jest.fn<any>().mockResolvedValue(opts.ownReaction ? { id: 'pr-1' } : null);
  const prisma = {
    post: {
      findFirst: jest.fn<any>().mockImplementation(({ where }: any) => Promise.resolve({ ...PUBLIC_ACL, id: where.id ?? POST_ID })),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    user: {
      findFirst: jest.fn<any>(async ({ where }: any) => {
        const pair = where?.OR as ReadonlyArray<{ id: string; blockedUserIds?: { has: string } }> | undefined;
        if (!pair) return null;
        const other = pair.find((c) => c.id !== CAROL);
        if (other && by.has(other.id)) return { id: other.id };
        const self = pair.find((c) => c.id === CAROL);
        if (self?.blockedUserIds && mine.has(self.blockedUserIds.has)) return { id: CAROL };
        return null;
      }),
    },
    postReaction: { findFirst: reactionFindFirst },
  } as any;

  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  const broadcastPostUnliked = jest.fn<any>().mockResolvedValue(undefined);
  app.decorate('socialEvents', {
    broadcastPostUnliked,
    broadcastStoryUnreacted: jest.fn<any>(),
    broadcastStatusUnreacted: jest.fn<any>(),
    activitySeparation: jest.fn<any>().mockResolvedValue([]),
  } as any);
  registerClientMutationIdHook(app);
  const mutationLogService = makeFakeMutationLogService();
  app.decorate('mutationLogService', mutationLogService as any);
  registerInteractionRoutes(app, prisma, async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, registeredUser: { id: CAROL, role: 'USER', username: 'carol' } };
  });
  await app.ready();
  return { app, mutationLogService, broadcastPostUnliked, reactionFindFirst };
}

const unlike = (app: FastifyInstance, cmid = CMID) =>
  app.inject({ method: 'DELETE', url: `/posts/${POST_ID}/like`, headers: { 'x-client-mutation-id': cmid }, payload: {} });

beforeEach(() => {
  mockUnlikePost.mockReset();
  mockGetPostById.mockReset();
  mockGetPostById.mockImplementation(async () => SERVED_POST);
});

describe('#21501 — DELETE /posts/:postId/like, séparé et rien à défaire', () => {
  it('l’auteur a bloqué le lecteur et rien n’a été posé : refusé comme une publication absente, rien n’est servi, rien n’est écrit', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: null }));
    const { app, mutationLogService, broadcastPostUnliked } = await buildApp({ blockedBy: [ALICE], ownReaction: false });

    const res = await unlike(app);

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('POST_NOT_FOUND');
    expect(res.payload).not.toContain('reactionSummary');
    expect(mockUnlikePost).not.toHaveBeenCalled();
    expect(broadcastPostUnliked).not.toHaveBeenCalled();
    expect(mutationLogService.store.size).toBe(0);
    await app.close();
  });

  it('dans l’autre sens du blocage, même refus', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: null }));
    const { app } = await buildApp({ blocking: [ALICE], ownReaction: false });

    const res = await unlike(app);

    expect(res.statusCode).toBe(404);
    expect(mockUnlikePost).not.toHaveBeenCalled();
    await app.close();
  });

  it('séparé MAIS une réaction posée : le retrait passe — la décision du porteur est intacte', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: '❤️' }));
    const { app } = await buildApp({ blockedBy: [ALICE], ownReaction: true });

    const res = await unlike(app);

    expect(res.statusCode).toBe(200);
    expect(mockUnlikePost).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('aucun blocage et rien à défaire : le retrait idempotent passe, et aucune lecture de réaction n’est dépensée', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: null }));
    const { app, reactionFindFirst } = await buildApp({ ownReaction: false });

    const res = await unlike(app);

    expect(res.statusCode).toBe(200);
    expect(mockUnlikePost).toHaveBeenCalledTimes(1);
    expect(reactionFindFirst).not.toHaveBeenCalled();
    await app.close();
  });

  /**
   * Le critère de fin d'#21501 demandait de VÉRIFIER le rejeu plutôt que de le
   * supposer. Vérifié : `onDuplicate` relit par `getPostById`, dont le filtre
   * (`buildViewerVisibilityFilter`) lit le blocage depuis #20720 — il rendrait
   * donc `null`. Mais la porte vit AVANT `withMutationLog`, si bien qu'un appel
   * séparé n'atteint jamais ce chemin : le refus ne laisse aucune trace, et il
   * est lui-même idempotent.
   */
  it('deux appels refusés d’affilée : même refus, et toujours aucune mutation inscrite', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: null }));
    const { app, mutationLogService } = await buildApp({ blockedBy: [ALICE], ownReaction: false });

    const first = await unlike(app);
    const second = await unlike(app);

    expect([first.statusCode, second.statusCode]).toEqual([404, 404]);
    expect(first.json()).toEqual(second.json());
    expect(mutationLogService.store.size).toBe(0);
    expect(mockGetPostById).not.toHaveBeenCalled();
    await app.close();
  });

  it('le refus est INDISCERNABLE d’une publication inexistante', async () => {
    mockUnlikePost.mockImplementation(async () => ({ id: POST_ID, post: SERVED_POST, removedEmoji: null }));
    const separated = await buildApp({ blockedBy: [ALICE], ownReaction: false });
    const refusedBySeparation = await unlike(separated.app);
    await separated.app.close();

    mockUnlikePost.mockImplementation(async () => null);
    const absent = await buildApp({ ownReaction: false });
    const refusedByAbsence = await unlike(absent.app, 'cmid_550e8400-e29b-41d4-a716-446655440010');
    await absent.app.close();

    expect({ status: refusedBySeparation.statusCode, body: refusedBySeparation.json() })
      .toEqual({ status: refusedByAbsence.statusCode, body: refusedByAbsence.json() });
  });
});
