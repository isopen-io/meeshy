/**
 * #20950 — une entrée dans un salon privé dont l'adhésion ET la fermeture
 * échouent se referme au passage suivant du balayage.
 *
 * La double panne laissait un occupant actif qui n'a jamais été membre de la
 * communauté : `withdrawSalonEntry` avalait l'échec de la fermeture, et le
 * rattrapage ne relit que les ANCIENS membres. La fermeture manquée s'écrit
 * désormais dans un registre distinct de la base, que le balayage rejoue.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

const invalidateParticipantLookup = jest.fn();
jest.mock('../../../../utils/participant-lookup-cache', () => ({
  invalidateParticipantLookup: (...args: unknown[]) => invalidateParticipantLookup(...args),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { confirmSalonEntry, writeSalonAdmission } from '../../../../services/conversations/salonEntryConfirmation';
import {
  createSalonWithdrawalBacklog,
  useSalonWithdrawalBacklog,
  SALON_WITHDRAWAL_BACKLOG_KEY,
  type SalonWithdrawalBacklog,
} from '../../../../services/conversations/salonWithdrawalBacklog';
import { replayMissedSalonWithdrawals } from '../../../../services/conversations/salonWithdrawalReplay';
import type { CommunityAdmission, SalonCommunity } from '../../../../services/conversations/communityMembershipSync';

const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATOR = '507f1f77bcf86cd799439011';
const ACTOR = '507f1f77bcf86cd799439012';
const ENTRANT = '507f1f77bcf86cd799439033';
const PARTICIPANT = '507f1f77bcf86cd7994390c1';
const SALON = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-11-29T00:00:00Z');
const LATER = new Date('2026-11-29T01:00:00Z');
const TRASHED = new Date('2026-10-01T00:00:00Z');

const community: SalonCommunity = { communityId: COMMUNITY, createdBy: CREATOR, actorId: ACTOR, actorRole: 'admin' };
const nothingToWrite: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [] };

type Row = Record<string, unknown> & { id: string; isActive: boolean };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Record<string, unknown>[]).some((clause) => matches(row, clause));
    if (expected && typeof expected === 'object' && 'isSet' in (expected as object)) return !(key in row);
    return row[key] === expected;
  });
}

/** Une base EN MÉMOIRE qui évalue le `where`, et dont on coupe l'écriture ou la lecture. */
function database(options: { member?: boolean } = {}) {
  const state = {
    row: { id: PARTICIPANT, isActive: true, type: 'user', role: 'member', language: 'fr', shareLinkId: null } as Row,
    member: options.member ?? false,
    writesFail: false,
    readsFail: false,
  };
  const updateMany = jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    if (state.writesFail) throw new Error('mongo down');
    if (!matches(state.row, where)) return { count: 0 };
    state.row = { ...state.row, ...data };
    return { count: 1 };
  });
  const findFirst = jest.fn(async () => {
    if (state.readsFail) throw new Error('mongo down');
    return state.member ? { id: 'm1' } : null;
  });
  return { state, prisma: { participant: { updateMany }, communityMember: { findFirst } } as never, updateMany, findFirst };
}

const entry = (overrides: Record<string, unknown> = {}) => ({
  community,
  admission: nothingToWrite,
  userId: ENTRANT,
  participantId: PARTICIPANT,
  conversationId: SALON,
  now: NOW,
  ...overrides,
});

const failingAdmission = async () => {
  throw new Error('community write failed');
};

describe('#20950 — la fermeture manquée d’une entrée démentie se rejoue', () => {
  let previous: SalonWithdrawalBacklog;
  let backlog: SalonWithdrawalBacklog;

  beforeEach(() => {
    invalidateParticipantLookup.mockClear();
    backlog = createSalonWithdrawalBacklog(() => null);
    previous = useSalonWithdrawalBacklog(backlog);
  });
  afterEach(() => {
    useSalonWithdrawalBacklog(previous);
  });

  it('adhésion qui lève + fermeture qui lève ⇒ la ligne se referme au passage suivant du balayage', async () => {
    const db = database();
    db.state.writesFail = true;

    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow('community write failed');
    expect(db.state.row.isActive).toBe(true);

    db.state.writesFail = false;
    const replayed = await replayMissedSalonWithdrawals(db.prisma, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(db.state.row.leftAt).toEqual(NOW);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
    expect(await backlog.pending(10)).toEqual([]);
    expect(invalidateParticipantLookup).toHaveBeenLastCalledWith(PARTICIPANT, SALON);
  });

  it('un retrait concurrent dont la fermeture lève (confirmSalonEntry) est rejoué aussi', async () => {
    const db = database();
    db.state.writesFail = true;

    await expect(confirmSalonEntry(db.prisma, entry())).resolves.toBe(false);

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.prisma, { now: LATER });
    expect(db.state.row.isActive).toBe(false);
  });

  it('une porte de RETOUR rejouée rend l’état d’avant, dates comprises (la corbeille reste restaurable)', async () => {
    const db = database();
    db.state.writesFail = true;
    const withdrawTo = { leftAt: TRASHED, deletedForMe: TRASHED, role: 'admin' };

    await expect(writeSalonAdmission(db.prisma, entry({ withdrawTo }), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.prisma, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: false, role: 'admin' });
    expect(db.state.row.leftAt).toEqual(TRASHED);
    expect(db.state.row.deletedForMe).toBeInstanceOf(Date);
    expect(db.state.row.deletedForMe).toEqual(TRASHED);
  });

  it('devenu membre entre-temps : la ligne n’est pas refermée, l’entrée est soldée', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.member = true;
    const replayed = await replayMissedSalonWithdrawals(db.prisma, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(await backlog.pending(10)).toEqual([]);
  });

  it('une relecture de l’appartenance qui lève garde l’entrée sans rien écrire', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.readsFail = true;
    const replayed = await replayMissedSalonWithdrawals(db.prisma, { now: LATER });

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });
    expect(await backlog.pending(10)).toHaveLength(1);
  });

  it('une fermeture qui lève encore garde l’entrée pour le passage d’après', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    const replayed = await replayMissedSalonWithdrawals(db.prisma, { now: LATER });
    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.prisma, { now: LATER });
    expect(db.state.row.isActive).toBe(false);
  });

  it('une fermeture qui réussit du premier coup n’inscrit rien', async () => {
    const db = database();

    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    expect(db.state.row.isActive).toBe(false);
    expect(await backlog.pending(10)).toEqual([]);
  });

  it('une ligne déjà refermée par une sortie est soldée sans être rallumée', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.row = { ...db.state.row, isActive: false, leftAt: LATER };
    await replayMissedSalonWithdrawals(db.prisma, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LATER });
    expect(await backlog.pending(10)).toEqual([]);
  });

  it('le registre ne garde ni nom, ni e-mail, ni présence : seulement les identifiants et l’état d’avant', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry({
      wrote: { type: 'user', role: 'member', language: 'fr', shareLinkId: null, displayName: 'Alice', isOnline: true },
    }), failingAdmission)).rejects.toThrow();

    const [missed] = await backlog.pending(10);
    expect(Object.keys(missed).sort()).toEqual(['communityId', 'conversationId', 'createdBy', 'now', 'participantId', 'userId', 'wrote']);
    expect(missed.wrote).toEqual({ type: 'user', role: 'member', language: 'fr', shareLinkId: null });
  });
});

describe('#20950 — le registre vit dans Redis, la mémoire quand Redis manque', () => {
  function fakeRedis() {
    const hash = new Map<string, string>();
    const state = { fails: false };
    const guard = () => {
      if (state.fails) throw new Error('redis down');
    };
    return {
      state,
      hash,
      redis: {
        hset: jest.fn(async (_key: string, field: string, value: string) => { guard(); hash.set(field, value); return 1; }),
        hgetall: jest.fn(async () => { guard(); return Object.fromEntries(hash); }),
        hdel: jest.fn(async (_key: string, field: string) => { guard(); return hash.delete(field) ? 1 : 0; }),
      },
    };
  }

  const missed = (participantId: string) => ({
    participantId, conversationId: SALON, userId: ENTRANT, communityId: COMMUNITY, createdBy: CREATOR, now: NOW,
  });

  it('écrit dans le hachage Redis, un champ par ligne', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    await backlog.record(missed(PARTICIPANT));

    expect(fake.redis.hset).toHaveBeenCalledWith(SALON_WITHDRAWAL_BACKLOG_KEY, PARTICIPANT, expect.any(String));
    expect(await backlog.pending(10)).toEqual([missed(PARTICIPANT)]);
  });

  it('Redis qui refuse : l’entrée tient en mémoire, puis se relit une fois Redis revenu', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    fake.state.fails = true;
    await expect(backlog.record(missed('p1'))).resolves.toBeUndefined();
    fake.state.fails = false;
    await backlog.record(missed('p2'));

    expect((await backlog.pending(10)).map((m) => m.participantId).sort()).toEqual(['p1', 'p2']);
    await backlog.settle('p1');
    await backlog.settle('p2');
    expect(await backlog.pending(10)).toEqual([]);
  });

  it('une entrée illisible est ignorée, jamais rejouée', async () => {
    const fake = fakeRedis();
    fake.hash.set('bad', '{not json');
    fake.hash.set('partial', JSON.stringify({ participantId: 'x' }));
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    expect(await backlog.pending(10)).toEqual([]);
  });
});
