/**
 * #26215 — les gestes sur un message désigné par son seul identifiant : réagir, épingler, masquer, ouvrir, signaler,
 * joindre. Même loi que `message-id-text-26215.test.ts` ; l'inventaire des portes : `message-id-doors-26215.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { FastifyRequest } from 'fastify';
import { CONV, FLOORED, MESSAGE, READER, USER, at, authenticate, database, expectHiddenAnswersAsUnknown, hidden, type Door, type Row, type World } from '../helpers/hidden-message-world';

jest.mock('../../utils/conversation-id-cache', () => ({ resolveConversationId: jest.fn(async (_p: unknown, id: string) => id) }));
jest.mock('../../middleware/auth', () => ({
  ...(jest.requireActual('../../middleware/auth') as Record<string, unknown>),
  createUnifiedAuthMiddleware: () => (request: FastifyRequest) => authenticate(request),
}));
jest.mock('../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: jest.fn(async () => true),
}));

import reactionRoutes from '../../routes/reactions';
import userDeletionsRoutes from '../../routes/user-deletions';
import { registerUploadRoutes } from '../../routes/attachments/upload';
import { registerMessageAfterReadRoutes } from '../../routes/conversations/messages-after-read';
import { registerMessagePinRoutes } from '../../routes/conversations/messages-pin';
import { registerMessageViewOnceRoutes } from '../../routes/conversations/messages-view-once';
import { verifierCible } from '../../routes/reports/target';
import { ReactionHandler } from '../../socketio/handlers/ReactionHandler';
import { resolveParticipantFromMessage } from '../../socketio/utils/participant-resolver';

const pins: Door['register'] = (app, prisma) => registerMessagePinRoutes(app, prisma, authenticate as never, authenticate as never);
const deletions: Door['register'] = (app) => userDeletionsRoutes(app, {} as never);

const GESTURE_DOORS: readonly Door[] = [
  { name: 'réagir', register: reactionRoutes, request: { method: 'POST', url: '/reactions', payload: { messageId: MESSAGE, emoji: '👍' } } },
  { name: 'retirer une réaction', register: reactionRoutes, request: { method: 'DELETE', url: `/reactions/${MESSAGE}/${encodeURIComponent('👍')}` } },
  { name: 'lire les réactions', register: reactionRoutes, request: { method: 'GET', url: `/reactions/${MESSAGE}` } },
  { name: 'épingler', register: pins, request: { method: 'PUT', url: `${at}/pin` } },
  { name: 'dépingler', register: pins, request: { method: 'DELETE', url: `${at}/pin` } },
  { name: 'masquer pour soi', register: deletions, request: { method: 'DELETE', url: `/api/v1/messages/${MESSAGE}/delete-for-me` } },
  { name: 'masquer un lot pour soi', register: deletions, request: { method: 'DELETE', url: '/api/v1/messages/bulk/delete-for-me', payload: { messageIds: [MESSAGE] } } },
  { name: 'ouvrir une vue unique', register: (app, prisma) => registerMessageViewOnceRoutes(app, prisma, authenticate as never), request: { method: 'POST', url: `${at}/consume` }, message: { isViewOnce: true } },
  { name: 'consommer après lecture', register: (app, prisma) => registerMessageAfterReadRoutes(app, prisma, authenticate), request: { method: 'POST', url: `/conversations/${CONV}/messages/after-read/consume`, payload: { messageIds: [MESSAGE] } }, message: { effectFlags: 9 } },
  { name: 'joindre un texte', register: (app, prisma) => registerUploadRoutes(app, authenticate as never, prisma, {} as never), request: { method: 'POST', url: '/attachments/upload-text', payload: { content: 'note', messageId: MESSAGE } } },
];


describe('un message caché répond comme un message inconnu — geste (#26215)', () => {
  it.each(GESTURE_DOORS.map((door) => [door.name, door] as const))('%s', (_name, door) => expectHiddenAnswersAsUnknown(door));
});

describe('les autres portes (#26215)', () => {
  const target = (world: World) => verifierCible({ prisma: database(world).prisma, signalant: { userId: USER }, type: 'message', entityId: MESSAGE });

  it('signaler : un message caché est introuvable', async () => {
    expect(await target({ reader: FLOORED, message: hidden() })).toEqual(await target({ reader: FLOORED, message: null }));
    expect(await target({ reader: {}, message: hidden() })).not.toEqual(await target({ reader: {}, message: null }));
  });

  it.each(['add', 'remove', 'sync'] as const)('socket, réaction %s : la réponse d’un message inconnu', async (gesture) => {
    const answer = async (world: World) => {
      const { prisma, writes } = database(world);
      const reactionService = { addReaction: jest.fn(async () => null), removeReaction: jest.fn(async () => false), getMessageReactions: jest.fn(async () => ({ messageId: MESSAGE, reactions: [], totalCount: 0, userReactions: [] })) };
      const socket: any = { id: 's1', emit: jest.fn(), to: () => ({ emit: jest.fn() }) };
      const handler = new ReactionHandler({ io: { to: () => ({ emit: jest.fn() }) }, prisma, reactionService, connectedUsers: new Map([[USER, { id: USER, userId: USER, isAnonymous: false }]]), socketToUser: new Map([['s1', USER]]) } as never);
      const ack = jest.fn();
      if (gesture === 'sync') await handler.handleReactionSync(socket, MESSAGE, ack as never);
      else await handler[gesture === 'add' ? 'handleReactionAdd' : 'handleReactionRemove'](socket, { messageId: MESSAGE, emoji: '👍' }, ack as never);
      return { ack: ack.mock.calls, writes, served: Object.values(reactionService).reduce((sum, spy) => sum + spy.mock.calls.length, 0) };
    };
    const below = await answer({ reader: FLOORED, message: hidden() });
    expect(below).toEqual(await answer({ reader: FLOORED, message: null }));
    expect(below.served).toBe(0);
    expect((await answer({ reader: {}, message: hidden() })).served).toBeGreaterThan(0);
  });

  it('socket, réaction à une pièce : personne n’est résolu', async () => {
    const resolve = (reader: Row) => resolveParticipantFromMessage({ prisma: database({ reader, message: hidden() }).prisma, userIdOrToken: USER, messageId: MESSAGE, connectedUsers: new Map([[USER, { id: USER, userId: USER, isAnonymous: false } as never]]) });
    expect(await resolve(FLOORED)).toBeNull();
    expect(await resolve({})).toMatchObject({ participantId: READER });
  });
});
