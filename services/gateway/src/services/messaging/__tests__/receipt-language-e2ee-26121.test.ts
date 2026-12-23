/**
 * #26121 — en bout en bout, aucune langue de lecture ne se garde ni ne se sert,
 * même quand un client déjà livré la déclare. L'accusé lui-même est inchangé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { freezeMessageStatus } from '../freezeMessageStatus';
import { MessageMediaConsumptionService } from '../../MessageMediaConsumptionService';
import { readMessageReadStatus } from '../messageReadStatusSheet';

const AT = new Date('2026-12-23T10:00:00Z');

function freezeWorld(encryptionMode: string | null) {
  const messageStatusEntry = {
    findMany: jest.fn<any>().mockResolvedValue([{ messageId: 'm2', readAt: null, deliveredAt: AT, viewedLanguages: [] }]),
    createMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
  };
  const message = {
    findMany: jest.fn<any>(async ({ select }: any) => ['m1', 'm2'].map((id) => ({
      id, ...(select.conversation ? { conversation: { encryptionMode } } : {}),
    }))),
  };
  return { message, messageStatusEntry, participant: { findUnique: jest.fn<any>().mockResolvedValue(null) } } as any;
}

const freeze = (prisma: any) => freezeMessageStatus(prisma, {
  participantId: 'p1', conversationId: 'c1', since: null, at: AT, field: 'readAt',
  messageIds: ['m1', 'm2'], language: 'fr', messageLanguages: { m2: 'en' },
} as never);

const written = (prisma: any) =>
  JSON.stringify([prisma.messageStatusEntry.createMany.mock.calls, prisma.messageStatusEntry.updateMany.mock.calls]);

describe('l’accusé de lecture', () => {
  it.each(['e2ee', 'E2EE', 'regime-inconnu'])('mode %s : la langue est écartée, la lecture est gravée', async (mode) => {
    const prisma = freezeWorld(mode);
    expect(await freeze(prisma)).toBe(2);
    expect(written(prisma)).not.toContain('viewedLanguages');
    expect(written(prisma)).toContain('readAt');
  });

  it.each([null, 'server', 'hybrid'])('mode %s : la langue se garde comme avant', async (mode) => {
    const prisma = freezeWorld(mode);
    await freeze(prisma);
    expect(written(prisma)).toContain('"viewedLanguages":["fr"]');
    expect(written(prisma)).toContain('"push":"en"');
  });
});

describe('l’accusé d’un média', () => {
  it.each([
    ['markAudioAsListened' as const], ['markVideoAsWatched' as const], ['markImageAsViewed' as const],
  ])('%s : ni la langue déclarée, ni celle d’avant', async (method) => {
    const upsert = jest.fn<any>().mockResolvedValue({});
    const tx = { attachmentStatusEntry: { findUnique: jest.fn<any>().mockResolvedValue({ viewedLanguages: ['es'] }), upsert } };
    const prisma = {
      messageAttachment: {
        findUnique: jest.fn<any>().mockResolvedValue({ id: 'a1', messageId: 'm1', message: { conversationId: 'c1', conversation: { encryptionMode: 'e2ee' } } }),
        update: jest.fn<any>().mockResolvedValue({}),
      },
      attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0), aggregate: jest.fn<any>().mockResolvedValue({}) },
      participant: { count: jest.fn<any>().mockResolvedValue(0), findMany: jest.fn<any>().mockResolvedValue([]) },
      $transaction: async (run: any) => run(tx),
    };
    const service = new MessageMediaConsumptionService(prisma as never, null);
    await service[method]('p1', 'a1', { language: 'fr' }).catch(() => undefined);
    expect(upsert).toHaveBeenCalledTimes(1);
    const { create, update } = upsert.mock.calls[0][0] as any;
    expect([create.viewedLanguages, update.viewedLanguages]).toEqual([[], []]);
  });
});

describe('la feuille « qui a lu »', () => {
  it('ne sert pas la langue rangée avant la règle', async () => {
    const person = { id: 'p1', userId: null, displayName: 'Bob', avatar: null, user: null };
    const prisma = {
      message: { findUnique: jest.fn<any>().mockResolvedValue({ createdAt: AT, senderId: 'p0', conversation: { encryptionMode: 'e2ee' } }) },
      participant: { findMany: jest.fn<any>().mockResolvedValue([person]) },
      conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
      messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([{ participantId: 'p1', deliveredAt: AT, receivedAt: AT, readAt: AT, viewedLanguages: ['fr'] }]) },
      attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
      userPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
      user: { findMany: jest.fn<any>().mockResolvedValue([]), findUnique: jest.fn<any>().mockResolvedValue(null) },
    };
    const sheet = await readMessageReadStatus(prisma as never, 'm1', 'c1', { viewerUserId: null });
    expect(sheet.languageBreakdown).toEqual([]);
    expect(JSON.stringify(sheet)).not.toContain('"fr"');
    expect(sheet.totalMembers).toBe(1);
  });
});
