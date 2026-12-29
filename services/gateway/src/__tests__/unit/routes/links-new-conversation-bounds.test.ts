/**
 * Une conversation qui naît avec son lien suit les règles de `POST /conversations` : même
 * nombre de membres à la création, mêmes titre et description nettoyés.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../services/messaging/messageRequests'),
  decideOpenings: async () => new Map(),
}));
jest.mock('../../../routes/links/utils/link-helpers', () => ({
  ...jest.requireActual<object>('../../../routes/links/utils/link-helpers'),
  generateUniqueShareLinkId: async () => 'mshy_neuf',
  ensureUniqueShareLinkIdentifier: async () => 'mshy_neuf',
}));
jest.mock('../../../services/EncryptionService', () => ({
  getEncryptionService: async () => ({ activationKeyId: async () => 'server-key' }),
}));

import { ConversationSchemas } from '@meeshy/shared/utils/validation-conversation';
import { createLinkBodySchema, createLinkSchema } from '../../../routes/links/types';
import { mintConversationShareLink } from '../../../routes/links/utils/share-link-mint';

const CREATOR = '507f1f77bcf86cd799439011';
const members = (count: number) => Array.from({ length: count }, (_, index) => index.toString(16).padStart(24, '0'));

const byLink = (count: number) => ({ newConversation: { title: 'Neuve', memberIds: members(count) } });

const answeredByTheDoor = async (payload: object) => {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.post('/links', { schema: { body: createLinkBodySchema } }, async () => ({ success: true }));
  const { statusCode } = await app.inject({ method: 'POST', url: '/links', payload });
  await app.close();
  return statusCode;
};

/** Ce que la création écrit, tel que Prisma le reçoit. */
const writtenConversation = async (newConversation: { readonly title: string; readonly description?: string }) => {
  const create = jest.fn(async ({ data }: { readonly data: Record<string, unknown> }) => ({ id: '507f1f77bcf86cd799439033', ...data }));
  const reply = { status: () => reply, code: () => reply, send: () => reply };
  await mintConversationShareLink({
    prisma: {
      conversation: { create },
      conversationShareLink: { create: async ({ data }: { readonly data: object }) => ({ id: 'lien', ...data }) },
      participant: { findMany: async () => [] },
      user: { findUnique: async () => ({ displayName: 'Ana', username: 'ana', systemLanguage: 'fr' }), findMany: async () => [] },
    } as never,
    reply: reply as never,
    log: { error: () => undefined } as never,
    notificationService: undefined,
    socketIOHandler: undefined,
    userId: CREATOR,
    userRole: 'USER',
    input: { newConversation } as never,
  });
  return create.mock.calls[0][0].data;
};

describe('une conversation créée avec son lien', () => {
  it('accepte autant de membres que POST /conversations, et pas un de plus', async () => {
    const asGroup = (count: number) => ConversationSchemas.create.safeParse({ type: 'group', title: 'Neuve', participantIds: members(count) }).success;

    expect([250, 251].map(asGroup)).toEqual([true, false]);
    expect([250, 251].map((count) => createLinkSchema.safeParse(byLink(count)).success)).toEqual([true, false]);
    expect(await Promise.all([250, 251].map((count) => answeredByTheDoor(byLink(count))))).toEqual([200, 400]);
  });

  it('range un titre et une description sans balisage', async () => {
    const written = await writtenConversation({ title: '<b onclick="x()">Rando</b> du dimanche', description: 'Départ <img src=x onerror=x()>8 h' });

    expect(written).toMatchObject({ title: 'Rando du dimanche', description: 'Départ 8 h' });
  });

  it('sans description, n’en invente pas', async () => {
    expect(await writtenConversation({ title: 'Rando' })).toMatchObject({ title: 'Rando', description: null });
  });
});
