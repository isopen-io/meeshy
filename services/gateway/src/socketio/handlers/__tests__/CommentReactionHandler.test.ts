/**
 * Unit tests for CommentReactionHandler
 * Covers: handleAddReaction, handleRemoveReaction, handleRequestSync —
 * auth guard, schema validation, anonymous guard, rate limiting,
 * service delegation, callback responses, and broadcast side-effects.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { CommentReactionHandler } from '../CommentReactionHandler';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';

// ─── Mocks ───────────────────────────────────────────────────────────────────

/**
 * **PAS DE DOUBLE DE CE MODULE — il n'expose que des CONSTANTES pures.**
 *
 * Il portait un double PARTIEL : deux entrées de `SERVER_EVENTS` et le seul
 * `ROOMS.post`. C'est l'anti-patron que le dépôt documente quatre fois
 * (cycles 86, 91, 93, 104) — « un double partiel perd en silence tout ce que le
 * module GAGNE », et il ne se signale qu'au moment où le module grandit. Il
 * s'est signalé ici : #20337 a fait servir à l'acteur sa charge filtrée sur
 * `ROOMS.user(actorId)`, et sous ce double `ROOMS.user` valait `undefined` —
 * l'appel JETAIT, la diffusion n'avait jamais lieu, et le rouge accusait le
 * code au lieu du harnais.
 *
 * Le remède du dépôt pour un module de constantes pures n'est même pas
 * `jest.requireActual` : c'est l'absence de double.
 */

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    }),
  },
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn((schema: unknown, data: unknown) => ({ success: true, data })),
}));

// var (not const/let) avoids TDZ when jest hoists the mock factory before imports.
// The factory assigns the shared object so that the module-level singleton created
// inside CommentReactionHandler.ts gets the same reference we can mutate in tests.
var rateLimiterMockObj: { checkLimit: jest.MockedFunction<() => Promise<boolean>> };
// #22036 — double de module ENTIER : vraie table des budgets + port complet,
// dérivé du `checkLimit` que cette suite pilote (son objet reste mutable).
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  rateLimiterMockObj = { checkLimit: jest.fn<() => Promise<boolean>>().mockResolvedValue(true) };
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: (...a: unknown[]) => rateLimiterMockObj.checkLimit(...(a as [])) },
    instance: { checkLimit: rateLimiterMockObj.checkLimit },
  });
});

jest.mock('../../../services/posts/postVisibility', () => ({
  // Module d'ACL entièrement doublé : ces suites portent sur le protocole du
  // handler (ACK, broadcast, idempotence, erreurs), pas sur l'audience — celle-ci
  // est couverte, avec le vrai module, par `src/__tests__/unit/socketio/*`.
  canUserViewPost: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
  canUserInteractWithPost: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
  canUserConsumePost: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
  canUserInteractWithThread: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
  canUserConsumeThread: jest.fn<() => Promise<boolean>>().mockResolvedValue(true),
  loadPostAcl: jest.fn<() => Promise<unknown>>().mockResolvedValue({
    authorId: 'author-1', visibility: 'PUBLIC', visibilityUserIds: [],
  }),
  // `postId` DOIT valoir `POST_ID` : c'est le post auquel `COMMENT_ID`
  // appartient, et le handler adresse désormais sa diffusion depuis CETTE
  // valeur — plus depuis le `postId` du payload. Un doublon divergent (l'ancien
  // `'post-1'`) décrivait un monde impossible où le commentaire vit sur un post
  // et l'événement part vers un autre ; c'est exactement l'écart que le défaut
  // exploitait, et le fait qu'aucune assertion ne le relevait est la raison
  // pour laquelle il a survécu. Le cas où les deux ids DIVERGENT est couvert,
  // avec le vrai module d'ACL, par `src/__tests__/unit/socketio/`.
  loadCommentPostAcl: jest.fn<() => Promise<unknown>>().mockResolvedValue({
    postId: '507f191e810c19729de860eb',
    post: { authorId: 'author-1', visibility: 'PUBLIC', visibilityUserIds: [] },
  }),
}));

const { validateSocketEvent } = require('../../../middleware/validation');

// ─── Constants ───────────────────────────────────────────────────────────────

const SOCKET_ID = 'socket-comment-abc';
const USER_ID = 'user-comment-123';
const COMMENT_ID = '507f191e810c19729de860ea';
const POST_ID = '507f191e810c19729de860eb';

// ─── Factories ───────────────────────────────────────────────────────────────

function makeSocket(id = SOCKET_ID): Socket {
  return {
    id,
    emit: jest.fn<any>(),
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
  } as unknown as Socket;
}

/**
 * Audience déclarée PUBLIC par défaut : réagir à un commentaire consulte
 * désormais la visibilité du post PORTANT ce commentaire (`loadCommentPostAcl`).
 * Les surcharges par test sont fusionnées DANS `post` / `postComment` plutôt
 * qu'à la place, pour qu'une surcharge de contenu n'efface pas la tranche ACL.
 */
function makePrisma(overrides: Record<string, any> = {}): PrismaClient {
  const base = {
    // Lue par la diffusion d'activité (#20236) : aucun blocage ici, donc aucune
    // exclusion. Une lecture ABSENTE fermerait la diffusion — c'est voulu en
    // production, et un double muet en ferait un faux rouge ici.
    user: withBlockRawRead({
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    }),
    postComment: {
      findUnique: jest.fn<any>().mockResolvedValue({
        authorId: 'comment-author-1',
        content: 'Great post!',
      }),
      findFirst: jest.fn<any>().mockResolvedValue({
        postId: POST_ID,
        post: { authorId: 'author-1', visibility: 'PUBLIC', visibilityUserIds: [] },
      }),
    },
    post: {
      findUnique: jest.fn<any>().mockResolvedValue({
        type: 'POST',
        author: { displayName: 'Post Author', username: 'postauthor' },
      }),
      findFirst: jest.fn<any>().mockResolvedValue({
        authorId: 'author-1',
        visibility: 'PUBLIC',
        visibilityUserIds: [],
      }),
    },
  };
  return {
    ...base,
    ...overrides,
    user: { ...base.user, ...(overrides['user'] ?? {}) },
    post: { ...base.post, ...(overrides['post'] ?? {}) },
    postComment: { ...base.postComment, ...(overrides['postComment'] ?? {}) },
  } as unknown as PrismaClient;
}

function makeCommentReactionService(overrides: Record<string, any> = {}) {
  return {
    addReaction: jest.fn<any>().mockResolvedValue({ id: 'reaction-1', emoji: '👍' }),
    removeReaction: jest.fn<any>().mockResolvedValue(true),
    getCommentReactions: jest.fn<any>().mockResolvedValue([]),
    createUpdateEvent: jest.fn<any>().mockResolvedValue({
      commentId: COMMENT_ID,
      postId: POST_ID,
      userId: USER_ID,
      emoji: '👍',
      action: 'add',
    }),
    ...overrides,
  };
}

function makeNotificationService() {
  return {
    createCommentReactionNotification: jest.fn<any>().mockResolvedValue(undefined),
  };
}

function makeIo() {
  const emit = jest.fn<any>();
  /**
   * `except` depuis #20236 : l'activité d'un commentaire retire les rooms
   * personnelles séparées de l'acteur et de l'auteur.
   *
   * **Et le double est CHAÎNABLE depuis #23833**, parce que le contrat réel
   * l'est : `io.to(a).to(b).except(c).emit()`. Un double dont `to` rend un
   * objet SANS `.to` fait lever la chaîne au deuxième maillon — et ce `throw`
   * est avalé par le `try` du handler, qui rend alors une réponse d'ERREUR. Le
   * symptôme n'est donc pas « la mauvaise room » mais « la mauvaise réponse »,
   * et les deux témoins qui assertaient `io.to` avec la room du post seraient
   * restés VERTS, puisque le premier maillon, lui, est bien appelé.
   *
   * `_rooms` accumule TOUTES les adresses de la chaîne — c'est la seule façon
   * d'asserter l'audience d'une émission qui en compose plusieurs.
   */
  const rooms: string[] = [];
  const excepted: string[] = [];
  const chain = (): any => ({
    to: jest.fn<any>((room: string) => { rooms.push(room); return chain(); }),
    except: jest.fn<any>((r: string | string[]) => { excepted.push(...(Array.isArray(r) ? r : [r])); return chain(); }),
    emit,
  });
  const to = jest.fn<any>((room: string) => { rooms.push(room); return chain(); });
  return { to, _emit: emit, _rooms: rooms, _excepted: excepted };
}

function makeConnectedUsers() {
  const users = new Map<string, any>();
  users.set(USER_ID, {
    id: USER_ID,
    socketId: SOCKET_ID,
    isAnonymous: false,
    language: 'fr',
  });
  return users;
}

function makeSocketToUser() {
  const m = new Map<string, string>();
  m.set(SOCKET_ID, USER_ID);
  return m;
}

function buildHandler(overrides: Record<string, any> = {}) {
  const notificationService = overrides.notificationService ?? makeNotificationService();
  const commentReactionService = makeCommentReactionService(overrides.commentReactionService);
  const prisma = makePrisma(overrides.prisma);
  const io = makeIo();
  const connectedUsers = overrides.connectedUsers ?? makeConnectedUsers();
  const socketToUser = overrides.socketToUser ?? makeSocketToUser();

  const handler = new CommentReactionHandler({
    io: io as any,
    prisma,
    notificationService: notificationService as any,
    commentReactionService: commentReactionService as any,
    connectedUsers,
    socketToUser,
  });

  return { handler, prisma, commentReactionService, notificationService, io, connectedUsers, socketToUser };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('CommentReactionHandler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    rateLimiterMockObj.checkLimit.mockReset();
    rateLimiterMockObj.checkLimit.mockResolvedValue(true);
    (validateSocketEvent as jest.Mock<any>).mockImplementation((_schema: unknown, data: unknown) => ({
      success: true,
      data,
    }));
  });

  // ── handleAddReaction ────────────────────────────────────────────────────

  describe('handleAddReaction', () => {
    it('returns error when socket is unauthenticated', async () => {
      const { handler } = buildHandler({ socketToUser: new Map() });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns error when schema validation fails', async () => {
      (validateSocketEvent as jest.Mock<any>).mockReturnValueOnce({ success: false, error: 'emoji is required' });
      const { handler } = buildHandler();
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '' }, callback);

      expect(callback).toHaveBeenCalledWith({ success: false, error: 'emoji is required' });
    });

    it('returns error for anonymous users (comments require registered users)', async () => {
      const anonymousUsers = new Map<string, any>();
      anonymousUsers.set(USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: true, language: 'fr' });
      const { handler } = buildHandler({ connectedUsers: anonymousUsers });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Only registered users can react' }));
    });

    it('returns error when rate limit is exceeded', async () => {
      rateLimiterMockObj.checkLimit.mockResolvedValueOnce(false);
      const { handler } = buildHandler();
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Rate limit exceeded' }));
    });

    it('returns error when addReaction returns null', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>().mockResolvedValue(null),
          createUpdateEvent: jest.fn<any>().mockResolvedValue({}),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to add reaction' }));
    });

    it('calls callback with success and broadcasts updateEvent on happy path', async () => {
      const updateEvent = { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍', action: 'add' };
      const { handler, io } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>().mockResolvedValue({ id: 'r1', emoji: '👍' }),
          createUpdateEvent: jest.fn<any>().mockResolvedValue(updateEvent),
          getCommentReactions: jest.fn<any>().mockResolvedValue([]),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith({ success: true, data: updateEvent });
      expect(io.to).toHaveBeenCalledWith(`post:${POST_ID}`);
    });

    it('ACK payload matches broadcast payload (updateEvent contract)', async () => {
      const updateEvent = { commentId: COMMENT_ID, postId: POST_ID, emoji: '🎉', action: 'add', aggregation: {} };
      const { handler, io } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>().mockResolvedValue({ id: 'r2', emoji: '🎉' }),
          createUpdateEvent: jest.fn<any>().mockResolvedValue(updateEvent),
          getCommentReactions: jest.fn<any>().mockResolvedValue([]),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '🎉' }, callback);

      const [ackArg] = (callback as jest.Mock<any>).mock.calls[0] as [{ data: unknown }];
      const broadcastEmit = io.to.mock.results[0].value.emit;
      const [, broadcastPayload] = (broadcastEmit as jest.Mock<any>).mock.calls[0] as [string, unknown];
      expect(ackArg.data).toEqual(broadcastPayload);
    });

    it('calls createUpdateEvent with correct arguments', async () => {
      const { handler, commentReactionService } = buildHandler();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '❤️' }, jest.fn());

      expect(commentReactionService.createUpdateEvent).toHaveBeenCalledWith(
        COMMENT_ID,
        '❤️',
        'add',
        USER_ID,
        POST_ID
      );
    });

    it('returns error on service exception (Error instance)', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>().mockRejectedValue(new Error('db timeout')),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'db timeout' }));
    });

    it('returns generic error message when thrown value is not an Error instance', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>().mockRejectedValue('plain string'),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to add reaction' }));
    });

    it('does not throw when no callback provided', async () => {
      const { handler } = buildHandler();

      await expect(handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' })).resolves.toBeUndefined();
    });

    it('swallows notification rejection without propagating to caller', async () => {
      const failingNotificationService = {
        createCommentReactionNotification: jest.fn<any>().mockRejectedValue(new Error('push service down')),
      };
      const { handler } = buildHandler({ notificationService: failingNotificationService });
      const callback = jest.fn<any>();

      await expect(handler.handleAddReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback)).resolves.toBeUndefined();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  // ── handleRemoveReaction ─────────────────────────────────────────────────

  describe('handleRemoveReaction', () => {
    it('returns error when socket is unauthenticated', async () => {
      const { handler } = buildHandler({ socketToUser: new Map() });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns schema error when validation fails', async () => {
      (validateSocketEvent as jest.Mock<any>).mockReturnValueOnce({ success: false, error: 'commentId required' });
      const { handler } = buildHandler();
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: '', postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith({ success: false, error: 'commentId required' });
    });

    it('returns error for anonymous users', async () => {
      const anonymousUsers = new Map<string, any>();
      anonymousUsers.set(USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: true });
      const { handler } = buildHandler({ connectedUsers: anonymousUsers });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Only registered users can react' }));
    });

    it('is idempotent when removeReaction returns false (reaction already absent)', async () => {
      // Already gone (concurrent removal / retry / double-tap un-like) — reply
      // success so the client doesn't roll its optimistic un-like back.
      const { handler } = buildHandler({
        commentReactionService: {
          removeReaction: jest.fn<any>().mockResolvedValue(false),
          createUpdateEvent: jest.fn<any>().mockResolvedValue({}),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith({ success: true });
    });

    it('broadcasts removal and calls callback with updateEvent on happy path', async () => {
      const updateEvent = { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍', action: 'remove' };
      const { handler, io } = buildHandler({
        commentReactionService: {
          removeReaction: jest.fn<any>().mockResolvedValue(true),
          createUpdateEvent: jest.fn<any>().mockResolvedValue(updateEvent),
          addReaction: jest.fn<any>(),
          getCommentReactions: jest.fn<any>().mockResolvedValue([]),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith({ success: true, data: updateEvent });
      expect(io.to).toHaveBeenCalledWith(`post:${POST_ID}`);
    });

    it('calls createUpdateEvent with remove action', async () => {
      const { handler, commentReactionService } = buildHandler();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '❤️' }, jest.fn());

      expect(commentReactionService.createUpdateEvent).toHaveBeenCalledWith(
        COMMENT_ID,
        '❤️',
        'remove',
        USER_ID,
        POST_ID
      );
    });

    it('returns error on service exception (Error instance)', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          removeReaction: jest.fn<any>().mockRejectedValue(new Error('remove failed')),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'remove failed' }));
    });

    it('returns generic error when thrown value is not an Error instance', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          removeReaction: jest.fn<any>().mockRejectedValue(42),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to remove reaction' }));
    });

    it('does not throw when no callback provided on error', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          removeReaction: jest.fn<any>().mockRejectedValue(new Error('boom')),
          createUpdateEvent: jest.fn<any>(),
        },
      });

      await expect(handler.handleRemoveReaction(makeSocket(), { commentId: COMMENT_ID, postId: POST_ID, emoji: '👍' })).resolves.toBeUndefined();
    });
  });

  // ── handleRequestSync ────────────────────────────────────────────────────

  describe('handleRequestSync', () => {
    it('returns error when socket is unauthenticated', async () => {
      const { handler } = buildHandler({ socketToUser: new Map() });
      const callback = jest.fn<any>();

      await handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns success with reaction list on happy path', async () => {
      const reactions = [{ emoji: '👍', count: 3, userReacted: true }];
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>(),
          removeReaction: jest.fn<any>(),
          getCommentReactions: jest.fn<any>().mockResolvedValue(reactions),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID }, callback);

      expect(callback).toHaveBeenCalledWith({ success: true, data: reactions });
    });

    it('calls getCommentReactions with commentId and current userId', async () => {
      const { handler, commentReactionService } = buildHandler();

      await handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID }, jest.fn());

      expect(commentReactionService.getCommentReactions).toHaveBeenCalledWith(
        expect.objectContaining({ commentId: COMMENT_ID, currentUserId: USER_ID })
      );
    });

    it('returns error on service exception', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>(),
          removeReaction: jest.fn<any>(),
          getCommentReactions: jest.fn<any>().mockRejectedValue(new Error('sync failed')),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'sync failed' }));
    });

    it('returns generic error when thrown value is not an Error instance', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>(),
          removeReaction: jest.fn<any>(),
          getCommentReactions: jest.fn<any>().mockRejectedValue('plain string'),
          createUpdateEvent: jest.fn<any>(),
        },
      });
      const callback = jest.fn<any>();

      await handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID }, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to sync reactions' }));
    });

    it('does not throw when no callback provided on error', async () => {
      const { handler } = buildHandler({
        commentReactionService: {
          addReaction: jest.fn<any>(),
          removeReaction: jest.fn<any>(),
          getCommentReactions: jest.fn<any>().mockRejectedValue(new Error('boom')),
          createUpdateEvent: jest.fn<any>(),
        },
      });

      await expect(handler.handleRequestSync(makeSocket(), { commentId: COMMENT_ID })).resolves.toBeUndefined();
    });
  });

  describe('quota de synchronisation séparé (#18100)', () => {
    it('resynchroniser quarante commentaires ne refuse pas la réaction suivante', async () => {
      const counts = new Map<string, number>();
      rateLimiterMockObj.checkLimit.mockImplementation((...args: unknown[]) => {
        const [userId, config] = args as [string, { maxRequests: number; keyPrefix?: string }];
        const key = `${config.keyPrefix}:${userId}`;
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        return Promise.resolve(count <= config.maxRequests);
      });
      const { handler, commentReactionService } = buildHandler();
      const socket = makeSocket();
      for (const index of Array.from({ length: 40 }, (_, i) => i)) {
        await handler.handleRequestSync(socket, { commentId: `comment-${index}` });
      }
      const callback = jest.fn<any>();

      await handler.handleAddReaction(socket, { commentId: COMMENT_ID, postId: POST_ID, emoji: '❤️' }, callback);

      expect(callback).not.toHaveBeenCalledWith(expect.objectContaining({ error: 'Rate limit exceeded' }));
      expect(commentReactionService.addReaction).toHaveBeenCalledTimes(1);
    });
  });
});

