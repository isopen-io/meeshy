/**
 * Un accusé retenu ou perdu repart au lieu de rester muet (#26650).
 *
 * Un accusé qui ne change rien ne se diffuse pas — à condition que les autres sachent déjà. Celui que le lecteur
 * retenait, celui dont la diffusion est tombée, celui qui n'a nommé qu'un message sur trois : les autres ne savent pas,
 * et le prochain accusé du même lecteur le leur dit, une fois.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { LIVE_RECEIPTS_CAPABILITY } from '@meeshy/shared/types/live-receipts';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { announceSenderBacklogRead } from '../../../services/messaging/senderBacklogRead';
import { PrivacyPreferencesService } from '../../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { forgetOwedReceipts } from '../../../socketio/owedReceipts';
import { autoDeliverToOnlineRecipients } from '../../../socketio/autoDeliveryReceipt';
import { emitDrainDeliveryReceipts } from '../../../socketio/drainDeliveryReceipt';
import {
  asReader, AUTHOR, AUTHOR_TOKEN, CONVERSATION, GHOST, GUEST, openConversation, openThread, pastDedupWindow, PEER, post, READER, settled, type Receipt,
} from '../../helpers/receipts-conversation';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logError: jest.fn(), logInfo: jest.fn(), logWarn: jest.fn() }));

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({ markConversationNotificationsAsRead: async () => 0 })),
}));

jest.mock('../../../middleware/auth', () => ({ createUnifiedAuthMiddleware: () => asReader }));

type Conversation = Awaited<ReturnType<typeof openConversation>>;

const outage = async (): Promise<never> => { throw new Error('base indisponible'); };
const counts = ({ summary: { deliveredCount, readCount } }: Receipt) => ({ deliveredCount, readCount });
const read = (app: FastifyInstance, body: object) => post(app, 'receipts', { type: 'read', ...body });

/** Un réglage écrit par sa propre porte purge la mémoire des réglages. */
const sharing = () => {
  const settings: Record<string, Record<string, boolean>> = { [READER.user]: { ...GHOST } };
  return {
    privacy: settings,
    set: (shares: boolean) => {
      settings[READER.user] = { showReadReceipts: shares, showDeliveryReceipts: shares };
      clearPrivacyPreferencesCache();
    },
  };
};

/** Qui REÇOIT la conversation : la lecture dont la diffusion a besoin, et elle seule. */
const audienceOutage = ({ disturb }: Conversation) =>
  disturb('participant', (table) => ({
    findMany: (args) => (Object.keys(args.select ?? {}).sort().join() === 'id,userId' ? outage() : table.findMany(args)),
  }));

const emissionOutage = ({ io }: Conversation, isRefused = (rooms: readonly string[]) => rooms.includes(ROOMS.user(AUTHOR.user))) => {
  const to = io.to.getMockImplementation() as (rooms: string | string[]) => unknown;
  io.to.mockImplementation((rooms: string | string[]) => {
    if (isRefused([rooms].flat())) throw new Error('adaptateur indisponible');
    return to(rooms);
  });
  return () => { io.to.mockImplementation(to); };
};

/** Le message arrive chez un lecteur connecté : la passerelle grave sa remise sans attendre d'accusé. */
const arriveOnline = ({ io, prisma, service }: Conversation, messageId: string, online: readonly string[] = [READER.user]) =>
  autoDeliverToOnlineRecipients(
    { io, prisma, readStatusService: service, connectedUsers: new Map(online.map((key) => [key, {}])), privacyPreferencesService: new PrivacyPreferencesService(prisma as never) } as never,
    { id: messageId, senderId: AUTHOR.participant },
    CONVERSATION
  );

const settingsOutage = ({ disturb }: Conversation) => {
  clearPrivacyPreferencesCache();
  const repair = disturb('userPreferences', () => ({ findMany: outage }));
  return () => {
    repair();
    clearPrivacyPreferencesCache();
  };
};

describe('un accusé retenu ou perdu repart au lieu de rester muet (#26650)', () => {
  beforeEach(() => {
    pastDedupWindow();
    forgetOwedReceipts();
    clearPrivacyPreferencesCache();
  });

  describe('lu sans partager ses accusés, puis partage rouvert', () => {
    it('l’accusé suivant rend la coche à l’auteur, dont le fil se relit pourtant en 304', async () => {
      const setting = sharing();
      const { app, write, receiptsTo } = await openConversation({ privacy: setting.privacy });
      const messageIds = [write(1)];
      const asAuthor = { authorization: AUTHOR_TOKEN, 'x-meeshy-capabilities': LIVE_RECEIPTS_CAPABILITY };
      const etag = String((await openThread(app, asAuthor)).headers.etag);

      await read(app, { messageIds });
      expect(receiptsTo(AUTHOR)).toEqual([]);
      setting.set(true);
      await read(app, { messageIds });

      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
      expect((await openThread(app, { ...asAuthor, 'if-none-match': etag })).statusCode).toBe(304);

      await read(app, { messageIds });
      expect(receiptsTo(AUTHOR)).toHaveLength(1);
    });

    it('rouvrir le fil suffit : sa page rend la coche, sans aucun accusé posté', async () => {
      const setting = sharing();
      const { app, write, receiptsTo } = await openConversation({ privacy: setting.privacy });
      const messageIds = [write(1)];
      await openThread(app);
      await settled();
      await read(app, { messageIds });
      setting.set(true);

      await openThread(app);
      await settled();
      await openThread(app);
      await settled();

      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
    });

    it('la remise était déjà connue et seule la lecture retenue : rouvrir le fil suffit encore', async () => {
      const setting = sharing();
      setting.set(true);
      const { app, write, receiptsTo } = await openConversation({ privacy: setting.privacy });
      const messageIds = [write(1)];
      await openThread(app);
      await settled();
      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 0 }]);
      setting.set(false);
      await read(app, { messageIds });
      setting.set(true);

      await openThread(app);
      await settled();
      await openThread(app);
      await settled();

      expect(receiptsTo(AUTHOR).slice(1).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
    });

    it('reçu en ligne pendant que le partage était coupé, jamais lu : rouvrir le fil dit la remise', async () => {
      const setting = sharing();
      const conversation = await openConversation({ privacy: setting.privacy });
      const { app, write, receiptsTo, deliveredTo } = conversation;
      const arrived = write(1);
      await arriveOnline(conversation, arrived);
      expect([deliveredTo(READER), receiptsTo(AUTHOR)]).toEqual([[arrived], []]);
      setting.set(true);

      await openThread(app);
      await settled();
      await openThread(app);
      await settled();

      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 0 }]);
    });

    it('plusieurs messages lus partage coupé : rouvrir le fil rend la coche de chacun, pas du seul dernier', async () => {
      const setting = sharing();
      const { app, write, receiptsTo } = await openConversation({ privacy: setting.privacy });
      const messageIds = [write(1), write(2), write(3)];
      await read(app, { messageIds: [messageIds[0]] });
      await read(app, { messageIds: messageIds.slice(1) });
      setting.set(true);

      await openThread(app);
      await settled();
      await openThread(app);
      await settled();

      expect(receiptsTo(AUTHOR).map((receipt) => ({ messageId: receipt.summary.messageId, ...counts(receipt) })))
        .toEqual(messageIds.map((messageId) => ({ messageId, deliveredCount: 1, readCount: 1 })));
    });

    it.each([
      ['lu', async (_conversation: Conversation, app: FastifyInstance, messageId: string) => { await read(app, { messageIds: [messageId] }); }],
      ['reçu en ligne', async (conversation: Conversation, _app: FastifyInstance, messageId: string) => { await arriveOnline(conversation, messageId); }],
    ] as const)('un message suivant, %s après la réouverture du partage, ne fait pas oublier ceux d’avant', async (_label, acknowledge) => {
      const setting = sharing();
      const conversation = await openConversation({ privacy: setting.privacy });
      const { app, write, receiptsTo } = conversation;
      const messageIds = [write(1), write(2)];
      await read(app, { messageIds });
      setting.set(true);

      const next = write(3);
      await acknowledge(conversation, app, next);

      expect(receiptsTo(AUTHOR).map(({ summary }) => summary.messageId)).toEqual([...messageIds, next]);
      expect(receiptsTo(AUTHOR).slice(0, 2).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }, { deliveredCount: 1, readCount: 1 }]);
      await read(app, { messageIds });
      expect(receiptsTo(AUTHOR)).toHaveLength(3);
    });

    it('tant que le partage reste coupé, l’accusé redondant reste muet et ne relit pas l’audience', async () => {
      const setting = sharing();
      const conversation = await openConversation({ privacy: setting.privacy });
      const messageIds = [conversation.write(1)];
      await read(conversation.app, { messageIds });
      const audience = jest.fn();
      conversation.disturb('participant', (table) => ({
        findMany: (args) => {
          if (Object.keys(args.select ?? {}).sort().join() === 'id,userId') audience();
          return table.findMany(args);
        },
      }));

      await read(conversation.app, { messageIds });

      expect(conversation.receiptsTo(AUTHOR)).toEqual([]);
      expect(audience).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['l’audience illisible', audienceOutage],
    ['l’émission refusée', emissionOutage],
    ['le réglage du lecteur illisible', settingsOutage],
  ] as const)('première diffusion perdue, %s', (_label, breakDown: (conversation: Conversation) => () => void) => {
    it('l’accusé suivant la redit, le troisième se tait', async () => {
      const conversation = await openConversation();
      const { app, write, receiptsTo } = conversation;
      const messageIds = [write(1)];
      const repair = breakDown(conversation);

      const lost = await read(app, { messageIds });
      expect([lost.statusCode, lost.json().data.markedCount, receiptsTo(AUTHOR)]).toEqual([200, 1, []]);
      repair();
      await read(app, { messageIds });
      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);

      await read(app, { messageIds });
      expect(receiptsTo(AUTHOR)).toHaveLength(1);
    });
  });

  it('la copie destinée au Sang du lecteur s’est perdue, seule : l’accusé suivant la lui rend', async () => {
    const conversation = await openConversation({ privacy: { [AUTHOR.user]: GHOST }, bonded: true });
    const { app, write, receiptsTo } = conversation;
    const messageIds = [write(1)];
    const repair = emissionOutage(conversation, (rooms) => rooms.join() === ROOMS.user(AUTHOR.user));

    await read(app, { messageIds });
    expect([receiptsTo(AUTHOR), receiptsTo(PEER).length]).toEqual([[], 1]);
    repair();
    await read(app, { messageIds });

    expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
  });

  it('les comptes message par message illisibles : seul le dernier est nommé, l’accusé suivant nomme les autres', async () => {
    const { app, write, receiptsTo } = await openConversation();
    const messageIds = [write(1), write(2), write(3)];
    const named = () => receiptsTo(AUTHOR).map(({ summary }) => summary.messageId);
    const counted = jest.spyOn(MessageReadStatusService.prototype, 'getConversationReadStatuses').mockRejectedValueOnce(new Error('base indisponible'));

    await read(app, { messageIds });
    counted.mockRestore();
    expect(named()).toEqual([messageIds[2]]);
    await read(app, { messageIds: [messageIds[2]] });

    expect(named().slice(1)).toEqual(messageIds);
  });

  it('répondre lit l’arriéré, et la relecture de ce lot tombe : l’accusé suivant le dit', async () => {
    const { app, io, prisma, service, write, receiptsTo, disturb } = await openConversation();
    const messageIds = [write(1), write(2)];
    const frozenSince = new Date();
    const frozenCount = await service.markMessagesAsRead(READER.participant, CONVERSATION, messageIds[1]);
    const repair = disturb('messageStatusEntry', (table) => ({ findMany: (args) => (args.where?.readAt?.gte ? outage() : table.findMany(args)) }));

    await expect(announceSenderBacklogRead({
      depsProvider: () => ({ io, prisma, readStatusService: service, privacyPreferencesService: new PrivacyPreferencesService(prisma as never) }) as never,
      frozenCount, frozenSince, participantId: READER.participant, conversationId: CONVERSATION, senderUserId: READER.user,
    })).rejects.toThrow('base indisponible');
    repair();
    pastDedupWindow();
    await openThread(app);
    await settled();

    expect(receiptsTo(AUTHOR).map((receipt) => ({ messageId: receipt.summary.messageId, ...counts(receipt) })))
      .toEqual(messageIds.map((messageId) => ({ messageId, deliveredCount: 1, readCount: 1 })));
  });

  it('ce qui est dû ne se relit pas : l’accusé du message suivant part quand même, et la dette reste', async () => {
    const conversation = await openConversation();
    const { app, write, receiptsTo, disturb } = conversation;
    const lost = write(1);
    const repairEmission = emissionOutage(conversation);
    await read(app, { messageIds: [lost] });
    repairEmission();
    const repair = disturb('messageStatusEntry', (table) => ({ findMany: (args) => (args.where?.OR ? outage() : table.findMany(args)) }));
    const named = () => receiptsTo(AUTHOR).map(({ summary }) => summary.messageId);

    const next = write(2);
    await read(app, { messageIds: [next] });
    expect(named()).toEqual([next]);
    repair();
    await read(app, { messageIds: [next] });

    expect(named().slice(1)).toEqual([lost, next]);
  });

  it.each([
    ['l’émission refusée', (conversation: Conversation) => emissionOutage(conversation, (rooms) => rooms.join() === ROOMS.user(AUTHOR.user))],
    ['l’audience illisible', audienceOutage],
  ] as const)('la lecture d’un fantôme destinée à son Sang s’est perdue, %s : l’accusé suivant la lui rend', async (_label, breakDown) => {
    const conversation = await openConversation({ privacy: { [READER.user]: GHOST }, bonded: true });
    const { app, write, receiptsTo } = conversation;
    const messageIds = [write(1)];
    const repair = breakDown(conversation);

    await read(app, { messageIds });
    expect(receiptsTo(AUTHOR)).toEqual([]);
    repair();
    await read(app, { messageIds });
    await read(app, { messageIds });

    expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
    expect(receiptsTo(PEER)).toEqual([]);
  });

  it('la remise d’un groupe, dite au nom d’un seul, est tombée : un autre destinataire qui rouvre son fil la redit', async () => {
    const conversation = await openConversation({ withGuest: true });
    const { app, write, receiptsTo, deliveredTo } = conversation;
    const arrived = write(1);
    const repair = emissionOutage(conversation);

    await arriveOnline(conversation, arrived, [READER.user, GUEST.participant]);
    expect([deliveredTo(READER), deliveredTo(GUEST), receiptsTo(AUTHOR)]).toEqual([[arrived], [arrived], []]);
    repair();
    await openThread(app, { 'x-session-token': 'guest-token' });
    await settled();

    expect(receiptsTo(AUTHOR).map((receipt) => ({ participantId: receipt.participantId, ...counts(receipt) })))
      .toEqual([{ participantId: GUEST.participant, deliveredCount: 2, readCount: 0 }]);
  });

  it('la remise automatique dont la diffusion est tombée se dit au prochain accusé du destinataire', async () => {
    const conversation = await openConversation();
    const { app, write, receiptsTo, deliveredTo } = conversation;
    const arrived = write(1);
    const repair = emissionOutage(conversation);

    await arriveOnline(conversation, arrived);
    expect([deliveredTo(READER), receiptsTo(AUTHOR)]).toEqual([[arrived], []]);
    repair();
    await post(app, 'mark-as-received');

    expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 0 }]);
  });

  describe('une écriture interrompue après avoir gravé', () => {
    it('la fin du gel tombe : la lecture gravée s’annonce quand même', async () => {
      const { app, write, receiptsTo, readBy, disturb } = await openConversation();
      write(1);
      const jumpedTo = write(2);
      disturb('messageStatusEntry', (table) => ({
        updateMany: (args) => (args.data?.exactReadAt ? outage() : table.updateMany(args)),
      }));

      const answer = await read(app, { messageIds: [jumpedTo] });

      expect(readBy(READER)).toEqual([jumpedTo]);
      expect(answer.json().data.markedCount).toBe(1);
      expect(receiptsTo(AUTHOR).map(({ summary }) => summary)).toEqual([expect.objectContaining({ messageId: jumpedTo, readCount: 1 })]);
    });

    it('l’accusé refusé en 500 a déjà gravé : son renvoi l’annonce', async () => {
      const { app, write, receiptsTo, readBy, disturb } = await openConversation();
      const seen = write(1);
      const repair = disturb('conversationReadCursor', (table) => ({
        updateMany: (args) => (args.data?.lastDeliveredMessageId ? outage() : table.updateMany(args)),
      }));

      expect((await read(app, { caughtUpToMessageId: seen })).statusCode).toBe(500);
      expect([readBy(READER), receiptsTo(AUTHOR)]).toEqual([[seen], []]);
      repair();
      expect((await read(app, { caughtUpToMessageId: seen })).statusCode).toBe(200);

      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
    });

    it('la remise d’un message attendu hors ligne tombe après avoir gravé : rouvrir le fil la dit', async () => {
      const { app, io, prisma, service, write, receiptsTo, deliveredTo, disturb } = await openConversation();
      const known = write(1);
      await openThread(app);
      await settled();
      const waited = write(2);
      const repair = disturb('conversationReadCursor', (table) => ({
        updateMany: (args) => (args.data?.lastDeliveredMessageId ? outage() : table.updateMany(args)),
      }));

      await emitDrainDeliveryReceipts(
        { io, prisma, readStatusService: service, privacyPreferencesService: new PrivacyPreferencesService(prisma as never) } as never,
        { readerKey: READER.user, isAnonymous: false, pending: [{ messageId: waited, conversationId: CONVERSATION, payload: {}, enqueuedAt: new Date().toISOString(), eventType: 'new' }] },
      );
      expect([deliveredTo(READER), receiptsTo(AUTHOR).map(({ summary }) => summary.messageId)]).toEqual([[known, waited], [known]]);
      repair();
      pastDedupWindow();
      await openThread(app);
      await settled();

      expect(receiptsTo(AUTHOR).slice(1).map((receipt) => ({ messageId: receipt.summary.messageId, ...counts(receipt) })))
        .toEqual([{ messageId: waited, deliveredCount: 1, readCount: 0 }]);
    });

    it('la passerelle a redémarré entre-temps : la remise que le renvoi achève suffit à l’annoncer', async () => {
      const { app, write, receiptsTo, disturb } = await openConversation();
      const messageIds = [write(1)];
      const repair = disturb('conversationReadCursor', (table) => ({
        updateMany: (args) => (args.data?.lastDeliveredMessageId ? outage() : table.updateMany(args)),
      }));

      expect((await read(app, { messageIds })).statusCode).toBe(500);
      forgetOwedReceipts();
      repair();
      await read(app, { messageIds });

      expect(receiptsTo(AUTHOR).map(counts)).toEqual([{ deliveredCount: 1, readCount: 1 }]);
    });
  });

  it('une lecture par position ne nomme que le dernier message : l’accusé exact d’un autre appareil nomme les autres, une fois', async () => {
    const { app, write, receiptsTo } = await openConversation();
    const messageIds = [write(1), write(2), write(3)];
    const named = () => receiptsTo(AUTHOR).map(({ summary }) => summary.messageId);

    await read(app, { caughtUpToMessageId: messageIds[2] });
    expect(named()).toEqual([messageIds[2]]);
    await read(app, { messageIds, caughtUpToMessageId: messageIds[2] });
    expect(named().slice(1)).toEqual(messageIds);

    await read(app, { messageIds, caughtUpToMessageId: messageIds[2] });
    expect(named()).toHaveLength(4);
  });

  it('lire un message de plus entre-temps ne fait pas oublier ceux que la première diffusion n’a pas nommés', async () => {
    const { app, write, receiptsTo } = await openConversation();
    const messageIds = [write(1), write(2), write(3)];
    const named = () => receiptsTo(AUTHOR).map(({ summary }) => summary.messageId);

    await read(app, { caughtUpToMessageId: messageIds[2] });
    const next = write(4);
    await read(app, { messageIds: [next] });
    expect(named()).toEqual([messageIds[2], next]);
    await read(app, { messageIds });

    expect(named().slice(2)).toEqual(messageIds);
  });

  it('la remise dite par la page de messages part toujours avant la lecture qui la suit', async () => {
    const { app, write, receiptsTo, readBy, disturb } = await openConversation();
    const seen = write(1);
    const gate: { open?: () => void; reached?: () => void } = {};
    const released = new Promise<void>((resolve) => { gate.open = resolve; });
    const reached = new Promise<void>((resolve) => { gate.reached = resolve; });
    let isFirst = true;
    disturb('userMessageDeletion', () => ({
      findMany: async (args) => {
        if (!isFirst || !args.where?.messageId?.in || args.where.userId) return [];
        isFirst = false;
        gate.reached?.();
        await released;
        return [];
      },
    }));

    await openThread(app);
    await reached;
    const reading = read(app, { caughtUpToMessageId: seen });
    await settled();
    expect(readBy(READER)).toEqual([seen]);
    gate.open?.();
    await reading;
    await settled();

    expect(receiptsTo(AUTHOR).map((receipt) => ({ type: receipt.type, ...counts(receipt) }))).toEqual([
      { type: 'received', deliveredCount: 1, readCount: 0 },
      { type: 'read', deliveredCount: 1, readCount: 1 },
    ]);
  });
});
