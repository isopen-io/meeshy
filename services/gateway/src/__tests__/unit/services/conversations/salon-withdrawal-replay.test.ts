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

const endConversationMembership = jest.fn(async (_params: unknown) => undefined);
jest.mock('../../../../socketio/endConversationMembership', () => ({
  endConversationMembership: (params: unknown) => endConversationMembership(params),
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
    salonCommunityId: COMMUNITY as string | null,
    community: { createdBy: CREATOR, isPrivate: true, deletedAt: null } as { createdBy: string; isPrivate: boolean; deletedAt: Date | null } | null,
    writesFail: false,
    readsFail: false,
    conversationClosed: false,
  };
  const updateMany = jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    if (state.writesFail) throw new Error('mongo down');
    if (!matches(state.row, where)) return { count: 0 };
    state.row = { ...state.row, ...data };
    return { count: 1 };
  });
  const guardRead = () => {
    if (state.readsFail) throw new Error('mongo down');
  };
  const findFirst = jest.fn(async () => {
    guardRead();
    return state.member ? { id: 'm1' } : null;
  });
  const prisma = {
    participant: {
      updateMany,
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => { guardRead(); return matches(state.row, where) ? { ...state.row } : null; }),
    },
    communityMember: { findFirst },
    // Idem : le fil de ces témoins est OUVERT, et le double doit le DIRE —
    // un double partiel rendait `isActive: undefined`, donc « close ».
    conversation: {
      findFirst: jest.fn(async () => {
        guardRead();
        return { communityId: state.salonCommunityId, isActive: !state.conversationClosed, deletedAt: null, closedAt: state.conversationClosed ? NOW : null };
      }),
    },
    community: { findFirst: jest.fn(async () => { guardRead(); return state.community ? { ...state.community, members: [] } : null; }) },
  };
  return { state, prisma: prisma as never, deps: { prisma: prisma as never }, updateMany, findFirst };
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
    endConversationMembership.mockClear();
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
    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(db.state.row.leftAt).toEqual(NOW);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
    expect(await backlog.pending(10, LATER)).toEqual([]);
    expect(invalidateParticipantLookup).toHaveBeenLastCalledWith(PARTICIPANT, SALON);
  });

  it('un retrait concurrent dont la fermeture lève (confirmSalonEntry) est rejoué aussi', async () => {
    const db = database();
    db.state.writesFail = true;

    await expect(confirmSalonEntry(db.prisma, entry())).resolves.toBe(false);

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.deps, { now: LATER });
    expect(db.state.row.isActive).toBe(false);
  });

  it('une porte de RETOUR rejouée rend l’état d’avant, dates comprises (la corbeille reste restaurable)', async () => {
    const db = database();
    db.state.writesFail = true;
    const withdrawTo = { leftAt: TRASHED, deletedForMe: TRASHED, role: 'admin' };

    await expect(writeSalonAdmission(db.prisma, entry({ withdrawTo }), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.deps, { now: LATER });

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
    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('une relecture de l’appartenance qui lève garde l’entrée sans rien écrire', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.readsFail = true;
    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });
    expect(await backlog.pending(10, LATER)).toHaveLength(1);
  });

  it('une fermeture qui lève encore garde l’entrée pour le passage d’après', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });
    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });

    db.state.writesFail = false;
    await replayMissedSalonWithdrawals(db.deps, { now: LATER });
    expect(db.state.row.isActive).toBe(false);
  });

  it('une fermeture qui réussit du premier coup n’inscrit rien', async () => {
    const db = database();

    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    expect(db.state.row.isActive).toBe(false);
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('une ligne déjà refermée par une sortie est soldée sans être rallumée ni réécrite (I3)', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry({ withdrawTo: { leftAt: TRASHED, role: 'admin' } }), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.row = { ...db.state.row, isActive: false, leftAt: LATER, role: 'moderator' };
    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LATER, role: 'moderator' });
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(endConversationMembership).not.toHaveBeenCalled();
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('la fermeture rejouée met fin à l’appartenance vivante (room, position, appel)', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    const manager = { getIO: () => null };
    await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: { getManager: () => manager as never } }, { now: LATER });

    expect(endConversationMembership).toHaveBeenCalledWith({ io: null, manager, conversationId: SALON, userId: ENTRANT });
  });

  it.each([
    ['la communauté est devenue publique', (db: ReturnType<typeof database>) => { db.state.community = { createdBy: CREATOR, isPrivate: false, deletedAt: null }; }],
    ['le salon a quitté la communauté', (db: ReturnType<typeof database>) => { db.state.salonCommunityId = null; }],
    ['le salon a rejoint une autre communauté', (db: ReturnType<typeof database>) => { db.state.salonCommunityId = '507f1f77bcf86cd799439055'; }],
    ['l’entrant est devenu créateur', (db: ReturnType<typeof database>) => { db.state.community = { createdBy: ENTRANT, isPrivate: true, deletedAt: null }; }],
    ['la communauté n’existe plus', (db: ReturnType<typeof database>) => { db.state.community = null; }],
  ])('la garde relue ne s’applique plus — %s : la ligne reste, l’entrée est soldée (B1)', async (_case, change) => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    change(db);
    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('un AUTRE passage actif (empreinte différente) se ferme à la date du rejeu, sans l’état d’avant de T0 (B1)', async () => {
    const db = database();
    db.state.writesFail = true;
    const wrote = { type: 'user', role: 'member', language: 'fr', shareLinkId: null };
    await expect(writeSalonAdmission(db.prisma, entry({ wrote, withdrawTo: { leftAt: TRASHED, deletedForMe: TRASHED, role: 'admin' } }), failingAdmission)).rejects.toThrow();

    db.state.writesFail = false;
    db.state.row = { ...db.state.row, role: 'moderator', shareLinkId: 'link-b' };
    await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LATER, role: 'moderator', shareLinkId: 'link-b' });
    expect(db.state.row.deletedForMe).toBeUndefined();
  });

  it('une passe tenue par une autre instance ne rejoue rien', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();
    db.state.writesFail = false;

    const busy = { ...backlog, claimPass: async () => false };
    await replayMissedSalonWithdrawals(db.deps, { now: LATER, backlog: busy });

    expect(db.state.row.isActive).toBe(true);
    expect(await backlog.pending(10, LATER)).toHaveLength(1);
  });

  it('une entrée de plus de sept jours n’est plus rejouée, et sort du registre', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry(), failingAdmission)).rejects.toThrow();
    db.state.writesFail = false;

    const weekLater = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    await replayMissedSalonWithdrawals(db.deps, { now: weekLater });

    expect(db.state.row.isActive).toBe(true);
    expect(await backlog.pending(10, weekLater)).toEqual([]);
    expect(await backlog.pending(10, NOW)).toEqual([]);
  });

  it('le registre ne garde ni nom, ni avatar, ni tiers, ni présence : seulement les identifiants et l’état d’avant (I1)', async () => {
    const db = database();
    db.state.writesFail = true;
    await expect(writeSalonAdmission(db.prisma, entry({
      wrote: { type: 'user', role: 'member', language: 'fr', shareLinkId: null, displayName: 'Alice', isOnline: true },
      withdrawTo: { leftAt: TRASHED, displayName: 'Alice Martin', avatar: 'https://static.meeshy.me/u/alice.jpg', messageRequestFromId: 'other', role: 'admin' },
    }), failingAdmission)).rejects.toThrow();

    const [missed] = await backlog.pending(10, LATER);
    expect(missed.raw).not.toMatch(/Alice|alice\.jpg|other|isOnline/);
    expect(missed.wrote).toEqual({ type: 'user', role: 'member', language: 'fr', shareLinkId: null });
    expect(missed.withdrawTo).toEqual({ leftAt: TRASHED, role: 'admin' });
  });
});

describe('#20950 — le registre vit dans Redis, la mémoire quand Redis manque', () => {
  function fakeRedis() {
    const hash = new Map<string, string>();
    const state = { fails: false, locked: false };
    const guard = () => {
      if (state.fails) throw new Error('redis down');
    };
    return {
      state,
      hash,
      redis: {
        hset: jest.fn(async (_key: string, field: string, value: string) => { guard(); hash.set(field, value); return 1; }),
        hget: jest.fn(async (_key: string, field: string) => { guard(); return hash.get(field) ?? null; }),
        hgetall: jest.fn(async (key: string) => { guard(); return key === SALON_WITHDRAWAL_BACKLOG_KEY ? Object.fromEntries(hash) : {}; }),
        expire: jest.fn(async (_key: string, _seconds: number) => 1),
        persist: jest.fn(async (_key: string) => 0),
        hincrby: jest.fn(async (_key: string, _field: string, _by: number) => 1),
        set: jest.fn(async () => (state.locked ? null : ((state.locked = true), 'OK'))),
        hdel: jest.fn(async (key: string, field: string) => { guard(); return key === SALON_WITHDRAWAL_BACKLOG_KEY && hash.delete(field) ? 1 : 0; }),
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
    expect(fake.redis.expire).not.toHaveBeenCalled();
    const pending = await backlog.pending(10, LATER);
    expect(pending.map(({ raw: _raw, field: _field, ...rest }) => rest)).toEqual([missed(PARTICIPANT)]);
    expect(pending.map(({ field }) => field)).toEqual([PARTICIPANT]);
  });

  it('une réinscription entre la lecture et le solde n’est pas effacée (I4)', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);
    await backlog.record(missed(PARTICIPANT));
    const [read] = await backlog.pending(10, LATER);

    await backlog.record({ ...missed(PARTICIPANT), now: LATER });
    await backlog.settle(read);

    expect((await backlog.pending(10, LATER)).map((m) => m.now)).toEqual([LATER]);
  });

  it('une passe à la fois : le verrou Redis refuse la seconde', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    expect(await backlog.claimPass(300)).toBe(true);
    expect(await backlog.claimPass(300)).toBe(false);
  });

  it('Redis qui refuse : l’entrée tient en mémoire, puis se relit une fois Redis revenu', async () => {
    const fake = fakeRedis();
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    fake.state.fails = true;
    await expect(backlog.record(missed('p1'))).resolves.toBeUndefined();
    fake.state.fails = false;
    await backlog.record(missed('p2'));

    const both = await backlog.pending(10, LATER);
    expect(both.map((m) => m.participantId).sort()).toEqual(['p1', 'p2']);
    await Promise.all(both.map((m) => backlog.settle(m)));
    expect(await backlog.pending(10, LATER)).toEqual([]);
  });

  it('une entrée illisible est ignorée, jamais rejouée', async () => {
    const fake = fakeRedis();
    fake.hash.set('bad', '{not json');
    fake.hash.set('partial', JSON.stringify({ participantId: 'x' }));
    const backlog = createSalonWithdrawalBacklog(() => fake.redis as never);

    expect(await backlog.pending(10, LATER)).toEqual([]);
  });
});
