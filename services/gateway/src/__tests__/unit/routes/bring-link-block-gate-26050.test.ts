/**
 * #26050 — la porte du blocage laisse passer la bulle d'un Bring accepté, sur REST et sur les deux événements socket : un
 * refus dirait « cette personne t'a bloqué ». Tout autre message reste refusé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

const mockCache: { store: unknown } = { store: null };
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as Record<string, unknown>),
  getCacheStore: () => mockCache.store,
}));

import { registerSendMessageRoute } from '../../../routes/conversations/messages-send';
import { rememberLinkable } from '../../../services/bring/bringSendLink';
import { MessageHandler } from '../../../socketio/handlers/MessageHandler';
import { memCache } from '../../helpers/bring-world';

const SENDER = '507f1f77bcf86cd799439001';
const OTHER = '507f1f77bcf86cd799439002';
const CONV = '507f1f77bcf86cd7994390aa';
const BRING = '0123456789abcdef01234567';
const body = { content: 'Appelle-moi', clientMessageId: 'cid_11111111-1111-4111-8111-111111111111' };

async function blockedPair() {
  const cache = memCache();
  mockCache.store = cache;
  await rememberLinkable(cache, { bringId: BRING, fromUserId: SENDER, toUserId: OTHER, unheard: true });
  return {
    conversation: {
      findUnique: async () => ({ id: CONV, identifier: 'dm', type: 'direct', participants: [{ id: 'p1', userId: SENDER }, { id: 'p2', userId: OTHER }] }),
      findFirst: async () => ({ id: CONV }),
    },
    participant: { findFirst: async () => ({ id: 'p1', userId: SENDER, isActive: true }), findUnique: async () => ({ id: 'p1', userId: SENDER, isActive: true }), findMany: async () => [{ id: 'p1', userId: SENDER }, { id: 'p2', userId: OTHER }] },
    user: { findFirst: async () => ({ id: OTHER }), findUnique: async () => null },
    messageAttachment: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, uploadedBy: SENDER })) },
  } as never;
}

/** `handleMessage` répond un échec neutre : seul compte qu'il ait été appelé, donc que la porte se soit ouverte. */
const stopThere = () => jest.fn(async () => ({ success: false, error: 'stop', data: null }));

async function rest(payload: Record<string, unknown>) {
  const handleMessage = stopThere();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const auth = async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: SENDER, registeredUser: { id: SENDER }, hasFullAccess: true };
  };
  registerSendMessageRoute(app as never, await blockedPair(), auth as never, () => ({ handleMessage }) as never, null as never);
  const response = await app.inject({ method: 'POST', url: `/conversations/${CONV}/messages`, payload: { ...body, ...payload } });
  await app.close();
  return { opened: handleMessage.mock.calls.length > 0, request: (handleMessage.mock.calls as unknown[][])[0]?.[0], code: response.json().code };
}

const socketSend = (event: 'handleMessageSend' | 'handleMessageSendWithAttachments', extra: Record<string, unknown>) => async (payload: Record<string, unknown>) => {
  const handleMessage = stopThere();
  const prisma = await blockedPair();
  const handler = new MessageHandler({
    io: {}, prisma, messagingService: { handleMessage }, translationService: {}, statusService: { updateLastSeen: () => undefined }, notificationService: {},
    connectedUsers: new Map([[SENDER, { id: SENDER, userId: SENDER, isAnonymous: false, language: 'fr' }]]), socketToUser: new Map([['s1', SENDER]]),
    stats: { messages_processed: 0, errors: 0 },
    attachmentService: { getAttachmentsByIds: async (ids: string[]) => ids.map((id) => ({ id, uploadedBy: SENDER, mimeType: 'image/png' })) }, readStatusService: {}, privacyPreferencesService: {},
  } as never);
  const answers: unknown[] = [];
  await handler[event]({ id: 's1', emit: () => true, userId: SENDER } as never, { conversationId: CONV, ...body, ...extra, ...payload } as never, ((answer: unknown) => { answers.push(answer); }) as never);
  return { opened: handleMessage.mock.calls.length > 0, request: (handleMessage.mock.calls as unknown[][])[0]?.[0], code: JSON.stringify(answers) };
};

describe.each([
  ['REST', rest],
  ['message:send', socketSend('handleMessageSend', {})],
  ['message:send-with-attachments', socketSend('handleMessageSendWithAttachments', { attachmentIds: ['507f1f77bcf86cd799439033'] })],
] as const)('%s', (_name, send) => {
  it('laisse passer la bulle de départ, le Bring nommé avec elle', async () => {
    const { opened, request } = await send({ bringSent: BRING });
    expect(opened).toBe(true);
    expect(request).toMatchObject({ bringSent: BRING });
  });

  it.each([['ordinaire', {}], ['qui nomme un Bring inconnu', { bringSent: 'f'.repeat(24) }], ['qui dit répondre', { bringReplyTo: BRING }]])('refuse un message %s', async (_case, payload) => {
    const { opened, code } = await send(payload);
    expect(opened).toBe(false);
    expect(code).toContain('USER_BLOCKED');
  });
});
