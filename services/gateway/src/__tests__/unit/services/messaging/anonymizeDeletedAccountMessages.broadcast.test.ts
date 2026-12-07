/**
 * #19575 — la purge d'un compte supprimé détruit le contenu en base, mais les
 * appareils des autres participants le gardaient : GRDB, Room et le cache de
 * requêtes du web ne retirent un message que sur `message:deleted`, et la
 * purge n'en émettait aucun (`MaintenanceService` l'appelait sans `io`).
 *
 * Ces témoins gardent le COMPORTEMENT observable par un autre participant :
 * un événement par message retiré, sur les quatre canaux de
 * `broadcastMessageMutation` (room, ligne de liste, pastille de non-lus, file
 * hors ligne), après l'écriture, sans jamais porter le contenu effacé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const actual = jest.requireActual('../../../../utils/logger-enhanced') as {
    enhancedLogger: Record<string, unknown>;
  };
  const child: Record<string, unknown> = {};
  Object.assign(child, {
    trace: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: () => child,
  });
  return {
    ...actual,
    enhancedLogger: { ...actual.enhancedLogger, child: () => child },
  };
});

import { anonymizeMessagesOfDeletedAccount } from '../../../../services/messaging/anonymizeDeletedAccountMessages';
import {
  createOfflineReplayBudget,
  DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET,
} from '../../../../services/messaging/deletedAccountReplayBudget';
import { DELIVERY_QUEUE_MAX_PER_USER } from '@meeshy/shared/types/delivery-queue';

const USER_ID = 'user-deleted-1';
const SECRET = 'le secret de ce compte';

type MessageRow = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  metadata: unknown;
  messageType: string;
  attachments: Array<{ id: string; mimeType: string | null }>;
};

const messageRow = (overrides: Partial<MessageRow> = {}): MessageRow => ({
  id: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'participant-1',
  content: SECRET,
  metadata: null,
  messageType: 'text',
  attachments: [],
  ...overrides,
});

const buildPrisma = (messagePages: MessageRow[][], calls: string[] = []) => {
  let pageIndex = 0;
  const prisma = {
    participant: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([{ id: 'participant-1' }]),
      updateMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 1 }),
    },
    message: {
      findMany: jest.fn<(args: unknown) => Promise<MessageRow[]>>().mockImplementation(async (args) => {
        if (JSON.stringify(args).includes('"messageSource":"system"')) return [];
        const reservation = args as { select?: Record<string, boolean>; take?: number };
        if (reservation.select && Object.keys(reservation.select).join() === 'id') {
          return messagePages.flat().slice(0, reservation.take);
        }
        const page = messagePages[pageIndex] ?? [];
        pageIndex += 1;
        return page;
      }),
      findFirst: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
      update: jest.fn<(args: unknown) => Promise<unknown>>().mockImplementation(async () => {
        calls.push('update');
        return {};
      }),
    },
    conversation: {
      findUnique: jest.fn<(args: unknown) => Promise<unknown>>()
        .mockResolvedValue({ lastMessageAt: new Date(), createdAt: new Date() }),
      updateMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 1 }),
    },
    notification: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
      deleteMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 0 }),
    },
    trackingLink: {
      updateMany: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({ count: 0 }),
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
    },
    conversationMessageStats: {
      findUnique: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue(null),
      update: jest.fn<(args: unknown) => Promise<unknown>>().mockResolvedValue({}),
    },
    conversationShareLink: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue([]),
    },
    $runCommandRaw: jest.fn<(command: unknown) => Promise<unknown>>()
      .mockResolvedValue({ cursor: { firstBatch: [] } }),
  };
  return { prisma: prisma as unknown as import('@meeshy/shared/prisma/client').PrismaClient, calls };
};

const buildManager = (calls: string[] = []) => {
  const emit = jest.fn<(event: string, payload: unknown) => void>().mockImplementation(() => {
    calls.push('emit');
  });
  const to = jest.fn<(room: string) => { emit: typeof emit }>().mockReturnValue({ emit });
  return {
    emit,
    to,
    getIO: jest.fn<() => { to: typeof to }>().mockReturnValue({ to }),
    enqueueOfflineMessageMutation: jest.fn<(params: unknown) => Promise<void>>().mockResolvedValue(undefined),
    emitUnreadCountsToRecipients: jest.fn<(params: unknown) => Promise<void>>().mockResolvedValue(undefined),
  };
};

const attachmentRemover = { deleteAttachment: jest.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined) };

describe('anonymizeMessagesOfDeletedAccount — l’annonce aux appareils déjà ouverts (#19575)', () => {
  it('émet `message:deleted` dans la room de la conversation, une fois par message anonymisé', async () => {
    const { prisma } = buildPrisma([
      [messageRow({ id: 'msg-a' }), messageRow({ id: 'msg-b', conversationId: 'conv-2' })],
      [],
    ]);
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    const rooms = manager.to.mock.calls.flatMap(([room]) => (Array.isArray(room) ? room : [room]));
    expect(rooms).toContain('conversation:conv-1');
    expect(rooms).toContain('conversation:conv-2');
    const deleted = manager.emit.mock.calls.filter(([event]) => event === 'message:deleted');
    expect(deleted.map(([, payload]) => (payload as { messageId: string }).messageId).sort()).toEqual(['msg-a', 'msg-b']);
    expect(deleted[0][1]).toEqual({
      messageId: expect.any(String),
      conversationId: expect.any(String),
      deletedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it('met aussi l’événement dans la file hors ligne, pour qui n’est pas connecté', async () => {
    const { prisma } = buildPrisma([[messageRow()], []]);
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(manager.enqueueOfflineMessageMutation).toHaveBeenCalledTimes(1);
    expect(manager.enqueueOfflineMessageMutation).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'deleted', messageId: 'msg-1', conversationId: 'conv-1' }),
    );
  });

  it('repousse la pastille de non-lus en excluant l’auteur purgé', async () => {
    const { prisma } = buildPrisma([[messageRow()], []]);
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(manager.emitUnreadCountsToRecipients).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      senderId: 'participant-1',
    });
  });

  it('n’annonce qu’APRÈS l’écriture : un client qui recharge ne retrouve pas la ligne', async () => {
    const { prisma, calls } = buildPrisma([[messageRow()], []]);
    const manager = buildManager(calls);

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(calls.indexOf('update')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('emit')).toBeGreaterThan(calls.indexOf('update'));
  });

  it('ne fait voyager AUCUN contenu effacé, ni sur le fil direct, ni dans la file', async () => {
    const { prisma } = buildPrisma([
      [messageRow({ metadata: { secret: SECRET }, attachments: [{ id: 'att-1', mimeType: 'image/png' }] })],
      [],
    ]);
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    const everything = JSON.stringify([
      manager.emit.mock.calls,
      manager.enqueueOfflineMessageMutation.mock.calls,
      manager.emitUnreadCountsToRecipients.mock.calls,
    ]);
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain('att-1');
  });

  it('n’annonce pas un message dont l’écriture a échoué : son clair est encore là', async () => {
    const { prisma } = buildPrisma([[messageRow({ id: 'msg-fail' })], []]);
    (prisma as unknown as { message: { update: jest.Mock } }).message.update.mockRejectedValueOnce(
      new Error('Mongo indisponible'),
    );
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager, batchSize: 1 });

    expect(manager.emit).not.toHaveBeenCalled();
    expect(manager.enqueueOfflineMessageMutation).not.toHaveBeenCalled();
  });

  it('une annonce qui lève n’empêche ni l’anonymisation des suivants ni leur décompte', async () => {
    const { prisma } = buildPrisma([[messageRow({ id: 'msg-a' }), messageRow({ id: 'msg-b' })], []]);
    const manager = buildManager();
    manager.getIO.mockImplementationOnce(() => {
      throw new Error('adaptateur en défaut');
    });

    const result = await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(result.anonymized).toBe(2);
    expect(manager.enqueueOfflineMessageMutation).toHaveBeenCalledTimes(2);
  });

  // La file hors ligne d'un destinataire est bornée (`DELIVERY_QUEUE_MAX_PER_USER`,
  // LTRIM par la tête) : un compte purgé qui avait écrit des milliers de
  // messages y aurait poussé autant de `message:deleted`, et le LTRIM aurait
  // ÉVINCÉ ce qui attendait ce destinataire — ses vrais `message:new` de
  // toutes ses autres conversations. Le direct, lui, n'a pas de borne.
  it('ne noie pas la file hors ligne d’un destinataire : le rejeu est borné, le direct ne l’est pas', async () => {
    const total = DELIVERY_QUEUE_MAX_PER_USER + 50;
    const rows = Array.from({ length: total }, (_, i) => messageRow({ id: `msg-${i}` }));
    const pages = [rows.slice(0, 200), rows.slice(200, 400), rows.slice(400, 600), []];
    const { prisma } = buildPrisma(pages);
    const manager = buildManager();

    const result = await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(result.anonymized).toBe(total);
    expect(manager.emit.mock.calls.filter(([event]) => event === 'message:deleted')).toHaveLength(total);
    expect(manager.emitUnreadCountsToRecipients).toHaveBeenCalledTimes(1);
    expect(DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET).toBeLessThanOrEqual(DELIVERY_QUEUE_MAX_PER_USER / 5);
    expect(manager.enqueueOfflineMessageMutation).toHaveBeenCalledTimes(DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET);
    const replayed = manager.enqueueOfflineMessageMutation.mock.calls.map(([p]) => (p as { messageId: string }).messageId);
    expect(replayed).toEqual(rows.slice(0, DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET).map((row) => row.id));
  });

  it('le rejeu borné se choisit EN UNE lecture triée sur les plus RÉCENTS ; les fournées ne trient plus (audit C5)', async () => {
    const { prisma } = buildPrisma([[messageRow()], []]);
    const manager = buildManager();

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    const findMany = (prisma as unknown as { message: { findMany: jest.Mock } }).message.findMany;
    const purgeQueries = findMany.mock.calls
      .map(([args]) => args as { where?: { senderId?: unknown }; orderBy?: unknown; take?: number })
      .filter((args) => args.where?.senderId !== undefined);
    expect(purgeQueries.filter((args) => args.orderBy !== undefined)).toEqual([
      expect.objectContaining({ orderBy: { createdAt: 'desc' }, take: DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET }),
    ]);
  });

  it('le budget de rejeu est PARTAGÉ par les purges d’un même balayage (audit C3)', async () => {
    const sharedBudget = createOfflineReplayBudget();
    const manager = buildManager();
    for (const user of ['user-a', 'user-b', 'user-c']) {
      const rows = Array.from({ length: 80 }, (_, i) => messageRow({ id: `${user}-${i}` }));
      const { prisma } = buildPrisma([rows, []]);
      await anonymizeMessagesOfDeletedAccount(prisma, user, { attachmentRemover, manager, replayBudget: sharedBudget });
    }

    expect(manager.enqueueOfflineMessageMutation).toHaveBeenCalledTimes(DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET);
    expect(manager.emit.mock.calls.filter(([event]) => event === 'message:deleted')).toHaveLength(240);
  });

  it('la ligne de liste et la pastille ne partent qu’APRÈS la dernière anonymisation de la conversation (audit C1)', async () => {
    const calls: string[] = [];
    const { prisma } = buildPrisma([[messageRow({ id: 'msg-a' }), messageRow({ id: 'msg-b' })], []], calls);
    const manager = buildManager(calls);
    manager.emitUnreadCountsToRecipients.mockImplementation(async () => {
      calls.push('unread');
    });

    await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover, manager });

    expect(calls.lastIndexOf('update')).toBeLessThan(calls.indexOf('unread'));
    expect(calls.filter((call) => call === 'unread')).toHaveLength(1);
  });

  it('sans manager (démarrage, route de maintenance sans socket), anonymise sans rien annoncer', async () => {
    const { prisma } = buildPrisma([[messageRow()], []]);

    const result = await anonymizeMessagesOfDeletedAccount(prisma, USER_ID, { attachmentRemover });

    expect(result.anonymized).toBe(1);
  });
});
