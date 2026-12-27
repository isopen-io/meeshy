/**
 * Graver une remise ensemble laisse, sur une base réelle, exactement ce que l'accusé unitaire laisse (#26466).
 *
 * Deux conversations jumelles, les mêmes lecteurs dans les mêmes états : l'une passe par l'accusé unitaire seul,
 * l'autre par le groupe puis l'accusé unitaire pour ceux qu'il a laissés.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { consumeAfterReadMessages } from '../../../services/messaging/consumeAfterReadMessages';
import { recordViewOnceConsumption } from '../../../services/messaging/recordViewOnceConsumption';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const START = Date.parse('2026-12-20T10:00:00.000Z');
const at = (n: number): Date => new Date(START + n * 1000);
const NEWEST = 5;
const [ALONE, TOGETHER] = [1, 2];

/** Un état de lecteur : son curseur, et ce que la ligne du message neuf porte déjà. */
type Reader = { readonly cursor?: Record<string, unknown>; readonly entry?: Record<string, unknown>; readonly wrote?: number };
const READERS: Readonly<Record<string, Reader>> = {
  'à jour': { cursor: { lastDeliveredMessageId: 4, lastDeliveredMessageCreatedAt: at(4), lastDeliveredAt: at(4) } },
  'à jour, lu avant d’être remis': {
    cursor: { lastDeliveredMessageId: 4, lastDeliveredMessageCreatedAt: at(4), lastDeliveredAt: at(4) }, entry: { readAt: at(6) } },
  'à jour, déjà remis': {
    cursor: { lastDeliveredMessageId: 4, lastDeliveredMessageCreatedAt: at(4), lastDeliveredAt: at(4) },
    entry: { deliveredAt: at(5), receivedAt: at(5), readAt: null } },
  'ancien curseur, sans position': { cursor: { lastDeliveredMessageId: 4, lastDeliveredAt: at(4.5) } },
  'curseur né d’une lecture, jamais remis': { cursor: { lastReadMessageId: 4, lastReadMessageCreatedAt: at(4), lastReadAt: at(4) } },
  'en retard de trois': { cursor: { lastDeliveredMessageId: 1, lastDeliveredMessageCreatedAt: at(1), lastDeliveredAt: at(1) } },
  'sans curseur': {},
  'déjà plus loin': { cursor: { lastDeliveredMessageId: 5, lastDeliveredMessageCreatedAt: at(9), lastDeliveredAt: at(9) } },
  'auteur du message précédent': { cursor: { lastDeliveredMessageId: 3, lastDeliveredMessageCreatedAt: at(3), lastDeliveredAt: at(3) }, wrote: 4 },
};
const names = Object.keys(READERS);

describeWithMongod('graver une remise ensemble', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let service: MessageReadStatusService;

  const messageId = (conversation: number, n: number) => id(0x40 + conversation, n);
  const readerId = (conversation: number, rank: number) => id(0x30 + conversation, rank);
  const readerIds = (conversation: number) => names.map((_, rank) => readerId(conversation, rank));

  const seed = async (conversation: number, more: Record<string, unknown> = {}) => {
    const conversationId = id(1, conversation);
    await prisma.conversation.create({ data: { id: conversationId, identifier: `fil-${conversation}`, type: 'group', title: 'Fil' } as never });
    const permissions = { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true };
    await prisma.participant.createMany({ data: [...readerIds(conversation), id(0x30 + conversation, 0xff)].map((participantId) => ({
      id: participantId, conversationId, type: 'user', displayName: 'x', permissions, joinedAt: at(0) })) as never });
    await prisma.message.createMany({ data: Array.from({ length: NEWEST }, (_, n) => {
      const author = names.findIndex((name) => READERS[name]!.wrote === n + 1);
      return { id: messageId(conversation, n + 1), conversationId, senderId: author >= 0 ? readerId(conversation, author) : id(0x30 + conversation, 0xff),
        content: 'mot', originalLanguage: 'fr', createdAt: at(n + 1), deletedAt: null, ...(n + 1 === NEWEST ? more : {}) };
    }) as never });
    const named = (cursor: Record<string, unknown>) => Object.fromEntries(Object.entries(cursor).map(([key, value]) =>
      [key, typeof value === 'number' ? messageId(conversation, value) : value]));
    for (const [rank, name] of names.entries()) {
      const { cursor, entry } = READERS[name]!;
      if (cursor) await prisma.conversationReadCursor.create({ data: { conversationId, participantId: readerId(conversation, rank), ...named(cursor) } as never });
      if (entry) await prisma.messageStatusEntry.create({ data: { messageId: messageId(conversation, NEWEST), conversationId, participantId: readerId(conversation, rank), ...entry } as never });
    }
  };

  /** Ce que la base garde, sans les heures de traitement (« gravé » ou « vide ») ni les identifiants propres au fil. */
  const kept = async (conversation: number) => {
    const conversationId = id(1, conversation);
    const [cursors, entries] = await Promise.all([
      prisma.conversationReadCursor.findMany({ where: { conversationId } }), prisma.messageStatusEntry.findMany({ where: { conversationId } })]);
    const rank = (value: string | null) => (value ? parseInt(value.slice(4), 16) : null);
    const engraved = (date: Date | null) => (date === null ? 'vide' : date.getTime() > at(100).getTime() ? 'gravé' : date.toISOString());
    return names.map((name, reader) => {
      const cursor = cursors.find((row) => rank(row.participantId) === reader);
      return { name,
        cursor: cursor && { delivered: rank(cursor.lastDeliveredMessageId), position: cursor.lastDeliveredMessageCreatedAt, clock: engraved(cursor.lastDeliveredAt),
          read: rank(cursor.lastReadMessageId), unread: cursor.unreadCount, version: cursor.version },
        entries: entries.filter((row) => rank(row.participantId) === reader).sort((a, b) => a.messageId.localeCompare(b.messageId))
          .map((row) => ({ message: rank(row.messageId), delivered: engraved(row.deliveredAt), received: engraved(row.receivedAt), read: engraved(row.readAt) })) };
    });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('remise')) as unknown as PrismaClient;
    await prisma.$runCommandRaw({ createIndexes: 'MessageStatusEntry', indexes: [{ key: { messageId: 1, participantId: 1 }, name: 'ligne', unique: true }] });
    await prisma.$runCommandRaw({ createIndexes: 'ConversationReadCursor', indexes: [{ key: { conversationId: 1, participantId: 1 }, name: 'curseur', unique: true }] });
    service = new MessageReadStatusService(prisma);
  });
  afterAll(async () => {
    await (prisma as unknown as { $disconnect: () => Promise<void> } | undefined)?.$disconnect();
    await mongo?.stop();
  });

  it('laisse les mêmes lignes et les mêmes curseurs que l’accusé unitaire, état par état', async () => {
    await seed(ALONE);
    await seed(TOGETHER);
    for (const participantId of readerIds(ALONE)) await service.markMessagesAsReceived(participantId, id(1, ALONE), messageId(ALONE, NEWEST));

    const together = await service.markReceivedTogether({
      conversationId: id(1, TOGETHER), messageId: messageId(TOGETHER, NEWEST), participantIds: readerIds(TOGETHER) });
    for (const participantId of readerIds(TOGETHER).filter((reader) => !together.has(reader)))
      await service.markMessagesAsReceived(participantId, id(1, TOGETHER), messageId(TOGETHER, NEWEST));

    expect(names.filter((_, rank) => together.has(readerId(TOGETHER, rank)))).toEqual(names.slice(0, 4));
    expect(await kept(TOGETHER)).toEqual(await kept(ALONE));
  });

  it('un accusé qui suit la remise groupée ne refait pas le travail', async () => {
    await seed(3);
    await service.markReceivedTogether({ conversationId: id(1, 3), messageId: messageId(3, NEWEST), participantIds: readerIds(3) });
    const reads = jest.spyOn(prisma.conversationReadCursor, 'findUnique');

    expect(await service.markMessagesAsReceived(readerId(3, 0), id(1, 3), messageId(3, NEWEST))).toBe(0);
    expect(reads).not.toHaveBeenCalled();
    reads.mockRestore();
  });

  it.each([
    ['éphémère', { ephemeralDuration: 60 }],
    ['supprimé', { deletedAt: at(6) }],
  ])('ne grave rien d’un message %s : son accusé a d’autres effets', async (_name, more) => {
    const conversation = 4 + Object.keys(more).length + ('deletedAt' in more ? 1 : 0);
    await seed(conversation, more);

    expect(await service.markReceivedTogether({
      conversationId: id(1, conversation), messageId: messageId(conversation, NEWEST), participantIds: readerIds(conversation) })).toEqual(new Set());
  });

  it('deux passerelles qui remettent le même message : une ligne par lecteur, et personne n’est perdu', async () => {
    await seed(8);
    const once = () => service.markReceivedTogether({ conversationId: id(1, 8), messageId: messageId(8, NEWEST), participantIds: readerIds(8) });

    const [first, second] = await Promise.all([once(), once()]);

    const entries = await prisma.messageStatusEntry.findMany({ where: { conversationId: id(1, 8), messageId: messageId(8, NEWEST) } });
    expect(new Set(entries.map((row) => row.participantId)).size).toBe(entries.length);
    expect(entries.filter((row) => row.deliveredAt !== null).map((row) => row.participantId).sort()).toEqual([...new Set([...first, ...second])].sort());
    expect(new Set([...first, ...second]).size).toBe(4);
  });

  it('un curseur qui avance pendant la remise groupée ne recule pas', async () => {
    await seed(9);
    const conversationId = id(1, 9);
    const newer = { id: messageId(9, NEWEST + 1), conversationId, senderId: id(0x39, 0xff), content: 'mot', originalLanguage: 'fr', createdAt: at(NEWEST + 1), deletedAt: null };
    await prisma.message.create({ data: newer as never });
    const overtaken = new Proxy(prisma, { get: (target, key) => key !== '$runCommandRaw' ? Reflect.get(target, key) as unknown : async (command: never) => {
      await target.conversationReadCursor.updateMany({ where: { conversationId, participantId: readerId(9, 0) },
        data: { lastDeliveredMessageId: newer.id, lastDeliveredMessageCreatedAt: newer.createdAt, lastDeliveredAt: at(NEWEST + 2) } });
      return target.$runCommandRaw(command);
    } });

    await new MessageReadStatusService(overtaken).markReceivedTogether({ conversationId, messageId: messageId(9, NEWEST), participantIds: readerIds(9) });

    const { lastDeliveredMessageId } = await prisma.conversationReadCursor.findFirstOrThrow({ where: { conversationId, participantId: readerId(9, 0) } });
    expect(lastDeliveredMessageId).toBe(newer.id);
  });

  /** Le même client, devancé une fois : la remise groupée grave ses lignes entre la lecture et l'écriture d'un accusé. */
  const overtakenBy = (deliver: () => Promise<unknown>, creation: 'createMany' | 'create' = 'createMany'): PrismaClient => {
    let pending = true;
    const entries = new Proxy(prisma.messageStatusEntry, { get: (model, method) => method !== creation ? Reflect.get(model, method) as unknown : async (args: never) => {
      if (pending) { pending = false; await deliver(); }
      return (model[creation] as (args: never) => Promise<unknown>)(args);
    } });
    return new Proxy(prisma, { get: (target, key) => (key === 'messageStatusEntry' ? entries : Reflect.get(target, key)) as unknown });
  };
  const entryOf = (conversation: number, n: number) =>
    prisma.messageStatusEntry.findFirst({ where: { messageId: messageId(conversation, n), participantId: readerId(conversation, 0) }, select: { readAt: true, deliveredAt: true, viewedOnceAt: true, ephemeralExpiresAt: true } });

  it('une lecture que la remise groupée devance se grave quand même', async () => {
    await seed(10);
    const conversationId = id(1, 10);
    const newest = messageId(10, NEWEST);
    const reading = new MessageReadStatusService(overtakenBy(() => service.markReceivedTogether({ conversationId, messageId: newest, participantIds: readerIds(10) })));

    expect(await reading.markMessagesAsRead(readerId(10, 0), conversationId, newest, { messageIds: [newest] })).toBe(1);

    expect(await entryOf(10, NEWEST)).toMatchObject({ readAt: expect.any(Date), deliveredAt: expect.any(Date) });
  });

  it('un accusé de deux messages, dont l’un vient d’être remis en groupe, grave l’autre', async () => {
    await seed(11);
    const conversationId = id(1, 11);
    await prisma.message.create({ data: { id: messageId(11, NEWEST + 1), conversationId, senderId: id(0x3b, 0xff), content: 'mot', originalLanguage: 'fr', createdAt: at(NEWEST + 1), deletedAt: null } as never });
    // La remise groupée a lu les curseurs avant cet accusé : elle pose sa ligne maintenant.
    const receiving = new MessageReadStatusService(overtakenBy(() => prisma.messageStatusEntry.create({ data: {
      messageId: messageId(11, NEWEST), conversationId, participantId: readerId(11, 0), deliveredAt: at(NEWEST), receivedAt: at(NEWEST), readAt: null } })));

    await receiving.markMessagesAsReceived(readerId(11, 0), conversationId, messageId(11, NEWEST + 1));

    expect(await entryOf(11, NEWEST + 1)).toMatchObject({ readAt: null, deliveredAt: expect.any(Date) });
  });

  it('une vue unique ouverte pendant la remise groupée reste ouverte une seule fois', async () => {
    await seed(12, { isViewOnce: true });
    const opening = { conversationId: id(1, 12), messageId: messageId(12, NEWEST), participantId: readerId(12, 0), currentViewOnceCount: 0, at: at(NEWEST + 1) };
    const overtaken = overtakenBy(() => service.markReceivedTogether({ ...opening, participantIds: readerIds(12) }), 'create');

    expect(await recordViewOnceConsumption(overtaken, opening)).toEqual({ viewOnceCount: 1, firstConsumption: true });
    expect(await recordViewOnceConsumption(prisma, { ...opening, currentViewOnceCount: 1 })).toEqual({ viewOnceCount: 1, firstConsumption: false });

    expect(await entryOf(12, NEWEST)).toEqual({ readAt: null, deliveredAt: expect.any(Date), viewedOnceAt: at(NEWEST + 1), ephemeralExpiresAt: null });
  });

  it('un message à faire disparaître après lecture, quitté pendant la remise groupée, disparaît quand même', async () => {
    await seed(13, { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ });
    const conversationId = id(1, 13);
    const newest = messageId(13, NEWEST);
    const overtaken = overtakenBy(() => service.markReceivedTogether({ conversationId, messageId: newest, participantIds: readerIds(13) }), 'create');

    const { consumed } = await consumeAfterReadMessages(overtaken, { conversationId, participantId: readerId(13, 0), messageIds: [newest], now: at(NEWEST + 1) });

    expect(consumed).toEqual([newest]);
    expect(await entryOf(13, NEWEST)).toEqual({ readAt: null, deliveredAt: expect.any(Date), viewedOnceAt: null, ephemeralExpiresAt: at(NEWEST + 1) });
  });

  it('écrit les mêmes champs, du même type, que l’accusé unitaire', async () => {
    const fieldsOf = async (collection: string, conversation: number, reader: number) => {
      const { cursor } = await prisma.$runCommandRaw({ aggregate: collection, cursor: {}, pipeline: [
        { $match: { conversationId: { $oid: id(1, conversation) }, participantId: { $oid: readerId(conversation, reader) },
          ...(collection === 'MessageStatusEntry' ? { messageId: { $oid: messageId(conversation, NEWEST) } } : {}) } },
        { $project: { _id: 0, fields: { $map: { input: { $objectToArray: '$$ROOT' }, in: { $concat: ['$$this.k', ':', { $type: '$$this.v' }] } } } } },
      ] } as never) as unknown as { readonly cursor: { readonly firstBatch: ReadonlyArray<{ readonly fields: readonly string[] }> } };
      return cursor.firstBatch.map(({ fields }) => [...fields].sort());
    };

    for (const collection of ['MessageStatusEntry', 'ConversationReadCursor'])
      for (const reader of [0, 1, 2, 3]) expect(await fieldsOf(collection, TOGETHER, reader)).toEqual(await fieldsOf(collection, ALONE, reader));
  });

  it('au milieu des accusés et des lectures des mêmes lecteurs, ne perd ni une remise ni une lecture', async () => {
    const conversationId = id(1, 20);
    const newest = id(0x60, 2);
    const readers = Array.from({ length: 60 }, (_, n) => id(0x50, n));
    await prisma.conversation.create({ data: { id: conversationId, identifier: 'fil-20', type: 'group', title: 'Fil' } as never });
    await prisma.message.createMany({ data: [1, 2].map((n) => ({
      id: id(0x60, n), conversationId, senderId: id(0x50, 0xff), content: 'mot', originalLanguage: 'fr', createdAt: at(n), deletedAt: null })) as never });
    await prisma.conversationReadCursor.createMany({ data: readers.map((participantId) => ({
      conversationId, participantId, lastDeliveredMessageId: id(0x60, 1), lastDeliveredMessageCreatedAt: at(1), lastDeliveredAt: at(1) })) as never });

    const outcomes = await Promise.allSettled([
      service.markReceivedTogether({ conversationId, messageId: newest, participantIds: readers }),
      ...readers.slice(0, 30).map((participantId) => service.markMessagesAsRead(participantId, conversationId, newest)),
      service.markReceivedTogether({ conversationId, messageId: newest, participantIds: readers }),
    ]);

    expect(outcomes.filter(({ status }) => status === 'rejected')).toEqual([]);
    const entries = await prisma.messageStatusEntry.findMany({ where: { conversationId, messageId: newest } });
    expect(entries).toHaveLength(60);
    expect(entries.filter((row) => row.readAt !== null)).toHaveLength(30);
    expect(entries.filter((row) => row.deliveredAt === null && row.readAt === null)).toEqual([]);
    const cursors = await prisma.conversationReadCursor.findMany({ where: { conversationId } });
    expect(cursors.filter((row) => row.lastReadMessageId === newest)).toHaveLength(30);
  });
});
