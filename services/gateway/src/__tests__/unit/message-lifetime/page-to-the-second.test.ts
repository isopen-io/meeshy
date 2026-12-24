/**
 * #26334 — réglé sur UNE minute, un message quitte la page à la seconde dite,
 * sans attendre le balayage qui l'annoncera. Par la vraie route, dans chacune de
 * ses vues ; seule l'horloge est simulée, et la clause est ÉVALUÉE.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyRequest } from 'fastify';

const CONV_ID = '507f1f77bcf86cd799439011';

jest.mock('../../../utils/conversation-id-cache', () => ({ resolveConversationId: async () => CONV_ID }));
jest.mock('../../../routes/conversations/utils/access-control', () =>
  (jest.requireActual('../../helpers/acces-conversation-double') as typeof import('../../helpers/acces-conversation-double')).doubleAccesConversation(
    jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>,
    async () => true));

import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { lifetimeAtSend } from '../../../services/messaging/messageLifetime';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const ME = '507f1f77bcf86cd799439022';
const SENDER = '507f1f77bcf86cd7994390a1';
const PARENT_ID = '507f1f77bcf86cd799439100';
const MESSAGE_ID = '507f1f77bcf86cd799439101';
const SENT = new Date('2026-12-24T10:00:00.000Z');
const EVERYTHING_BUT_THE_DATE = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
] as const;

const after = (ms: number) => jest.setSystemTime(new Date(SENT.getTime() + ms));

/** Une photo légendée, épinglée, écrite en réponse : elle est dans toutes les vues à la fois. */
async function sentWithOneMinuteToLive(): Promise<MongoDocument> {
  const stamp = await lifetimeAtSend({} as never, {
    conversationId: CONV_ID, senderId: SENDER, now: SENT, conversation: { type: 'group', messageLifetimeSeconds: 60 },
  });
  return {
    id: MESSAGE_ID, conversationId: CONV_ID, senderId: SENDER, content: 'Rendez-vous au phare', originalLanguage: 'fr',
    messageType: 'image', messageSource: 'user', metadata: null, translations: null, replyToId: PARENT_ID,
    createdAt: SENT, updatedAt: SENT, pinnedAt: SENT, deletedAt: null, expiresAt: null, ephemeralDuration: null,
    isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null,
    validatedMentions: null, _count: { attachments: 1 },
    attachments: [{
      id: 'a1', mimeType: 'image/jpeg', fileUrl: '/f/a1.jpg', originalName: 'phare.jpg', fileName: 'a1.jpg', fileSize: 1,
      isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null,
    }],
    sender: { id: SENDER, userId: 'u-awa', displayName: 'Awa', avatar: null, type: 'user', role: 'member', language: 'fr', user: { id: 'u-awa', username: 'awa', displayName: 'Awa' } },
    ...stamp,
  };
}

async function openThread() {
  const rows = [await sentWithOneMinuteToLive()];
  const kept = (args: { where?: MongoDocument; take?: number }) => rows.filter((row) => matchesMongoWhere(row, args.where)).slice(0, args.take);
  const prisma = {
    participant: { findFirst: async () => null, findMany: async () => [] },
    user: { findFirst: async () => null },
    conversationReadCursor: { findMany: async () => [] },
    messageStatusEntry: { findMany: async () => [] },
    message: {
      count: async (args: { where?: MongoDocument }) => kept(args).length,
      findFirst: async (args: { where?: MongoDocument }) => kept(args)[0] ?? null,
      findMany: async (args: { where?: MongoDocument; take?: number }) => kept(args),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  Object.assign(app, { socketIOHandler: { getManager: () => null }, notificationService: null });
  const auth = async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: ME, registeredUser: { id: ME, role: 'USER' } } });
  };
  registerMessagesRoutes(app, prisma as never, {} as never, auth, auth);
  await app.ready();
  return {
    rows,
    close: () => app.close(),
    read: async (query: string) => {
      const response = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages?${query}` });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { data: Array<{ id: string }>; pagination?: { total?: number } };
      return { ids: body.data.map((message) => message.id), total: body.pagination?.total };
    },
  };
}

beforeEach(() => jest.useFakeTimers({ doNotFake: [...EVERYTHING_BUT_THE_DATE], now: SENT }));
afterEach(() => jest.useRealTimers());

describe('GET /conversations/:id/messages, durée d’une minute', () => {
  it.each([
    ['le fil', 'limit=20'],
    ['les médias', 'view=media'],
    ['les médias d’un genre, cherchés', 'view=media&kinds=visual&q=phare'],
    ['les épinglés', 'view=pinned'],
    ['les réponses d’un message', `view=thread&parentId=${PARENT_ID}`],
    ['la recherche', 'view=search&q=phare'],
    ['autour du message', `around=${MESSAGE_ID}`],
  ])('%s : servi à 59,999 s, plus à 60 s', async (_view, query) => {
    const thread = await openThread();
    after(59_999);
    expect((await thread.read(query)).ids).toEqual([MESSAGE_ID]);
    after(60_000);
    expect((await thread.read(query)).ids).toEqual([]);
    expect(thread.rows[0]).toMatchObject({ deletedAt: null, content: 'Rendez-vous au phare' });
    await thread.close();
  });

  it.each(['limit=20', 'view=media', 'view=pinned'])('%s : le total ne le compte plus', async (query) => {
    const thread = await openThread();
    after(59_999);
    expect((await thread.read(query)).total).toBe(1);
    after(60_000);
    expect((await thread.read(query)).total).toBe(0);
    await thread.close();
  });
});
