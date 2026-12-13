/**
 * #23697 — une levée de bannissement dont la conversation s'est close entre la
 * lecture et l'écriture referme la ligne rendue. Quand cette fermeture lève à
 * son tour, la ligne restait ACTIVE dans un fil clos, sans que rien ne la
 * rattrape : `withheldByConversationClosedAfterWrite` avalait l'échec.
 *
 * La fermeture manquée s'inscrit désormais au registre que le balayage horaire
 * rejoue déjà pour les salons (`replayMissedSalonWithdrawals`), sous une garde
 * à elle : la conversation est-elle TOUJOURS close ?
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

const invalidateParticipantLookup = jest.fn();
jest.mock('../../../../utils/participant-lookup-cache', () => ({
  invalidateParticipantLookup: (...args: unknown[]) => invalidateParticipantLookup(...args),
}));

const endConversationMembership = jest.fn(async (_params: unknown) => undefined);
jest.mock('../../../../socketio/endConversationMembership', () => ({
  endConversationMembership: (params: unknown) => endConversationMembership(params),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { withheldByConversationClosedAfterWrite } from '../../../../services/conversations/unbanMembershipWithheld';
import {
  createSalonWithdrawalBacklog,
  parseMissedSalonWithdrawal,
  serializeMissedSalonWithdrawal,
  useSalonWithdrawalBacklog,
  type SalonWithdrawalBacklog,
} from '../../../../services/conversations/salonWithdrawalBacklog';
import { replayMissedSalonWithdrawals } from '../../../../services/conversations/salonWithdrawalReplay';

const TARGET = '507f1f77bcf86cd799439033';
const PARTICIPANT = '507f1f77bcf86cd7994390c1';
const CONVERSATION = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-12-13T00:00:00Z');
const LATER = new Date('2026-12-13T01:00:00Z');
const LEFT_BEFORE = new Date('2026-12-01T00:00:00Z');
const CLOSED_AT = new Date('2026-12-12T23:59:00Z');
const RECLOSED_AT = new Date('2026-12-13T00:40:00Z');

type Row = Record<string, unknown> & { id: string; isActive: boolean };
type ConversationState = { isActive: boolean; closedAt: Date | null; deletedAt: Date | null; communityId: string | null };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Record<string, unknown>[]).some((clause) => matches(row, clause));
    if (expected && typeof expected === 'object' && 'isSet' in (expected as object)) return !(key in row) || row[key] === null;
    if (expected instanceof Date) return row[key] instanceof Date && (row[key] as Date).getTime() === expected.getTime();
    return row[key] === expected;
  });
}

/** Une base EN MÉMOIRE : la ligne rendue par la levée est active, la conversation vient d'être close. */
function database() {
  const state = {
    row: { id: PARTICIPANT, isActive: true, leftAt: null, bannedAt: null, type: 'user', role: 'member', language: 'fr' } as Row,
    conversation: { isActive: false, closedAt: CLOSED_AT, deletedAt: null, communityId: null } as ConversationState | null,
    writesFail: false,
    readsFail: false,
  };
  const guardRead = () => {
    if (state.readsFail) throw new Error('mongo down');
  };
  const prisma = {
    participant: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (state.writesFail) throw new Error('mongo down');
        if (!matches(state.row, where)) return { count: 0 };
        state.row = { ...state.row, ...data };
        return { count: 1 };
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        guardRead();
        return matches(state.row, where) ? { ...state.row } : null;
      }),
    },
    conversation: {
      findUnique: jest.fn(async () => { guardRead(); return state.conversation ? { ...state.conversation } : null; }),
      findFirst: jest.fn(async () => { guardRead(); return state.conversation ? { ...state.conversation } : null; }),
    },
    communityMember: { findFirst: jest.fn(async () => null) },
    community: { findFirst: jest.fn(async () => null) },
  };
  return { state, prisma: prisma as never };
}

const returned = (overrides: Record<string, unknown> = {}) => ({
  conversationId: CONVERSATION,
  participantId: PARTICIPANT,
  userId: TARGET as string | null,
  leftAtBefore: LEFT_BEFORE as Date | null,
  now: NOW,
  ...overrides,
});

describe('#23697 — la fermeture manquée d’une levée dans un fil clos se rattrape', () => {
  let previous: SalonWithdrawalBacklog;
  let backlog: SalonWithdrawalBacklog;

  beforeEach(() => {
    invalidateParticipantLookup.mockClear();
    endConversationMembership.mockClear();
    backlog = createSalonWithdrawalBacklog(() => null);
    previous = useSalonWithdrawalBacklog(backlog);
  });
  afterEach(() => {
    useSalonWithdrawalBacklog(previous);
  });

  it('la fermeture qui lève s’inscrit au registre, sous la garde « conversation close »', async () => {
    const db = database();
    db.state.writesFail = true;

    const withheld = await withheldByConversationClosedAfterWrite(db.prisma, returned());

    expect(withheld).toEqual(expect.objectContaining({ code: 'CONVERSATION_CLOSED' }));
    expect(db.state.row.isActive).toBe(true);
    const pending = await backlog.pending(10, NOW);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toEqual(expect.objectContaining({
      guard: 'conversation-closed',
      participantId: PARTICIPANT,
      conversationId: CONVERSATION,
      userId: TARGET,
      now: NOW,
      withdrawTo: { leftAt: LEFT_BEFORE },
      closure: { closedAt: CLOSED_AT },
    }));
  });

  it('une fermeture qui réussit n’inscrit rien', async () => {
    const db = database();

    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LEFT_BEFORE });
    expect(await backlog.pending(10, NOW)).toEqual([]);
  });

  it('conversation toujours close au balayage ⇒ la ligne retrouve son `leftAt` d’avant, la personne quitte la room', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    db.state.writesFail = false;
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LEFT_BEFORE });
    expect(endConversationMembership).toHaveBeenCalledWith(expect.objectContaining({ conversationId: CONVERSATION, userId: TARGET }));
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('une conversation SUPPRIMÉE vaut une conversation close', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    db.state.writesFail = false;
    db.state.conversation = { isActive: false, closedAt: NOW, deletedAt: NOW, communityId: null };
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed.closed).toBe(1);
    expect(db.state.row.isActive).toBe(false);
  });

  it('rouverte entre-temps ⇒ la ligne reste active, l’entrée est soldée', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    db.state.writesFail = false;
    db.state.conversation = { isActive: true, closedAt: null, deletedAt: null, communityId: null };
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(db.state.row.isActive).toBe(true);
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('rouverte puis REFERMÉE entre-temps (une autre clôture) ⇒ la ligne revenue légitimement n’est ni fermée ni antidatée', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    db.state.writesFail = false;
    db.state.conversation = { isActive: false, closedAt: RECLOSED_AT, deletedAt: null, communityId: null };
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(db.state.row).toMatchObject({ isActive: true, leftAt: null });
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('une relecture de la conversation qui lève garde l’entrée sans rien écrire', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned());

    db.state.writesFail = false;
    db.state.readsFail = true;
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });
    expect(db.state.row.isActive).toBe(true);
    expect(await backlog.pending(10, LATER)).toHaveLength(1);
  });

  it('un participant ANONYME (sans compte) se rattrape aussi, désigné par sa ligne, comme toute room d’invité', async () => {
    const db = database();
    db.state.writesFail = true;
    await withheldByConversationClosedAfterWrite(db.prisma, returned({ userId: null, leftAtBefore: null }));

    db.state.writesFail = false;
    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(replayed.closed).toBe(1);
    expect(db.state.row.isActive).toBe(false);
    expect(endConversationMembership).toHaveBeenCalledWith(expect.objectContaining({ conversationId: CONVERSATION, userId: PARTICIPANT }));
  });
});

describe('#23697 — le registre lit les deux gardes, et les entrées d’avant restent celles d’un salon', () => {
  it('une entrée « conversation close » fait l’aller-retour sans communauté', () => {
    const raw = serializeMissedSalonWithdrawal({
      guard: 'conversation-closed', participantId: PARTICIPANT, conversationId: CONVERSATION, userId: TARGET, now: NOW, withdrawTo: { leftAt: LEFT_BEFORE }, closure: { closedAt: CLOSED_AT },
    });
    expect(parseMissedSalonWithdrawal(raw)).toEqual({
      guard: 'conversation-closed', participantId: PARTICIPANT, conversationId: CONVERSATION, userId: TARGET, now: NOW, withdrawTo: { leftAt: LEFT_BEFORE }, closure: { closedAt: CLOSED_AT },
    });
  });

  it('une entrée écrite avant #23697 (sans garde) reste une entrée de salon', () => {
    const legacy = JSON.stringify({
      participantId: PARTICIPANT, conversationId: CONVERSATION, userId: TARGET, communityId: '507f1f77bcf86cd799439044', createdBy: '507f1f77bcf86cd799439011', now: NOW.toISOString(),
    });
    expect(parseMissedSalonWithdrawal(legacy)).toEqual(expect.objectContaining({ communityId: '507f1f77bcf86cd799439044' }));
    expect(parseMissedSalonWithdrawal(legacy)).not.toHaveProperty('guard');
  });

  it('une entrée de salon sans communauté, ou une garde inconnue, est illisible (fail-closed sur la forme)', () => {
    const base = { participantId: PARTICIPANT, conversationId: CONVERSATION, userId: TARGET, now: NOW.toISOString() };
    expect(parseMissedSalonWithdrawal(JSON.stringify(base))).toBeNull();
    expect(parseMissedSalonWithdrawal(JSON.stringify({ ...base, guard: 'whatever' }))).toBeNull();
    expect(parseMissedSalonWithdrawal(JSON.stringify({ ...base, guard: 'conversation-closed', closure: { closedAt: 'pas une date' } }))).toBeNull();
  });
});
