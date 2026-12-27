/**
 * Chaque message relançait six requêtes par lecteur connecté, toutes à la fois, pour graver la même remise (#26466).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import { autoDeliverToOnlineRecipients, UNIT_RECEIPTS_IN_FLIGHT } from '../autoDeliveryReceipt';

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const CONVERSATION = id(1, 1);
const MESSAGE = id(4, 2);
const SENDER = { id: id(3, 0xffff), userId: id(5, 0xffff) };
const readers = Array.from({ length: 50 }, (_, n) => ({ id: id(3, n), userId: id(5, n) }));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const deliver = async ({ grouped }: { grouped: (participantIds: readonly string[]) => Promise<ReadonlySet<string>> }) => {
  const flights = { now: 0, peak: 0 };
  const one = jest.fn(async (_participantId: string, _conversationId: string, _messageId: string) => {
    flights.now += 1;
    flights.peak = Math.max(flights.peak, flights.now);
    await wait(1);
    flights.now -= 1;
    return 1;
  });
  const markReceivedTogether = jest.fn(async ({ participantIds }: { conversationId: string; messageId: string; participantIds: readonly string[] }) => grouped(participantIds));
  const emit = jest.fn();
  const room = { to: () => room, emit };
  await autoDeliverToOnlineRecipients(
    {
      io: room,
      prisma: { participant: { findMany: async () => [SENDER, ...readers] } },
      connectedUsers: new Map([SENDER, ...readers].map(({ userId }) => [userId, {}])),
      readStatusService: {
        markMessagesAsReceived: one,
        markReceivedTogether,
        getConversationReadStatuses: async () => new Map([[MESSAGE, { totalMembers: 51, receivedCount: 50, readCount: 0, readByAllAt: null }]]),
        getLatestMessageSummary: async () => null,
      },
      privacyPreferencesService: {
        getPreferencesForUsers: async (users: ReadonlyArray<{ id: string }>) => new Map(users.map((user) => [user.id, { showReadReceipts: true }])),
        shouldShowReadReceipts: async () => true,
        readersWithholdingTrace: async () => new Set<string>(),
      },
    } as never,
    { id: MESSAGE, senderId: SENDER.id },
    CONVERSATION
  );
  return { one, markReceivedTogether, flights, events: emit.mock.calls.map(([event]) => event) };
};

describe('la remise à cinquante lecteurs connectés', () => {
  it('se grave ensemble : aucun accusé unitaire, et l’accusé part', async () => {
    const { one, markReceivedTogether, events } = await deliver({ grouped: async (ids) => new Set(ids) });

    expect(markReceivedTogether).toHaveBeenCalledTimes(1);
    expect(markReceivedTogether).toHaveBeenCalledWith({
      conversationId: CONVERSATION, messageId: MESSAGE, participantIds: readers.map((reader) => reader.id) });
    expect(one).not.toHaveBeenCalled();
    expect(events).toContain('read-status:updated');
  });

  it('laisse à l’accusé unitaire celui que le groupe n’a pas gravé', async () => {
    const late = readers[7]!.id;
    const { one, events } = await deliver({ grouped: async (ids) => new Set(ids.filter((participantId) => participantId !== late)) });

    expect(one.mock.calls).toEqual([[late, CONVERSATION, MESSAGE]]);
    expect(events).toContain('read-status:updated');
  });

  it('reprend tout le monde un par un si le groupe tombe, sans dépasser la borne', async () => {
    const { one, flights, events } = await deliver({ grouped: async () => { throw new Error('élection'); } });

    expect(one).toHaveBeenCalledTimes(50);
    expect(flights.peak).toBeLessThanOrEqual(UNIT_RECEIPTS_IN_FLIGHT);
    expect(events).toContain('read-status:updated');
  });
});
