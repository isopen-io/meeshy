/**
 * Les doubles du handler de réactions de commentaire, partagés par ses deux
 * suites (#23851) : `CommentReactionHandler.test.ts` (le contrat du handler) et
 * `CommentReactionHandler.audience.test.ts` (QUI reçoit, et qui est refusé).
 * Les `jest.mock` restent dans chaque suite, où `jest` les remonte.
 */
import { jest } from '@jest/globals';
import type { CommentReactionService } from '../../services/CommentReactionService';
export const COMMENT_ID = '507f1f77bcf86cd799439011';
export const POST_ID = '507f1f77bcf86cd799439022';
export const USER_ID = '507f1f77bcf86cd799439033';
export const ANOTHER_USER_ID = '507f1f77bcf86cd799439044';
export const SOCKET_ID = 'socket-abc-123';
export const EMOJI = '👍';

export function createMockSocket() {
  const emitFn = jest.fn();
  const joinFn = jest.fn();
  const leaveFn = jest.fn();
  return {
    id: SOCKET_ID,
    emit: emitFn,
    join: joinFn,
    leave: leaveFn,
  };
}

export function createMockIO() {
  const emitFn = jest.fn();
  /**
   * `except` depuis #20236 : la diffusion d'activité tait les rooms séparées.
   *
   * **Et le double est CHAÎNABLE depuis #23833**, parce que le contrat réel
   * l'est : `io.to(a).to(b).except(c).emit()`. Un double dont `to` rend un
   * objet SANS `.to` fait lever la chaîne au deuxième maillon, et ce `throw`
   * est avalé par le `try` du handler — le symptôme n'est donc pas « la
   * mauvaise room » mais « la mauvaise réponse », et un témoin qui assertait
   * `io.to` avec la room du post serait resté VERT, puisque le premier maillon,
   * lui, est bien appelé.
   *
   * `_rooms` accumule TOUTES les adresses de la chaîne : c'est la seule façon
   * d'asserter l'audience d'une émission qui en compose plusieurs.
   */
  const rooms: string[] = [];
  const excepted: string[] = [];
  const chain = (): any => ({
    to: jest.fn((room: string) => { rooms.push(room); return chain(); }),
    except: jest.fn((r: string | string[]) => { excepted.push(...(Array.isArray(r) ? r : [r])); return chain(); }),
    emit: emitFn,
  });
  const toFn = jest.fn((room: string) => { rooms.push(room); return chain(); });
  return { to: toFn, emit: emitFn, _toEmit: emitFn, _rooms: rooms, _excepted: excepted };
}

export function createMockCommentReactionService(): jest.Mocked<CommentReactionService> {
  return {
    addReaction: jest.fn(),
    removeReaction: jest.fn(),
    getCommentReactions: jest.fn(),
    getEmojiAggregation: jest.fn(),
    getUserReactions: jest.fn(),
    hasUserReacted: jest.fn(),
    deleteCommentReactions: jest.fn(),
    createUpdateEvent: jest.fn(),
    validateAddReactionOptions: jest.fn(),
    validateRemoveReactionOptions: jest.fn(),
  } as unknown as jest.Mocked<CommentReactionService>;
}

export function createMockNotificationService() {
  return {
    createCommentReactionNotification: jest.fn(),
  } as any;
}

export function createMockPrisma(commentAuthorId: string = USER_ID) {
  return {
    postComment: {
      findUnique: jest.fn(),
      // Tranche ACL lue par `loadCommentPostAcl` — le post est résolu DEPUIS
      // le commentaire, le `postId` du payload n'est jamais cru.
      findFirst: jest.fn(),
    },
    post: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    user: { findMany: jest.fn<any>(async ({ where }: any) => (where?.isActive === true ? (where.id?.in ?? []).map((id: string) => ({ id })) : [])), findRaw: jest.fn(async () => []), findUnique: jest.fn<any>().mockResolvedValue(null), findFirst: jest.fn<any>().mockResolvedValue(null) }, // #20236
    friendRequest: { findFirst: jest.fn() },
    communityMember: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    participant: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    _commentAuthorId: commentAuthorId,
  } as any;
}

export function createConnectedUsers(userId: string) {
  const map = new Map();
  map.set(userId, {
    id: userId,
    socketId: SOCKET_ID,
    isAnonymous: false,
    language: 'fr',
    userId,
  });
  return map;
}

export function createSocketToUser(socketId: string, userId: string) {
  const map = new Map();
  map.set(socketId, userId);
  return map;
}

export const sampleUpdateEvent = {
  commentId: COMMENT_ID,
  postId: POST_ID,
  userId: USER_ID,
  emoji: EMOJI,
  action: 'add' as const,
  aggregation: {
    emoji: EMOJI,
    count: 1,
    userIds: [USER_ID],
    hasCurrentUser: true,
  },
  timestamp: new Date(),
};

export const sampleReactionData = {
  id: '507f1f77bcf86cd799439055',
  commentId: COMMENT_ID,
  userId: USER_ID,
  emoji: EMOJI,
  createdAt: new Date(),
  updatedAt: new Date(),
  unchanged: false,
};

