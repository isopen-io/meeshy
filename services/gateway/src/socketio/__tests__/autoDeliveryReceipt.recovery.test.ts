/**
 * #26650 — le client d'une passerelle qui annonce `auto-delivery` n'envoie plus son accusé : une remise que la passerelle
 * n'a pas écrite n'a plus personne pour la rattraper. Elle se reprend donc ici, un nombre borné de fois.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { autoDeliverToOnlineRecipients, RECEIPT_RETRY_DELAYS_MS } from '../autoDeliveryReceipt';

const CONVERSATION = '507f1f77bcf86cd799439c01';
const MESSAGE = '507f1f77bcf86cd799439d01';
const person = (n: number) => ({ id: `507f1f77bcf86cd79943900${n}`, userId: `507f1f77bcf86cd79943910${n}` });
const [SENDER, ANA, BEN] = [person(0), person(1), person(2)] as const;
const ALL_DELAYS = RECEIPT_RETRY_DELAYS_MS.reduce((total, delay) => total + delay, 0);

/** Les écritures de `ANA` tombent `failures` fois, puis passent. */
function world({ failures }: { readonly failures: number }) {
  let left = failures;
  const receipt = jest.fn(async (participantId: string, _conversationId: string, _messageId: string) => {
    if (participantId === ANA.id && left > 0) { left -= 1; throw new Error('mongo down'); }
    return 1;
  });
  const emit = jest.fn();
  const room = { to: () => room, emit };
  const deps = {
    io: room,
    prisma: { participant: { findMany: async () => [SENDER, ANA, BEN] } },
    connectedUsers: new Map([SENDER, ANA, BEN].map(({ userId }) => [userId, {}])),
    readStatusService: {
      markMessagesAsReceived: receipt,
      markReceivedTogether: async () => new Set<string>(),
      getConversationReadStatuses: async () => new Map([[MESSAGE, { totalMembers: 3, receivedCount: 2, readCount: 0, readByAllAt: null }]]),
      getLatestMessageSummary: async () => null,
    },
    privacyPreferencesService: {
      getPreferencesForUsers: async (users: ReadonlyArray<{ id: string }>) => new Map(users.map((user) => [user.id, { showReadReceipts: true }])),
      shouldShowReadReceipts: async () => true,
      readersWithholdingTrace: async () => new Set<string>(),
    },
  };
  const writesOf = (reader: { readonly id: string }) => receipt.mock.calls.filter(([id]) => id === reader.id).length;
  const announced = () => emit.mock.calls.filter(([event]) => event === 'read-status:updated').map(([, data]) => (data as { participantId: string }).participantId);
  const deliver = (among?: readonly string[]) => autoDeliverToOnlineRecipients(deps as never, { id: MESSAGE, senderId: SENDER.id }, CONVERSATION, among);
  return { deliver, writesOf, announced };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('une remise que la base a refusée', () => {
  it('se reprend seule, pour la seule personne manquée, et l’auteur l’apprend', async () => {
    const { deliver, writesOf, announced } = world({ failures: 2 });
    await deliver();
    expect(announced()).toEqual([BEN.id]);

    await jest.advanceTimersByTimeAsync(ALL_DELAYS);

    expect(writesOf(ANA)).toBe(3);
    expect(writesOf(BEN)).toBe(1);
    expect(announced()).toEqual([BEN.id, ANA.id]);
  });

  it('s’abandonne après la dernière reprise', async () => {
    const { deliver, writesOf, announced } = world({ failures: Number.POSITIVE_INFINITY });
    await deliver();
    await jest.advanceTimersByTimeAsync(ALL_DELAYS * 10);

    expect(writesOf(ANA)).toBe(1 + RECEIPT_RETRY_DELAYS_MS.length);
    expect(announced()).toEqual([BEN.id]);
  });

  it('écrite du premier coup, elle ne se reprend pas', async () => {
    const { deliver, writesOf } = world({ failures: 0 });
    await deliver();
    await jest.advanceTimersByTimeAsync(ALL_DELAYS);
    expect(writesOf(ANA)).toBe(1);
  });
});

describe('une ligne remise à quelques personnes seulement', () => {
  it('n’est accusée que pour elles', async () => {
    const { deliver, writesOf, announced } = world({ failures: 0 });
    await deliver([BEN.id]);
    expect([writesOf(ANA), writesOf(BEN)]).toEqual([0, 1]);
    expect(announced()).toEqual([BEN.id]);
  });
});
