/**
 * #22036 — UN GESTE IDEMPOTENT DE RÉACTION NE CONSOMME PAS SON BUDGET, sur les
 * QUATRE handlers qui en portent un.
 *
 * Les quatre débitaient leur seau AU-DESSUS de leur garde d'idempotence : huit
 * branches déclarent « rien n'a changé dans la base » et rendent `success`, et
 * dans les huit le jeton restait consommé. Le rejeu qui les produit est nommé
 * sur place par le dépôt — « optimistic-UI double-fire, a socket retry after a
 * lost ACK, or a second device echoing the same tap » — et l'outbox iOS porte
 * une sorte `.sendReaction` avec sa politique de réessai.
 *
 * ## La forme de ces témoins, et pourquoi elle est BEHAVIOURALE
 *
 * Aucun n'inspecte un compteur. Chacun pilote son handler pour **tout son
 * budget** en gestes idempotents, puis demande un geste de plus :
 *
 * - avec le rendu, le seau est retombé à zéro à chaque tour ⇒ tout passe ;
 * - sans lui, le seau est PLEIN au bout de `maxRequests` ⇒ le geste suivant est
 *   REFUSÉ, et c'est exactement le symptôme de l'issue (le premier geste qui
 *   ÉCRIRAIT est refusé, pendant que le seau a été vidé par des gestes que le
 *   serveur avait déjà satisfaits).
 *
 * Un témoin qui lirait un compteur mesurerait l'implémentation du rendu ; celui
 * qui demande un geste de plus mesure ce que l'utilisateur PEUT ENCORE FAIRE,
 * et c'est la propriété que l'issue nomme.
 *
 * ## Le limiteur est RÉEL, et c'est nécessaire
 *
 * Ces témoins portent une propriété de COMPTE sur deux seaux. Un double qui
 * rend ce qu'on lui dit ne peut pas la voir — il rendrait `allowed: true` au
 * geste n° 31 avec ou sans rendu, et les quatre témoins seraient verts sur le
 * défaut (§ « un témoin de VALEUR n'atteste une clause que si son double la
 * LIT »). Le `SocketRateLimiter` ci-dessous est donc le vrai, PARTAGÉ par les
 * quatre handlers — `getSocketRateLimiter()` pour deux d'entre eux, le
 * constructeur pour les deux qui en instancient un au niveau module.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterAll, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn((_schema: unknown, data: unknown) => ({ success: true, data })),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));

jest.mock('../../../services/notifications/reactionNotify', () => ({
  notifyReactionAdded: jest.fn(async () => undefined),
  notifyReactionRemoved: jest.fn(async () => undefined),
}));

/**
 * LE VRAI LIMITEUR, UN SEUL, PARTAGÉ. `jest.requireActual` rend la table des
 * budgets et la classe ; les deux fabriques d'instance rendent le MÊME objet,
 * pour que les quatre handlers comptent dans le même magasin.
 */
jest.mock('../../../utils/socket-rate-limiter', () => {
  const actual = jest.requireActual('../../../utils/socket-rate-limiter') as {
    SocketRateLimiter: new () => unknown;
  };
  const shared = new actual.SocketRateLimiter();
  return {
    ...(actual as object),
    SocketRateLimiter: jest.fn(() => shared),
    getSocketRateLimiter: () => shared,
  };
});

jest.mock('../../../socketio/utils/participant-resolver', () => ({
  resolveParticipantFromMessage: async () => ({
    participantId: '507f1f77bcf86cd799450041',
    userId: '507f1f77bcf86cd799450051',
    isAnonymous: false,
    displayName: 'Ana',
  }),
}));

jest.mock('../../../services/posts/commentThreadGate', () => ({
  admitCommentThread: async () => ({
    postId: '507f1f77bcf86cd799439022',
    authorId: '507f1f77bcf86cd799439044',
    visibility: 'PUBLIC',
    visibilityUserIds: [],
  }),
}));

import { ReactionHandler } from '../ReactionHandler';
import { AttachmentReactionHandler } from '../AttachmentReactionHandler';
import { PostReactionHandler } from '../PostReactionHandler';
import { CommentReactionHandler } from '../CommentReactionHandler';
import { SOCKET_RATE_LIMITS, getSocketRateLimiter, type SocketRateLimiter } from '../../../utils/socket-rate-limiter';

const SOCKET_ID = 'socket-22036';
const USER = '507f1f77bcf86cd799450051';
const MESSAGE = '507f1f77bcf86cd799450021';
const CONV = '507f1f77bcf86cd799450011';
const PARTICIPANT = '507f1f77bcf86cd799450041';
const ATTACHMENT = '507f1f77bcf86cd799450031';
const POST = '507f1f77bcf86cd799439022';
const COMMENT = '507f1f77bcf86cd799439011';
const AUTHOR = '507f1f77bcf86cd799439044';

/**
 * Le seau de chaque famille est à 30 par minute. Les quatre témoins pilotent
 * donc 30 gestes idempotents, puis un trente-et-unième.
 */
const BUDGET = SOCKET_RATE_LIMITS.REACTION_ADD.maxRequests;

type Ack = { success: boolean; error?: string };

const acks = () => {
  const calls: Ack[] = [];
  return { calls, fn: ((r: Ack) => calls.push(r)) as never };
};

const socket = () => ({
  id: SOCKET_ID,
  emit: jest.fn(),
  join: jest.fn(),
  leave: jest.fn(),
  to: jest.fn().mockReturnValue({ emit: jest.fn() }),
});

const io = () => ({
  to: jest.fn().mockReturnValue({
    emit: jest.fn(),
    except: jest.fn().mockReturnValue({ emit: jest.fn() }),
  }),
  emit: jest.fn(),
});

const connected = new Map([
  [USER, { id: USER, userId: USER, socketId: SOCKET_ID, isAnonymous: false, language: 'fr' }],
]);

/** Le seul geste dont la base ne bouge pas, répété tout le budget puis une fois de plus. */
const driveIdempotent = async (gesture: () => Promise<Ack[]>): Promise<Ack[]> => {
  for (let i = 0; i < BUDGET; i++) await gesture();
  return gesture();
};

const refused = (calls: Ack[]): boolean =>
  calls.some((c) => c.success === false && /[Rr]ate limit|trop de/i.test(c.error ?? ''));

/**
 * Les seaux locaux de la publication et du commentaire, par leur PRÉFIXE : leurs
 * configs ne sont pas exportées, et seul le préfixe compose la clé du magasin.
 * Les répéter ici est le prix d'un seau privé — si l'un change de préfixe, le
 * nettoyage ci-dessous cesse de l'atteindre et les témoins de cette suite
 * rougissent en se contaminant, ce qui est le bon sens d'erreur.
 */
const LOCAL_BUCKETS = [
  'socket:post:reaction',
  'socket:post:reaction-replay',
  'socket:comment:reaction',
  'socket:comment:reaction-replay',
].map((keyPrefix) => ({ maxRequests: 30, windowMs: 60_000, keyPrefix }));

describe('#22036 — les quatre handlers de réaction rendent le jeton d\'un geste idempotent', () => {
  /**
   * LE limiteur des handlers, pas un autre. `getSocketRateLimiter()` est la
   * fabrique que la fabrique de mock surcharge : elle rend l'instance UNIQUE que
   * les quatre handlers ont capturée. En construire une neuve ici donnerait un
   * nettoyage INERTE — qui aurait l'air d'isoler les témoins sans les isoler, et
   * les seaux fuiraient d'un témoin au suivant (la pièce jointe partage
   * `REACTION_ADD` avec le message).
   */
  const shared = (): SocketRateLimiter => getSocketRateLimiter();

  // `reset` est ASYNCHRONE depuis #21946 (le magasin est celui de la grappe) :
  // le nettoyage doit être ATTENDU, sans quoi le corps du témoin court sur des
  // seaux encore pleins — et, détaché, un rejet du magasin deviendrait une
  // promesse non gardée (`void p` du CLAUDE.md).
  beforeEach(async () => {
    const limiter = shared();
    for (const config of [
      SOCKET_RATE_LIMITS.REACTION_ADD,
      SOCKET_RATE_LIMITS.REACTION_ADD_REPLAY,
      SOCKET_RATE_LIMITS.REACTION_REMOVE,
      SOCKET_RATE_LIMITS.REACTION_REMOVE_REPLAY,
      ...LOCAL_BUCKETS,
    ]) {
      await limiter.reset(USER, config);
    }
  });

  /**
   * Le nettoyage ci-dessus est la MOITIÉ du témoin : sans lui, un témoin passe
   * sur les restes du précédent. Celui-ci le prouve plutôt que de l'espérer.
   */
  it('le magasin partagé repart VIDE à chaque témoin — sans quoi les suivants ne mesurent rien', async () => {
    expect((await shared().getRateLimitInfo(USER, SOCKET_RATE_LIMITS.REACTION_ADD)).count).toBe(0);
    expect((await shared().getRateLimitInfo(USER, SOCKET_RATE_LIMITS.REACTION_ADD_REPLAY)).count).toBe(0);
  });

  afterAll(() => {
    shared().destroy();
  });

  it('MESSAGE — trente réactions déjà posées n\'épuisent pas le seau', async () => {
    const handler = new ReactionHandler({
      io: io() as never,
      prisma: {
        message: { findUnique: async () => ({ conversationId: CONV }) },
        participant: { findFirst: async () => ({ id: PARTICIPANT }) },
      } as never,
      notificationService: {} as never,
      reactionService: {
        // `unchanged` : le participant avait DÉJÀ exactement cet emoji.
        addReaction: async () => ({ reaction: { id: 'r1', emoji: '❤️' }, unchanged: true }),
      } as never,
      connectedUsers: connected as never,
      socketToUser: new Map([[SOCKET_ID, USER]]),
      deliveryQueue: null,
    });

    const last = await driveIdempotent(async () => {
      const a = acks();
      await handler.handleReactionAdd(socket() as never, { messageId: MESSAGE, emoji: '❤️' }, a.fn);
      return a.calls;
    });

    expect(refused(last)).toBe(false);
    expect(last).toEqual([{ success: true, data: { id: 'r1', emoji: '❤️' } }]);
  });

  it('MESSAGE — trente retraits déjà absents n\'épuisent pas le seau', async () => {
    const handler = new ReactionHandler({
      io: io() as never,
      prisma: {
        message: { findUnique: async () => ({ conversationId: CONV }) },
        participant: { findFirst: async () => ({ id: PARTICIPANT }) },
      } as never,
      notificationService: {} as never,
      reactionService: { removeReaction: async () => false } as never,
      connectedUsers: connected as never,
      socketToUser: new Map([[SOCKET_ID, USER]]),
      deliveryQueue: null,
    });

    const last = await driveIdempotent(async () => {
      const a = acks();
      await handler.handleReactionRemove(socket() as never, { messageId: MESSAGE, emoji: '❤️' }, a.fn);
      return a.calls;
    });

    expect(refused(last)).toBe(false);
    expect(last).toEqual([{ success: true }]);
  });

  it('PIÈCE JOINTE — trente réactions déjà posées n\'épuisent pas le seau', async () => {
    const handler = new AttachmentReactionHandler({
      io: io() as never,
      prisma: {
        messageAttachment: { findUnique: async () => ({ messageId: MESSAGE }) },
        participant: { findMany: async () => [] },
        conversation: { findUnique: async () => null },
      } as never,
      service: {
        resolveConversationId: async () => CONV,
        addAttachmentReaction: async () => ({ changed: false }),
        getReactionSummary: async () => ({}),
      } as never,
      socketToUser: new Map([[SOCKET_ID, USER]]),
      connectedUsers: new Map(),
      deliveryQueue: null,
    } as never);

    const last = await driveIdempotent(async () => {
      const a = acks();
      await handler.handleAdd(socket() as never, { attachmentId: ATTACHMENT, messageId: MESSAGE, emoji: '❤️' }, a.fn);
      return a.calls;
    });

    expect(refused(last)).toBe(false);
    expect(last).toEqual([{ success: true }]);
  });

  it('PUBLICATION — trente réactions déjà posées n\'épuisent pas le seau', async () => {
    const post = {
      id: POST, authorId: AUTHOR, visibility: 'PUBLIC', visibilityUserIds: [], type: 'POST',
      isQuote: false, repostOfId: null, originalRepostOfId: null, deletedAt: null,
    };
    const handler = new PostReactionHandler({
      io: io() as never,
      prisma: {
        post: { findFirst: async () => post, findUnique: async () => post },
        postView: { findUnique: async () => null, create: async () => ({ id: 'pv' }) },
        friendRequest: { findFirst: async () => null },
        communityMember: { findMany: async () => [], findFirst: async () => null },
        participant: { findMany: async () => [], findFirst: async () => null },
      } as never,
      notificationService: { createPostLikeNotification: async () => null } as never,
      postReactionService: {
        addReaction: async () => ({ id: 'r1', postId: POST, userId: USER, emoji: '❤️', unchanged: true }),
        createUpdateEvent: async () => ({ postId: POST }),
      } as never,
      connectedUsers: connected as never,
      socketToUser: new Map([[SOCKET_ID, USER]]),
      socialEvents: {
        broadcastPostLiked: async () => undefined,
        activitySeparation: async () => [],
      } as never,
    });

    const last = await driveIdempotent(async () => {
      const a = acks();
      await handler.handleAddReaction(socket() as never, { postId: POST, emoji: '❤️' }, a.fn);
      return a.calls;
    });

    expect(refused(last)).toBe(false);
    expect(last[0]?.success).toBe(true);
  });

  it('COMMENTAIRE — trente réactions déjà posées n\'épuisent pas le seau', async () => {
    const handler = new CommentReactionHandler({
      io: io() as never,
      prisma: {
        comment: { findUnique: async () => ({ id: COMMENT, postId: POST, authorId: AUTHOR }) },
        post: { findUnique: async () => ({ id: POST, authorId: AUTHOR, visibility: 'PUBLIC', visibilityUserIds: [] }) },
        friendRequest: { findFirst: async () => null },
        communityMember: { findMany: async () => [], findFirst: async () => null },
        participant: { findMany: async () => [], findFirst: async () => null },
      } as never,
      notificationService: { createCommentLikeNotification: async () => null } as never,
      commentReactionService: {
        addReaction: async () => ({ id: 'r1', commentId: COMMENT, userId: USER, emoji: '❤️', unchanged: true }),
        createUpdateEvent: async () => ({ commentId: COMMENT, postId: POST, reactions: [] }),
      } as never,
      connectedUsers: connected as never,
      socketToUser: new Map([[SOCKET_ID, USER]]),
    });

    const last = await driveIdempotent(async () => {
      const a = acks();
      await handler.handleAddReaction(socket() as never, { commentId: COMMENT, postId: POST, emoji: '❤️' }, a.fn);
      return a.calls;
    });

    expect(refused(last)).toBe(false);
    expect(last[0]?.success).toBe(true);
  });
});
