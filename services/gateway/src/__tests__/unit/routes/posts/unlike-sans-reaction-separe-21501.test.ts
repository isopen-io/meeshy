/**
 * **#21501 — RETIRER UNE RÉACTION JAMAIS POSÉE SUR UNE PUBLICATION FERMÉE PAR
 * UN BLOCAGE EN SERT LA CARTE DES RÉACTIONS.**
 *
 * `DELETE /posts/:postId/like` se garde par `resolveInteractionTarget` →
 * `canUserInteractWithPost`, qui ne lit AUCUN blocage. C'est volontaire : la
 * décision du porteur du 2026-12-03 garde permis le retrait d'une réaction
 * réellement posée, et #20717 / #20720 ont fermé tout le reste autour.
 *
 * Mais `unlikePost` ne rend `null` que pour une publication ABSENTE : présente
 * + acteur sans aucune réaction, elle rend la publication entière, et la route
 * sert `{ liked: false, reactionSummary }`. Un lecteur bloqué obtenait donc la
 * confirmation d'existence de la publication et sa carte emoji → compte, par la
 * seule porte que les deux lots précédents avaient laissée ouverte — et ils
 * l'avaient laissée ouverte EXPRÈS.
 *
 * > La décision du porteur dit « retirer SA réaction reste permis ». Elle ne dit
 * > pas « répondre à qui n'a RIEN posé reste permis ». Sur cette branche il n'y
 * > a rien à enfermer, donc rien que la décision protège.
 *
 * La diffusion de ce chemin, elle, était DÉJÀ juste, et son commentaire dit
 * pourquoi : « Rien retiré ⇒ rien annoncé. Un `unreacted` décrit une
 * TRANSITION. » Le site avait compris que « rien retiré » n'est pas un
 * événement ; il n'en avait pas tiré que ce n'est pas non plus une RÉPONSE.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const LECTEUR = '507f1f77bcf86cd799421501';
const AUTEUR = '507f1f77bcf86cd799421502';
const POST_ID = '507f1f77bcf86cd799421503';

/** La publication entière, telle que `unlikePost` la rend quand rien n'a été retiré. */
const PUBLICATION = { id: POST_ID, type: 'POST', authorId: AUTEUR, likeCount: 12, reactionSummary: { '❤️': 9, '🔥': 3 } };

const mockUnlikePost = jest.fn<any>();

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    likePost: jest.fn<any>(),
    unlikePost: (...args: any[]) => mockUnlikePost(...args),
    getPostById: jest.fn<any>().mockResolvedValue(null),
  })),
}));

jest.mock('../../../../services/MediaService', () => ({ MediaService: jest.fn().mockImplementation(() => ({})) }));
jest.mock('../../../../services/MentionService', () => ({ resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]) }));
jest.mock('../../../../services/TrackingLinkService', () => ({
  resolveFrontendBaseUrl: jest.fn<any>().mockReturnValue('https://app.example.com'),
  TrackingLinkService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('../../../../middleware/rate-limiter', () => ({
  createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn<any>().mockImplementation(({ op }: any) => op()),
}));

import { registerInteractionRoutes } from '../../../../routes/posts/interactions';
import { usableAccountsFindMany } from '../../../helpers/usable-accounts';

/** Posé PAR SENS : un double à valeur fixe ne distinguerait pas les deux directions. */
type Blocage = 'aucun' | 'l-auteur-a-bloque' | 'le-lecteur-a-bloque' | 'panne';

const PAIRES: Readonly<Record<string, readonly [string, string]>> = {
  'l-auteur-a-bloque': [AUTEUR, LECTEUR],
  'le-lecteur-a-bloque': [LECTEUR, AUTEUR],
};

function makePrisma(blocage: Blocage) {
  const acl = { id: POST_ID, authorId: AUTEUR, visibility: 'PUBLIC', visibilityUserIds: [], type: 'POST', isQuote: false, repostOfId: null, originalRepostOfId: null, snapshotAuthorId: null, commentsDisabled: false };
  return {
    post: {
      findFirst: jest.fn<any>(async () => acl),
      findMany: jest.fn<any>(async () => []),
      update: jest.fn<any>(async () => ({})),
      updateMany: jest.fn<any>(async () => ({ count: 0 })),
    },
    postComment: { findFirst: jest.fn<any>(async () => null) },
    postImpression: { create: jest.fn<any>(), createMany: jest.fn<any>() },
    friendRequest: { findFirst: jest.fn<any>(async () => null) },
    userRelation: { findUnique: jest.fn<any>(async () => null), findMany: jest.fn<any>(async () => []) },
    communityMember: { findMany: jest.fn<any>(async () => []), findFirst: jest.fn<any>(async () => null) },
    participant: { findMany: jest.fn<any>(async () => []), findFirst: jest.fn<any>(async () => null) },
    user: {
      findMany: usableAccountsFindMany(),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: [] })),
      findFirst: jest.fn<any>(async ({ where }: any) => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        const attendu = PAIRES[blocage];
        const clauses = (where?.OR ?? []) as ReadonlyArray<any>;
        return clauses.some((c) => attendu && c?.id === attendu[0] && c?.blockedUserIds?.has === attendu[1]) ? { id: 'x' } : null;
      }),
    },
  } as any;
}

async function monter(blocage: Blocage): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const prisma = makePrisma(blocage);
  app.decorate('prisma', prisma);
  app.decorate('notificationService', null as any);
  const requiredAuth = async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      type: 'user',
      isAnonymous: false,
      userId: LECTEUR,
      registeredUser: { id: LECTEUR, role: 'USER', username: 'carol' },
    };
  };
  registerInteractionRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

const retirer = (app: FastifyInstance) => app.inject({ method: 'DELETE', url: `/posts/${POST_ID}/like`, payload: {} });

const SEPARATIONS: readonly Blocage[] = ['l-auteur-a-bloque', 'le-lecteur-a-bloque', 'panne'];

describe('#21501 — retirer une réaction jamais posée ne sert pas l’agrégat d’une publication fermée', () => {
  beforeEach(() => {
    mockUnlikePost.mockReset();
  });

  it.each(SEPARATIONS)('rien à retirer + %s ⇒ 404, aucune carte de réactions servie', async (blocage) => {
    mockUnlikePost.mockResolvedValue({ id: POST_ID, removedEmoji: null, post: PUBLICATION });
    const app = await monter(blocage);
    const res = await retirer(app);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false, code: 'POST_NOT_FOUND' });
    expect(res.payload).not.toContain('reactionSummary');
    await app.close();
  });

  /**
   * Contrôle POSITIF, et il porte la décision du porteur : une réaction
   * RÉELLEMENT posée se retire, blocage ou non. Sans lui, une garde posée trop
   * haut passerait les témoins ci-dessus en enfermant la réaction.
   */
  it.each(SEPARATIONS.filter((b) => b !== 'panne'))('une réaction RÉELLEMENT posée se retire : %s', async (blocage) => {
    mockUnlikePost.mockResolvedValue({ id: POST_ID, removedEmoji: '❤️', post: { ...PUBLICATION, likeCount: 11 } });
    const app = await monter(blocage);
    const res = await retirer(app);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ success: true, data: { liked: false } });
    await app.close();
  });

  it('sans blocage, « rien à retirer » reste un succès idempotent', async () => {
    mockUnlikePost.mockResolvedValue({ id: POST_ID, removedEmoji: null, post: PUBLICATION });
    const app = await monter('aucun');
    const res = await retirer(app);
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});
