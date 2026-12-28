/**
 * Le badge d'un push relisait une fenêtre de messages PAR conversation du destinataire (#26453).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import { computeConversationUnreadState, UNREAD_STATES_IN_FLIGHT } from '../../../services/notifications/conversationUnreadBadge';
import { NOTIFICATION_FANOUT_CONCURRENCY } from '../../../services/notifications/notificationFanOutBudget';
import { aggregateUnreadOver } from '../../helpers/unread-aggregate-double';

const READER = '507f1f77bcf86cd799439011';
const READ_UP_TO = new Date('2026-12-20T00:00:00.000Z');
const conversationIds = Array.from({ length: 120 }, (_, i) => (0x700000 + i).toString(16).padStart(24, '5'));
const participantOf = (conversationId: string) => conversationId.replace(/^5/, '6');

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const base = ({ delayMs = 0 }: { delayMs?: number } = {}) => {
  const lone = [{ id: 'm', createdAt: new Date('2026-12-21T00:00:00.000Z'), senderId: 'someone-else' }];
  const flights = { now: 0, peak: 0 };
  const participants = conversationIds.map((conversationId) => ({
    id: participantOf(conversationId), userId: READER, conversationId, joinedAt: null }));
  const findMany = jest.fn(async () => lone);
  const aggregateRaw = jest.fn(aggregateUnreadOver(findMany as never));
  const prisma = {
    participant: { findMany: jest.fn(async () => participants) },
    conversationReadCursor: {
      findMany: jest.fn(async () => participants.map(({ id }) => ({ participantId: id, lastReadAt: READ_UP_TO, lastReadMessageCreatedAt: READ_UP_TO }))),
    },
    userConversationPreferences: {
      findMany: jest.fn(async ({ where }: { where: { isMuted?: boolean } }) => {
        if (!where.isMuted) return [];
        flights.now += 1;
        flights.peak = Math.max(flights.peak, flights.now);
        await wait(delayMs);
        flights.now -= 1;
        return [];
      }),
    },
    userMessageDeletion: { findMany: jest.fn(async () => []) },
    message: { findMany: jest.fn(async () => lone), aggregateRaw },
  };
  return { prisma, flights };
};

describe('le non-lu d’un destinataire se compte par lot (#26453)', () => {
  it('cent vingt conversations : une seule lecture de messages, et le même badge', async () => {
    const { prisma } = base();

    const state = await computeConversationUnreadState(prisma as never, READER);

    expect(state.badge).toBe(120);
    expect(prisma.message.aggregateRaw).toHaveBeenCalledTimes(1);
    expect(prisma.message.findMany).not.toHaveBeenCalled();
  });

  it('les participations se lisent une fois, et la muette ne se compte pas (#26466)', async () => {
    const { prisma } = base();
    const muted = conversationIds[7];
    prisma.userConversationPreferences.findMany.mockImplementation((async ({ where }: { where: { isMuted?: boolean } }) =>
      (where.isMuted ? [{ conversationId: muted }] : [])) as never);

    const state = await computeConversationUnreadState(prisma as never, READER);

    expect(state.badge).toBe(119);
    expect(state.byConversation.has(muted)).toBe(false);
    expect(prisma.participant.findMany).toHaveBeenCalledTimes(1);
    const { select } = (prisma.participant.findMany.mock.calls as unknown as [[{ select: object }]])[0][0];
    expect(select).toEqual({ id: true, userId: true, conversationId: true, joinedAt: true, bannedAt: true });
  });
});

describe('les destinataires se comptent quelques-uns à la fois, même si personne ne les attend (#26453)', () => {
  it('trois cents pushs partis ensemble ne lisent jamais au-delà de la borne', async () => {
    const { prisma, flights } = base({ delayMs: 1 });

    const states = await Promise.all(Array.from({ length: 300 }, () => computeConversationUnreadState(prisma as never, READER)));

    expect(states).toHaveLength(300);
    expect(flights.peak).toBe(UNREAD_STATES_IN_FLIGHT);
    expect(UNREAD_STATES_IN_FLIGHT).toBeLessThanOrEqual(NOTIFICATION_FANOUT_CONCURRENCY);
  });

  it('une panne rend sa place : les suivants passent', async () => {
    const { prisma } = base();
    const broken = { ...prisma, participant: { findMany: jest.fn(async () => { throw new Error('db down'); }) } };

    const failures = await Promise.allSettled(
      Array.from({ length: 40 }, () => computeConversationUnreadState(broken as never, READER)));

    expect(failures.every(({ status }) => status === 'rejected')).toBe(true);
    await expect(computeConversationUnreadState(prisma as never, READER)).resolves.toMatchObject({ badge: 120 });
  });

  it('une lecture qui ne revient plus rend sa place : elle lève, et le suivant est compté', async () => {
    jest.useFakeTimers();
    try {
      const { prisma } = base();
      const hung = { ...prisma, participant: { findMany: jest.fn(() => new Promise(() => undefined)) } };
      const stuck = Promise.allSettled(Array.from({ length: UNREAD_STATES_IN_FLIGHT }, () => computeConversationUnreadState(hung as never, READER)));
      const next = computeConversationUnreadState(prisma as never, READER);

      await jest.advanceTimersByTimeAsync(20_000);

      expect((await stuck).every(({ status }) => status === 'rejected')).toBe(true);
      await expect(next).resolves.toMatchObject({ badge: 120 });
    } finally {
      jest.useRealTimers();
    }
  });
});
