/**
 * @jest-environment node
 *
 * #26466 — la citation d'un envoi REST se juge UNE fois, dans `MessagingService.handleMessage`, comme au socket.
 * La route la jugeait avant lui : deux lectures par réponse, et un rejeu refusé quand le message cité avait disparu
 * depuis, alors que le premier envoi était bien parti.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { registerSendMessageRoute } from '../../../../routes/conversations/messages-send';
import { MessagingService } from '../../../../services/MessagingService';
import { resetParticipantLookupCache } from '../../../../utils/participant-lookup-cache';
import { OPEN_HISTORY_READER } from '../../../helpers/open-history-reader';

const CONV = '507f1f77bcf86cd799439022';
const OTHER_CONV = '507f1f77bcf86cd799439023';
const PARTICIPANT = '507f1f77bcf86cd799439099';
const CITED = '507f1f77bcf86cd799439020';
const ELSEWHERE = '507f1f77bcf86cd799439021';
const PIECE_ELSEWHERE = '507f1f77bcf86cd799439031';
const SENT = '507f1f77bcf86cd799439098';
const CLIENT_ID = 'cid_0f8fad5b-d9cb-469f-a165-70867728950e';

const sender = { id: PARTICIPANT, displayName: 'A', avatar: null, type: 'anonymous', userId: null, user: null };
const sentRow = {
  id: SENT, conversationId: CONV, senderId: PARTICIPANT, content: 'celle-là', originalLanguage: 'fr', messageType: 'text',
  clientMessageId: CLIENT_ID, createdAt: new Date(), updatedAt: new Date(), deletedAt: null, metadata: null,
  translations: { en: { text: 'that one' } }, encryptedContent: null, encryptionMode: null, isEncrypted: false, sender,
};

const makePrisma = (already: typeof sentRow | null) => ({
  conversation: {
    findUnique: jest.fn(async () => ({ id: CONV, type: 'group', isActive: true })),
    findFirst: jest.fn(async () => ({ id: CONV, identifier: 'c', type: 'group', isActive: true })),
  },
  participant: {
    findUnique: jest.fn(async () => ({ ...OPEN_HISTORY_READER, id: PARTICIPANT, conversationId: CONV, isActive: true, type: 'anonymous', userId: null })),
    findFirst: jest.fn(async () => ({ ...OPEN_HISTORY_READER, id: PARTICIPANT, conversationId: CONV, isActive: true })),
    findMany: jest.fn(async () => []),
  },
  message: {
    findFirst: jest.fn(async () => already),
    findMany: jest.fn(async () => []),
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
      if (where.id === CITED) return { id: CITED, conversationId: CONV, createdAt: new Date(), deletedAt: null, messageType: 'audio', metadata: null };
      if (where.id === ELSEWHERE) return { id: ELSEWHERE, conversationId: OTHER_CONV, createdAt: new Date(), deletedAt: null, messageType: 'text', metadata: null };
      return null;
    }),
  },
  messageAttachment: {
    findMany: jest.fn(async () => []),
    findUnique: jest.fn(async () => ({ id: PIECE_ELSEWHERE, messageId: ELSEWHERE, mimeType: 'image/jpeg' })),
  },
});

async function fakeAuth(request: FastifyRequest): Promise<void> {
  (request as unknown as { authContext: unknown }).authContext = { isAuthenticated: true, isAnonymous: true, participantId: PARTICIPANT };
}

describe('POST /conversations/:id/messages — la citation se juge une fois (#26466)', () => {
  let app: FastifyInstance | undefined;

  beforeEach(() => resetParticipantLookupCache());
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const post = async (prisma: ReturnType<typeof makePrisma>, payload: Record<string, unknown>) => {
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    const service = new MessagingService(
      prisma as unknown as PrismaClient,
      { handleNewMessage: jest.fn(async () => undefined) } as never,
      { createMentionNotificationsBatch: jest.fn(async () => 0) } as never
    );
    registerSendMessageRoute(app as never, prisma as never, fakeAuth as never, () => service as never, null as never);
    await app.ready();
    return app.inject({ method: 'POST', url: `/conversations/${CONV}/messages`, payload: { content: 'celle-là', originalLanguage: 'fr', ...payload } });
  };
  const readsOf = (prisma: ReturnType<typeof makePrisma>, id: string) =>
    prisma.message.findUnique.mock.calls.filter(([args]) => args.where.id === id).length;

  it.each([
    ['un message d’une autre conversation', { replyToId: ELSEWHERE }, ELSEWHERE, 'Le message cité n’appartient pas à cette conversation'],
    ['une pièce qui n’est pas au message cité', { replyToId: CITED, attachmentReplyTo: { attachmentId: PIECE_ELSEWHERE } }, CITED, 'La pièce jointe citée n’appartient pas au message cité'],
    ['une pièce sans le message qui la porte', { attachmentReplyTo: { attachmentId: PIECE_ELSEWHERE } }, null, 'Citer une pièce jointe exige de citer le message qui la porte'],
  ])('refuse %s : 400, même phrase, une seule lecture', async (_name, payload, cited, reason) => {
    const prisma = makePrisma(null);

    const response = await post(prisma, payload);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ success: false, error: reason, message: reason });
    if (cited) expect(readsOf(prisma, cited)).toBe(1);
  });

  it('un rejeu rend le message déjà envoyé, même si le message cité a disparu depuis', async () => {
    const response = await post(makePrisma(sentRow), { clientMessageId: CLIENT_ID, replyToId: '507f1f77bcf86cd799439077' });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ id: SENT, content: 'celle-là' });
  });

  it.each([
    ['du message cité', { replyToId: CITED }],
    ['de la story citée', { storyReplyToId: CITED }],
  ])('une lecture %s en panne n’est pas un refus : l’envoi se rejoue', async (_name, payload) => {
    const prisma = makePrisma(null);
    const down = async () => { throw new Error('base indisponible'); };
    prisma.message.findUnique.mockImplementation(down as never);

    const response = await post({ ...prisma, post: { findFirst: jest.fn(down), findUnique: jest.fn(down) } } as never, payload);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ success: false, code: 'MESSAGE_SEND_RETRYABLE' });
    expect(response.headers['retry-after']).toBe('1');
  });
});
