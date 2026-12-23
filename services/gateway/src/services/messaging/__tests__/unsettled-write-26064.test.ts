/**
 * #26064 — le REJEU d'un envoi dont le régime n'a pas pu être relu après
 * l'écriture : il aboutit une fois, avec ses pièces, et jamais un « envoyé »
 * que personne n'a reçu.
 *
 * La base est une MÉMOIRE avec l'index unique `(conversationId, clientMessageId)`
 * et des pannes programmées ; les témoins passent par `handleMessage`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const CONV = '507f1f77bcf86cd799439012';
const PARTICIPANT = '507f1f77bcf86cd799439014';
const USER = '507f1f77bcf86cd799439011';
const PIECE = '507f1f77bcf86cd7994390aa';
const KEY = 'cid_550e8400-e29b-41d4-a716-446655440000';

const mockQueue = jest.fn(async (..._args: unknown[]) => undefined);
const mockAssociate = jest.fn<any>();
const mockDeleteAttachment = jest.fn<any>();
jest.mock('../../attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({
    associateAttachmentsToMessage: (...a: unknown[]) => mockAssociate(...a),
    deleteAttachment: (...a: unknown[]) => mockDeleteAttachment(...a),
  })),
}));
jest.mock('../../TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    collectContentTrackingLinks: async () => [],
    processExplicitLinksInContent: async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] }),
  })),
}));
jest.mock('../../MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({ markMessagesAsRead: jest.fn(async () => undefined), getUnreadCount: jest.fn() })),
}));
jest.mock('../messageNotificationFanOut', () => ({ notifyMessageRecipients: jest.fn(async () => undefined) }));

import { MessagingService } from '../MessagingService';
import { MESSAGE_SCOPED_MODELS } from '../messageScopedRows';
import { notifyMessageRecipients } from '../messageNotificationFanOut';
import { E2EE_PLAINTEXT_REFUSED } from '../e2eePlaintextAdmission';
import { resetParticipantLookupCache } from '../../../utils/participant-lookup-cache';

type Row = Record<string, unknown> & { id: string };

/** Les pannes qui suivent la PREMIÈRE écriture ; `heal()` rend la base. */
type Outage = { readonly reads?: boolean; readonly remove?: boolean; readonly blank?: boolean };

function world(outage: Outage = {}) {
  const messages = new Map<string, Row>();
  let mode: string | null = null;
  let down = false;
  let armed = true;
  let next = 1;
  const fails = (kind: keyof Outage) => { if (down && outage[kind]) throw new Error('primary stepped down'); };
  const scoped = Object.fromEntries(MESSAGE_SCOPED_MODELS.map((model) => [model, {
    deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }), updateMany: jest.fn<any>(), findMany: jest.fn<any>().mockResolvedValue([]),
  }]));
  const prisma = {
    ...scoped,
    conversation: {
      findUnique: jest.fn<any>(async () => {
        fails('reads');
        return { id: CONV, type: 'group', isActive: true, encryptionMode: mode, encryptionEnabledAt: null, serverEncryptionKeyId: null, deletedAt: null };
      }),
      findFirst: jest.fn<any>(async () => ({ id: CONV, identifier: 'test-conv', type: 'group' })),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    participant: {
      findUnique: jest.fn<any>(async () => ({ id: PARTICIPANT, conversationId: CONV, isActive: true, type: 'user', userId: USER })),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    message: {
      create: jest.fn<any>(async ({ data }: { data: Record<string, unknown> }) => {
        if ([...messages.values()].some((row) => row.clientMessageId && row.clientMessageId === data.clientMessageId)) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        const row = { id: `507f1f77bcf86cd79943910${next++}`, createdAt: new Date(), translations: {}, attachments: [], ...data, sender: { id: PARTICIPANT, userId: USER } };
        messages.set(row.id, row);
        down = armed;
        return { ...row };
      }),
      findFirst: jest.fn<any>(async ({ where }: { where: { clientMessageId?: string } }) =>
        (typeof where.clientMessageId === 'string' && [...messages.values()].find((row) => row.clientMessageId === where.clientMessageId)) || null),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        fails('blank');
        const row = messages.get(where.id);
        if (row) messages.set(row.id, { ...row, ...data });
        return { count: row ? 1 : 0 };
      }),
      delete: jest.fn<any>(async ({ where }: { where: { id: string } }) => { fails('remove'); messages.delete(where.id); return {}; }),
    },
    messageAttachment: {
      findMany: jest.fn<any>().mockResolvedValue([{ id: PIECE, uploadedBy: USER, mimeType: 'image/jpeg' }]),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    trackingLink: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }), updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    post: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    user: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  const service = new MessagingService(prisma as unknown as PrismaClient, { handleNewMessage: mockQueue, processAudioAttachment: jest.fn() } as never, { createMessageNotification: jest.fn() } as never);
  return {
    prisma, messages, service,
    heal: () => { down = false; armed = false; },
    activate: () => { mode = 'e2ee'; },
    seed: (row: Row) => { messages.set(row.id, row); },
    send: (over: Record<string, unknown> = {}) =>
      service.handleMessage({ conversationId: CONV, content: 'le code est 4471', originalLanguage: 'fr', clientMessageId: KEY, ...over } as never, PARTICIPANT),
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  resetParticipantLookupCache();
  mockAssociate.mockResolvedValue(undefined);
  mockDeleteAttachment.mockResolvedValue(undefined);
});

describe('régime illisible après l’écriture, puis rejeu du même envoi', () => {
  it('garde la pièce téléversée : le rejeu aboutit avec elle', async () => {
    const { send, heal, messages } = world({ reads: true });
    expect(await send({ attachmentIds: [PIECE] })).toMatchObject({ success: false, code: 'MESSAGE_SEND_RETRYABLE' });
    expect(messages.size).toBe(0);
    expect(mockDeleteAttachment).not.toHaveBeenCalled();
    heal();
    const replay = await send({ attachmentIds: [PIECE] });
    expect(replay.success).toBe(true);
    expect(mockAssociate).toHaveBeenCalledWith([PIECE], replay.data?.id, expect.anything());
  });

  it.each<[string, Outage]>([
    ['la suppression échoue, la ligne est vidée', { reads: true, remove: true }],
    ['la suppression ET le vidage échouent', { reads: true, remove: true, blank: true }],
  ])('%s : le rejeu n’est jamais acquitté sans être parti', async (_case, outage) => {
    const { send, heal, messages } = world(outage);
    expect(await send()).toMatchObject({ success: false, code: 'MESSAGE_SEND_RETRYABLE' });
    heal();
    const first = await send();
    const replay = first.success ? first : await send();
    await flush();
    expect(replay.success).toBe(true);
    expect((replay.data as { isDuplicate?: boolean }).isDuplicate).not.toBe(true);
    expect(notifyMessageRecipients).toHaveBeenCalledTimes(1);
    expect([...messages.values()].filter((row) => row.content === 'le code est 4471')).toHaveLength(1);
  });

  it('tant que la base refuse d’effacer, le rejeu reste REJOUABLE', async () => {
    const { send } = world({ reads: true, remove: true, blank: true });
    await send();
    expect(await send()).toMatchObject({ success: false, code: 'MESSAGE_SEND_RETRYABLE' });
    expect(mockQueue).not.toHaveBeenCalled();
  });
});

describe('un rejeu relit le régime avant d’acquitter et de retraduire', () => {
  const written = (createdAt: Date): Row => ({
    id: '507f1f77bcf86cd799439177', conversationId: CONV, senderId: PARTICIPANT, content: 'le code est 4471', originalLanguage: 'fr',
    messageType: 'text', clientMessageId: KEY, translations: {}, attachments: [], createdAt, sender: { id: PARTICIPANT, userId: USER },
  });

  it('la ligne que son écrivain règle encore est refusée, et rien ne part au traducteur', async () => {
    const { send, activate, seed } = world();
    seed(written(new Date()));
    activate();
    expect(await send()).toMatchObject({ success: false, code: E2EE_PLAINTEXT_REFUSED });
    await flush();
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it('un message parti bien avant l’activation reste acquitté, sans repartir au traducteur', async () => {
    const { send, activate, seed } = world();
    seed(written(new Date(Date.now() - 10 * 60_000)));
    activate();
    expect(await send()).toMatchObject({ success: true, data: { id: '507f1f77bcf86cd799439177' } });
    await flush();
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it('en clair, le rejeu est acquitté et retraduit comme avant', async () => {
    const { send, seed } = world();
    seed(written(new Date()));
    expect(await send()).toMatchObject({ success: true });
    await flush();
    expect(mockQueue).toHaveBeenCalledTimes(1);
  });
});
