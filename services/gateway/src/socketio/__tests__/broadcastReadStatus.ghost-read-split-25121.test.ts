/**
 * Mode fantôme, lot 2 (#25121) — un `read-status:updated` de REMISE porte aussi
 * `readCount` et `readByAllAt`. Un lecteur qui partage sa remise mais tait sa
 * lecture reçoit l'accusé de remise, et la lecture des autres n'y voyage pas :
 * sa copie part dans sa room personnelle, compteurs de lecture à zéro.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { TraceKind } from '@meeshy/shared/utils/trace-visibility';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';

const CONVERSATION_ID = '507f1f77bcf86cd799439512';
const ACTOR_P = '507f1f77bcf86cd799439566';
const ACTOR_U = '507f1f77bcf86cd799439577';
const AUTHOR_P = '507f1f77bcf86cd799439544';
const AUTHOR_U = '507f1f77bcf86cd799439555';
const BOB_P = '507f1f77bcf86cd799439522';
const BOB_U = '507f1f77bcf86cd799439533';
const EVENT = 'read-status:updated';
const READ_BY_ALL_AT = new Date('2026-12-01T10:02:00Z');

function harness(withholding: Partial<Record<TraceKind, ReadonlyArray<string>>>, participants = [
  { id: ACTOR_P, userId: ACTOR_U },
  { id: AUTHOR_P, userId: AUTHOR_U },
  { id: BOB_P, userId: BOB_U },
]) {
  const io = makeChainableIO();
  const deps = {
    io,
    prisma: {
      conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: { findMany: jest.fn<any>().mockResolvedValue(participants) },
    } as never,
    readStatusService: {
      getLatestMessageSummary: jest.fn<any>().mockResolvedValue({
        messageId: 'm1',
        totalMembers: 2,
        deliveredCount: 2,
        readCount: 2,
        readByAllAt: READ_BY_ALL_AT,
      }),
      measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
    },
    privacyPreferencesService: {
      readersWithholdingTrace: jest.fn(async (readers: ReadonlyArray<{ userId?: string | null }>, kind: TraceKind) =>
        new Set(readers.flatMap((r) => (r.userId && (withholding[kind] ?? []).includes(r.userId) ? [r.userId] : []))),
      ),
      shouldShowReadReceipts: jest.fn<any>().mockResolvedValue(true),
    },
  };
  return { io, deps };
}

const reaches = (send: { rooms: string[]; excepts: string[] }, userId: string) =>
  !send.excepts.includes(`user:${userId}`) &&
  (send.rooms.includes(`user:${userId}`) || send.rooms.includes(`conversation:${CONVERSATION_ID}`));

const receivedArgs = {
  conversationId: CONVERSATION_ID,
  participantId: ACTOR_P,
  userId: ACTOR_U,
  isAnonymous: false,
  type: 'received' as const,
};

describe('read-status:updated de remise et lecteur qui tait sa lecture (#25121)', () => {
  it('groupe : Bob reçoit la remise dans sa room, sans la lecture des autres ; les autres reçoivent le résumé entier', async () => {
    const { io, deps } = harness({ read: [BOB_U] });
    await broadcastReadStatus(deps as never, receivedArgs);

    const sends = io._sendsFor(EVENT);
    const fanOut = sends.find((s) => s.rooms.includes(`conversation:${CONVERSATION_ID}`));
    expect(fanOut?.excepts).toContain(`user:${BOB_U}`);
    expect((fanOut?.payload as { summary: unknown }).summary).toMatchObject({ readCount: 2, readByAllAt: READ_BY_ALL_AT });

    const toBob = sends.filter((s) => reaches(s, BOB_U));
    expect(toBob).toHaveLength(1);
    expect((toBob[0].payload as { summary: unknown }).summary).toEqual({
      messageId: 'm1',
      totalMembers: 2,
      deliveredCount: 2,
      readCount: 0,
      readByAllAt: null,
    });
  });

  it('tête-à-tête : le pair qui tait sa lecture ne lit pas, par le compteur, la lecture de l’autre', async () => {
    const { io, deps } = harness({ read: [AUTHOR_U] }, [
      { id: ACTOR_P, userId: ACTOR_U },
      { id: AUTHOR_P, userId: AUTHOR_U },
    ]);
    await broadcastReadStatus(deps as never, receivedArgs);

    const reaching = io._sendsFor(EVENT).filter((s) => reaches(s, AUTHOR_U));
    expect(reaching.map((s) => (s.payload as { summary: { readCount: number } }).summary.readCount)).toEqual([0]);
  });

  it('un lecteur qui tait aussi sa remise ne reçoit rien, ni copie entière ni copie masquée', async () => {
    const { io, deps } = harness({ read: [BOB_U], delivery: [BOB_U] });
    await broadcastReadStatus(deps as never, receivedArgs);
    const sends = io._sendsFor(EVENT);
    expect(sends.filter((s) => reaches(s, BOB_U))).toEqual([]);
  });

  it('non-régression : personne ne tait rien, une seule diffusion et aucune copie masquée', async () => {
    const { io, deps } = harness({});
    await broadcastReadStatus(deps as never, receivedArgs);
    expect(io._sendsFor(EVENT)).toHaveLength(1);
  });
});
