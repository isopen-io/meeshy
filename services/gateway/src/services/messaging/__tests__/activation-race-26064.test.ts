/**
 * #26064 — un message admis avant le passage au bout en bout et écrit après ne
 * reste jamais en clair, et rien ne part.
 *
 * La base est une MÉMOIRE dont l'activation se valide PENDANT une écriture :
 * c'est la course elle-même, pas une valeur de retour posée d'avance. Les
 * témoins lisent ce qui RESTE en base et ce qui est DISPATCHÉ.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const mockAssociate = jest.fn<any>();
const mockDeleteAttachment = jest.fn<any>();
jest.mock('../../attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({
    associateAttachmentsToMessage: (...a: unknown[]) => mockAssociate(...a),
    deleteAttachment: (...a: unknown[]) => mockDeleteAttachment(...a),
  })),
}));
const mockLinks = jest.fn<any>();
jest.mock('../../TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    collectContentTrackingLinks: (...a: unknown[]) => mockLinks(...a),
    processExplicitLinksInContent: async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] }),
  })),
}));
jest.mock('../messageNotificationFanOut', () => ({ notifyMessageRecipients: jest.fn(async () => undefined) }));

import { MessageProcessor } from '../MessageProcessor';
import { notifyMessageRecipients } from '../messageNotificationFanOut';
import { E2EE_PLAINTEXT_REFUSED } from '../e2eePlaintextAdmission';
import { isRetryableMessageWrite } from '../retryableWrite';
import { writeGuardedMessageEdit } from '../messageEditWrite';
import { MESSAGE_SCOPED_MODELS } from '../messageScopedRows';
import { linkTokensOf, settleWrittenMessage } from '../writtenRegimeSettlement';

const CONV = '507f1f77bcf86cd799439011';
const SENDER = '507f1f77bcf86cd799439022';
const USER = '507f1f77bcf86cd799439055';
const MSG = '507f1f77bcf86cd799439033';

type Row = Record<string, unknown> & { id: string };

function world(options: { flipsOn?: 'create' | 'edit' | 'never'; rereadFails?: number } = {}) {
  const flipsOn = options.flipsOn ?? 'create';
  let mode: string | null = null;
  let failures = 0;
  let written = false;
  const messages = new Map<string, Row>();
  const matches = (row: Row, where: Record<string, unknown>) =>
    row.id === where.id && (where.editedAt === undefined || row.editedAt === where.editedAt);
  const scoped = Object.fromEntries(MESSAGE_SCOPED_MODELS.map((model) => [model, { deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }), updateMany: jest.fn<any>(), findMany: jest.fn<any>().mockResolvedValue([]) }]));
  const prisma = {
    ...scoped,
    conversation: {
      findUnique: jest.fn<any>(async () => {
        if (written && failures < (options.rereadFails ?? 0)) { failures += 1; throw new Error('primary stepped down'); }
        return { encryptionMode: mode, encryptionEnabledAt: null, serverEncryptionKeyId: null, deletedAt: null };
      }),
    },
    message: {
      create: jest.fn<any>(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: MSG, createdAt: new Date(), attachments: [], ...data, sender: { userId: USER } };
        messages.set(MSG, row);
        written = true;
        if (flipsOn === 'create') mode = 'e2ee';
        return row;
      }),
      findFirst: jest.fn<any>().mockResolvedValue(null),
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const row = messages.get(where.id as string);
        if (!row || !matches(row, where)) return { count: 0 };
        messages.set(row.id, { ...row, ...data });
        written = true;
        if (flipsOn === 'edit') mode = 'e2ee';
        return { count: 1 };
      }),
      delete: jest.fn<any>(async ({ where }: { where: { id: string } }) => { messages.delete(where.id); return {}; }),
    },
    messageAttachment: {
      findMany: jest.fn<any>(async ({ where }: { where: { id?: { in: string[] }; uploadedBy?: { in: string[] } } }) =>
        [{ id: 'mine', uploadedBy: USER }, { id: 'autrui', uploadedBy: 'someone-else' }]
          .filter((a) => (where.id?.in ?? []).includes(a.id) && (where.uploadedBy?.in ?? [a.uploadedBy]).includes(a.uploadedBy))),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    trackingLink: { deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }), updateMany: jest.fn<any>() },
    participant: { findUnique: jest.fn<any>().mockResolvedValue({ userId: USER, type: 'user' }), findMany: jest.fn<any>().mockResolvedValue([]) },
    post: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    user: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  const processAudioAttachment = jest.fn<any>().mockResolvedValue(undefined);
  const processor = new MessageProcessor(prisma as unknown as PrismaClient, { createMessageNotification: jest.fn() } as never, { processAudioAttachment } as never);
  return { prisma: prisma as any, processor, messages, processAudioAttachment };
}

const send = { conversationId: CONV, senderId: SENDER, content: 'le code est 4471', originalLanguage: 'fr' } as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockLinks.mockResolvedValue([]);
  mockAssociate.mockResolvedValue(undefined);
  mockDeleteAttachment.mockResolvedValue(undefined);
});

describe('envoi admis en clair, écrit après l’activation du bout en bout', () => {
  it('refuse l’envoi, et la base ne garde aucun clair', async () => {
    const { processor, messages, prisma } = world();
    await expect(processor.saveMessage(send)).rejects.toMatchObject({ code: E2EE_PLAINTEXT_REFUSED });
    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(messages.size).toBe(0);
  });

  it('ne lie aucune pièce, ne fait partir ni audio ni notification, et efface le fichier déjà téléversé par l’expéditeur', async () => {
    const { processor, processAudioAttachment } = world();
    await expect(processor.saveMessage({ ...send, attachmentIds: ['mine', 'autrui'] })).rejects.toMatchObject({ code: E2EE_PLAINTEXT_REFUSED });
    expect(mockAssociate).not.toHaveBeenCalled();
    expect(processAudioAttachment).not.toHaveBeenCalled();
    expect(notifyMessageRecipients).not.toHaveBeenCalled();
    expect(mockDeleteAttachment.mock.calls).toEqual([['mine']]);
  });

  it('retire l’adresse suivie que l’envoi venait de créer, et elle seule', async () => {
    mockLinks.mockResolvedValue([{ url: 'https://exemple.fr/secret', token: 'abc123' }]);
    const { processor, prisma } = world();
    await expect(processor.saveMessage({ ...send, content: 'voir https://exemple.fr/secret' })).rejects.toMatchObject({ code: E2EE_PLAINTEXT_REFUSED });
    expect(prisma.trackingLink.deleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ token: { in: ['abc123'] }, conversationId: CONV, createdAt: { gte: expect.any(Date) } }),
    });
  });

  it('sans activation, l’envoi aboutit et ne paie qu’UNE relecture', async () => {
    const { processor, messages, prisma } = world({ flipsOn: 'never' });
    await processor.saveMessage(send);
    expect(messages.get(MSG)?.content).toBe('le code est 4471');
    const settlementReads = prisma.conversation.findUnique.mock.calls.filter(
      ([query]: [{ select?: Record<string, unknown> }]) => query.select?.deletedAt === true && query.select?.encryptionMode === true,
    );
    expect(settlementReads).toHaveLength(1);
  });
});

describe('le régime ne se relit pas', () => {
  it('une lecture perdue est rejouée', async () => {
    const { processor, messages } = world({ flipsOn: 'never', rereadFails: 1 });
    await processor.saveMessage(send);
    expect(messages.size).toBe(1);
  });

  it('trois lectures perdues : rien n’est gardé, et l’envoi est REJOUABLE, jamais un succès', async () => {
    const { processor, messages } = world({ flipsOn: 'never', rereadFails: 3 });
    const error = await processor.saveMessage(send).catch((e: unknown) => e);
    expect(isRetryableMessageWrite(error)).toBe(true);
    expect(messages.size).toBe(0);
  });

  it('la suppression échoue : le contenu est vidé et la ligne retirée', async () => {
    const { prisma, messages } = world({ flipsOn: 'never' });
    messages.set(MSG, { id: MSG, content: 'clair' });
    prisma.conversation.findUnique = jest.fn<any>().mockResolvedValue({ encryptionMode: 'E2EE', deletedAt: null });
    prisma.message.delete = jest.fn<any>().mockRejectedValue(new Error('down'));
    expect(await settleWrittenMessage(prisma, { conversationId: CONV, messageId: MSG, sealedByDevice: false })).toBe('end-to-end');
    expect(messages.get(MSG)).toMatchObject({ content: '', clientMessageId: null, deletedAt: expect.any(Date) });
  });
});

describe('édition admise en clair, écrite après l’activation', () => {
  it('rend le texte d’avant et refuse', async () => {
    const { prisma, messages } = world({ flipsOn: 'edit' });
    const before = { id: MSG, conversationId: CONV, content: 'avant', isEncrypted: false, encryptionMode: null, encryptedContent: null, isEdited: false, editedAt: null, originalLanguage: 'fr' };
    messages.set(MSG, { ...before });
    await expect(writeGuardedMessageEdit({
      prisma, messageId: MSG, content: 'le nouveau secret', row: before as never,
      admission: { admitted: true, as: 'author' } as never, editorUserId: USER, nextMetadata: {},
      previous: { id: MSG, conversationId: CONV, senderId: SENDER, senderUserId: USER },
    })).rejects.toMatchObject({ code: E2EE_PLAINTEXT_REFUSED });
    expect(messages.get(MSG)).toMatchObject({ content: 'avant', isEdited: false, editedAt: null });
    expect(prisma.sharedTranslation.deleteMany).not.toHaveBeenCalled();
  });
});

it('les jetons d’un texte réécrit et ceux de sa carte se dédoublonnent', () => {
  expect(linkTokensOf({ processedContent: 'a m+abc123 b', trackingLinks: [{ token: 'abc123' }, { token: 'zz9' }] })).toEqual(['abc123', 'zz9']);
});
