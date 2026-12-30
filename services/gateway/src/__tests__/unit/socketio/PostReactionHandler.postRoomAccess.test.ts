/**
 * #7416 — `post:join` rejuge l'accès APRÈS le `join` : un verdict rendu AVANT
 * l'écriture qui ferme l'accès, suivi d'un join déclenché par cette même
 * écriture, ne doit pas laisser le socket dans la salle.
 *
 * Extrait de `PostReactionHandler.test.ts` (dépassement de son budget de
 * taille hérité) — même patron compact que `PostReactionHandler.throughRepost.test.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PostReactionService', () => ({ PostReactionService: jest.fn() }));
jest.mock('../../../services/notifications/NotificationService', () => ({ NotificationService: jest.fn() }));
jest.mock('../../../validation/socket-event-schemas', () => ({
  SocketPostReactionAddSchema: { safeParse: jest.fn() },
  SocketPostReactionRemoveSchema: { safeParse: jest.fn() },
  SocketPostRoomActionSchema: { safeParse: jest.fn() },
  SocketPostReactionRequestSyncSchema: { safeParse: jest.fn() },
}));
jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn().mockReturnValue({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn<any>().mockResolvedValue(true) },
  });
});

import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { PostReactionHandler } from '../../../socketio/handlers/PostReactionHandler';
import { validateSocketEvent } from '../../../middleware/validation';
import { noBlockUserDelegate } from '../../helpers/separation-double';

const POST_ID = '507f1f77bcf86cd799439022';
const USER_ID = '507f1f77bcf86cd799439033';
const ANOTHER_USER_ID = '507f1f77bcf86cd799439044';
const SOCKET_ID = 'socket-post-room-access';

describe('post:join — rejugement après le join (#7416)', () => {
  it('test_handleJoinPost_accessRevokedDuringJoin_rejudgedAfterJoin_leavesRoom', async () => {
    // #7416 — un verdict rendu AVANT l'écriture qui ferme l'accès, suivi d'un
    // `join` APRÈS le scan d'éviction, laissait le socket dans la salle.
    (validateSocketEvent as jest.Mock).mockReturnValue({ success: true, data: { postId: POST_ID } });
    const mockPrisma = {
      post: { findFirst: jest.fn(), findUnique: jest.fn() },
      postComment: { findFirst: jest.fn() },
      userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
      friendRequest: { findFirst: jest.fn() },
      communityMember: { findMany: jest.fn(), findFirst: jest.fn() },
      participant: { findMany: jest.fn(), findFirst: jest.fn() },
      /* La porte de consommation lit le blocage (#20717) et ferme sur l'échec :
         sans délégué, ce monde refuserait l'accès pour une raison qu'il ne veut
         pas éprouver. Personne n'y est bloqué. */
      user: noBlockUserDelegate(),
    } as any;
    const record = { id: POST_ID, authorId: ANOTHER_USER_ID, visibilityUserIds: [], isQuote: false, repostOfId: null, originalRepostOfId: null };
    mockPrisma.post.findFirst
      .mockResolvedValueOnce({ ...record, visibility: 'PUBLIC' })
      .mockResolvedValue({ ...record, visibility: 'PRIVATE' });

    const handler = new PostReactionHandler({
      io: { to: jest.fn().mockReturnValue({ emit: jest.fn() }) } as any,
      prisma: mockPrisma,
      notificationService: { createPostLikeNotification: jest.fn() } as any,
      postReactionService: {} as any,
      connectedUsers: new Map([[USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', userId: USER_ID }]]) as any,
      socketToUser: new Map([[SOCKET_ID, USER_ID]]),
      socialEvents: { broadcastPostLiked: jest.fn(() => Promise.resolve()), broadcastPostUnliked: jest.fn(() => Promise.resolve()), activitySeparation: jest.fn(() => Promise.resolve([])) } as any,
    });
    const socket = { id: SOCKET_ID, emit: jest.fn(), join: jest.fn(), leave: jest.fn() };
    const callback = jest.fn();

    await handler.handleJoinPost(socket as any, { postId: POST_ID }, callback);

    expect(socket.leave).toHaveBeenCalledWith(ROOMS.post(POST_ID));
    expect(callback).toHaveBeenCalledWith({ success: false, error: 'Post not found' });
  });
});

describe('post:join — l’échéance ferme la salle (#20576)', () => {
  const HOUR = 3_600_000;
  const join = async (post: Record<string, unknown>, mention: { expiredViewAt: Date | null } | null = null) => {
    (validateSocketEvent as jest.Mock).mockReturnValue({ success: true, data: { postId: POST_ID } });
    const record = { id: POST_ID, authorId: ANOTHER_USER_ID, type: 'STORY', visibility: 'PUBLIC', visibilityUserIds: [], isQuote: false, repostOfId: null, originalRepostOfId: null, ...post };
    const handler = new PostReactionHandler({
      io: { to: jest.fn().mockReturnValue({ emit: jest.fn() }) } as any,
      prisma: { post: { findFirst: async () => record }, postMention: { findUnique: async () => mention }, user: noBlockUserDelegate() } as any,
      notificationService: {} as any,
      postReactionService: {} as any,
      connectedUsers: new Map([[USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', userId: USER_ID }]]) as any,
      socketToUser: new Map([[SOCKET_ID, USER_ID]]),
      socialEvents: {} as any,
    });
    const socket = { id: SOCKET_ID, emit: jest.fn(), join: jest.fn(), leave: jest.fn() };
    const callback = jest.fn();
    await handler.handleJoinPost(socket as any, { postId: POST_ID }, callback);
    return { socket, callback };
  };

  it('une story PUBLIC expirée n’admet plus un lecteur', async () => {
    const { socket, callback } = await join({ expiresAt: new Date(Date.now() - HOUR) });
    expect(socket.join).not.toHaveBeenCalled();
    expect(callback).toHaveBeenCalledWith({ success: false, error: 'Post not found' });
  });

  it.each([
    ['vivante', { expiresAt: new Date(Date.now() + HOUR) }, null],
    ['expirée, à son auteur', { expiresAt: new Date(Date.now() - HOUR), authorId: USER_ID }, null],
    ['expirée, à un nommé dans sa fenêtre', { expiresAt: new Date(Date.now() - HOUR) }, { expiredViewAt: null }],
  ])('une story %s reste ouverte', async (_cas, post, mention) => {
    const { socket, callback } = await join(post, mention);
    expect(socket.join).toHaveBeenCalledWith(ROOMS.post(POST_ID));
    expect(callback).toHaveBeenCalledWith({ success: true });
  });
});
