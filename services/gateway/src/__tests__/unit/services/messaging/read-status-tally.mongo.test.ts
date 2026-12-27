/**
 * Les compteurs d'un grand salon se comptent dans la base, et valent EXACTEMENT
 * ce que rend la lecture ligne à ligne (#26457).
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { readConversationReadStatuses, summarizeMessage, summaryTraceGate, type ReadStatusSummaryRow } from '../../../../services/messaging/readStatusSummaries';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const SALON = id('c', 1);
const MEMBERS = 260;
const ACCOUNTS = 250;
const CUTOVER = '2026-09-22T00:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(CUTOVER) + minutes * 60_000);
const seat = (n: number) => id('b', n);
const account = (n: number) => id('a', n);

/** Le message n° 1 précède la bascule ; le n° 2 porte un accusé de son propre auteur. */
const MESSAGES = Array.from({ length: 6 }, (_, n) => ({ id: id('d', n + 1), senderId: seat(n + 1), createdAt: at(n === 0 ? -60 : n * 60) }));

/** Toutes les formes d'une ligne : remise seule, réception seule, lecture seule, rien, champs absents. */
const entryOf = (message: (typeof MESSAGES)[number], m: number, n: number) => {
  const instant = (offset: number) => new Date(message.createdAt.getTime() + n * 1_000 + offset);
  const shape = (n + m) % 6;
  return {
    messageId: message.id, conversationId: SALON, participantId: seat(n),
    ...(shape === 0 || shape === 3 ? { deliveredAt: instant(1) } : {}),
    ...(shape === 1 || shape === 3 ? { receivedAt: instant(2) } : {}),
    ...(shape === 2 || shape === 3 ? { readAt: instant(3) } : {}),
    ...(shape === 4 ? { deliveredAt: null, receivedAt: null, readAt: null } : {}),
  };
};

describeWithMongod('les compteurs d’accusés d’un grand salon', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  const { EXACT_READ_TRACKING_SINCE } = process.env;

  beforeAll(async () => {
    process.env.EXACT_READ_TRACKING_SINCE = CUTOVER;
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('accuses'));
    await prisma.$runCommandRaw({ createIndexes: 'MessageStatusEntry', indexes: [{ key: { messageId: 1, participantId: 1 }, name: 'message_participant' }] });
    await prisma.conversation.create({ data: { id: SALON, identifier: 'salon', type: 'group' } });
    await prisma.participant.createMany({ data: Array.from({ length: MEMBERS }, (_, n) => ({
      id: seat(n + 1), conversationId: SALON, type: n < ACCOUNTS ? 'user' : 'anonymous', displayName: `Membre ${n + 1}`, role: 'member', permissions: {},
      isActive: n % 50 !== 49, ...(n < ACCOUNTS ? { userId: account(n + 1) } : {}),
    })) as never });
    await prisma.userPreferences.createMany({ data: [
      ...[20, 21].map((n) => ({ userId: account(n), privacy: { showReadReceipts: false, showDeliveryReceipts: true } })),
      { userId: account(22), privacy: { showReadReceipts: false } },
      ...[30, 31].map((n) => ({ userId: account(n), privacy: { showDeliveryReceipts: false } })),
    ] as never });
    await prisma.message.createMany({ data: MESSAGES.map((message) => ({ ...message, conversationId: SALON, content: 'mot', originalLanguage: 'fr', deletedAt: null })) as never });
    const rows = MESSAGES.flatMap((message, m) => Array.from({ length: MEMBERS }, (_, n) => entryOf(message, m, n + 1))
      .filter(({ participantId }) => participantId !== message.senderId || m === 1));
    await prisma.messageStatusEntry.createMany({ data: rows as never });
    await prisma.conversationReadCursor.createMany({ data: Array.from({ length: MEMBERS }, (_, n) => ({ conversationId: SALON, participantId: seat(n + 1), lastReadAt: at(n - 100), lastDeliveredAt: at(n - 50) })) as never });
  });
  afterAll(async () => {
    if (EXACT_READ_TRACKING_SINCE === undefined) delete process.env.EXACT_READ_TRACKING_SINCE;
    else process.env.EXACT_READ_TRACKING_SINCE = EXACT_READ_TRACKING_SINCE;
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** La loi, appliquée ligne à ligne sur tout ce que la base contient. */
  const lineByLine = async (viewerUserId: string | null): Promise<Record<string, ReadStatusSummaryRow>> => {
    const participants = await prisma.participant.findMany({ where: { conversationId: SALON, isActive: true }, select: { id: true, userId: true } });
    const cursors = await prisma.conversationReadCursor.findMany({ where: { conversationId: SALON } });
    const entries = await prisma.messageStatusEntry.findMany({ where: { conversationId: SALON } });
    const gate = await summaryTraceGate(prisma, participants, viewerUserId);
    return Object.fromEntries(MESSAGES.map((message) => [message.id, summarizeMessage({
      message, gate,
      activeParticipantIds: new Set(participants.map((participant) => participant.id)),
      cursors: new Map(cursors.map((cursor) => [cursor.participantId, cursor])),
      frozen: new Map(entries.filter((entry) => entry.messageId === message.id).map((entry) => [entry.participantId, entry])),
    })]));
  };

  it.each([
    ['un éventail, sans lecteur nommé', null],
    ['un lecteur qui partage tout', account(5)],
    ['un lecteur qui tait sa lecture', account(20)],
    ['un lecteur qui tait sa remise', account(30)],
  ])('%s : les mêmes compteurs et les mêmes instants', async (_, viewerUserId) => {
    const served = await readConversationReadStatuses(prisma, SALON, MESSAGES.map((message) => message.id), null, { viewerUserId });

    expect(Object.fromEntries(served)).toEqual(await lineByLine(viewerUserId));
  });

  it('ne rapporte pas une ligne par lecteur', async () => {
    const recent = MESSAGES.slice(2).map((message) => message.id);
    const read = jest.spyOn(prisma.messageStatusEntry, 'findMany');
    const cursors = jest.spyOn(prisma.conversationReadCursor, 'findMany');

    await readConversationReadStatuses(prisma, SALON, recent, null, { viewerUserId: account(5) });

    const rows = await Promise.all(read.mock.results.map(({ value }) => value as Promise<readonly unknown[]>));
    expect(rows.flat()).toHaveLength(0);
    expect(cursors).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });
});
