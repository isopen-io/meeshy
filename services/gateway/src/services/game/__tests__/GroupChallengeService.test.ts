/**
 * LE DÉFI DE GROUPE CÔTÉ PASSERELLE (#21062, tranche 2 de #17380) — la loi vient de
 * `@meeshy/shared/utils/game/group-challenge` ; le service l'applique contre la base (faux Prisma).
 *
 * - la semaine est celle du groupe (UTC), la même pour tous ses membres, et les défis proposés aussi ;
 * - une conversation chiffrée de bout en bout ne se voit jamais proposer le défi de langue ;
 * - un membre vivant d'un groupe d'au moins trois membres choisit un défi proposé, une fois par semaine ;
 * - un non-membre, un banni ou une conversation inconnue reçoivent le même refus ;
 * - rien de ce qui se sert ne nomme ni ne date celui qui a choisi.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { groupChallengeProposals } from '@meeshy/shared/utils/game/group-challenge';
import { fakeGameDb, seedUser, USER, OTHER, type FakeGameDb } from './fakeGameDb';
import { GroupChallengeService } from '../GroupChallengeService';
import { GameRefusal } from '../GameRefusal';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), error: jest.fn() },
}));

const CONV = '68b000000000000000000001';
const THIRD = '68a000000000000000000003';
const FOURTH = '68a000000000000000000004';
/** Un mardi : la semaine du groupe est celle du lundi 2026-11-30, quel que soit le fuseau du membre. */
const NOW = new Date('2026-12-01T10:00:00Z');

type Seed = { readonly type?: string; readonly encryptionMode?: string | null; readonly members?: readonly string[] };

const seedGroup = (db: FakeGameDb, seed: Seed = {}): void => {
  db.conversation.rows.push({ id: CONV, type: seed.type ?? 'group', isActive: true, encryptionMode: seed.encryptionMode ?? null });
  for (const [index, userId] of (seed.members ?? [USER, OTHER, THIRD]).entries()) {
    db.participant.rows.push({ id: `p-${index}`, conversationId: CONV, userId, isActive: true, bannedAt: null });
  }
};

const world = (seed: Seed = {}) => {
  const db = fakeGameDb();
  seedUser(db, { timezone: 'Pacific/Kiritimati' });
  seedUser(db, {}, OTHER);
  seedUser(db, {}, THIRD);
  seedGroup(db, seed);
  return { db, service: new GroupChallengeService(db.prisma) };
};

const refusalOf = async (work: Promise<unknown>): Promise<GameRefusal> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof GameRefusal) return error;
    throw error;
  }
  throw new Error('aucun refus');
};

describe('GroupChallengeService — la semaine du groupe', () => {
  it('sert les trois défis que la loi tire pour CETTE conversation et CETTE semaine, cible comprise', async () => {
    const { service } = world();
    const week = await service.week({ userId: USER, conversationId: CONV, now: NOW });
    const expected = groupChallengeProposals({ conversationId: CONV, weekKey: '2026-11-30', encrypted: false }).map((t) => t.key);

    expect(week.weekKey).toBe('2026-11-30');
    expect(week.eligible).toBe(true);
    expect(week.proposals.map((p) => p.key)).toEqual(expected);
    expect(week.proposals.every((p) => p.commonTarget === p.partTarget * 2)).toBe(true);
    expect(week.chosen).toBeNull();
  });

  it('la semaine est la même pour tous les membres, quel que soit leur fuseau', async () => {
    const { service } = world();
    const mine = await service.week({ userId: USER, conversationId: CONV, now: NOW });
    const theirs = await service.week({ userId: OTHER, conversationId: CONV, now: NOW });
    expect(theirs).toEqual(mine);
  });

  it('une conversation chiffrée de bout en bout ne se voit jamais proposer le défi de langue', async () => {
    const { service } = world({ encryptionMode: 'e2ee' });
    for (const day of ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']) {
      const week = await service.week({ userId: USER, conversationId: CONV, now: new Date(`${day}T12:00:00Z`) });
      expect(week.proposals.map((p) => p.key)).not.toContain('group-prism');
    }
  });

  it('deux membres ne font pas un groupe : rien n’est proposé', async () => {
    const { service } = world({ members: [USER, OTHER] });
    const week = await service.week({ userId: USER, conversationId: CONV, now: NOW });
    expect(week).toEqual({ weekKey: '2026-11-30', eligible: false, proposals: [], chosen: null, progress: null });
  });

  it('un tête-à-tête n’est pas un groupe, même à trois lignes', async () => {
    const { service } = world({ type: 'direct' });
    expect((await service.week({ userId: USER, conversationId: CONV, now: NOW })).eligible).toBe(false);
  });

  it('un non-membre, un banni et une conversation inconnue reçoivent le même refus', async () => {
    const { db, service } = world();
    db.participant.rows.find((p) => p.userId === OTHER)!.bannedAt = new Date('2026-11-01T00:00:00Z');

    const outsider = await refusalOf(service.week({ userId: FOURTH, conversationId: CONV, now: NOW }));
    const banned = await refusalOf(service.week({ userId: OTHER, conversationId: CONV, now: NOW }));
    const unknown = await refusalOf(service.week({ userId: USER, conversationId: '68b0000000000000000000ff', now: NOW }));

    for (const refusal of [outsider, banned, unknown]) {
      expect(refusal.code).toBe('GROUP_CHALLENGE_NOT_ALLOWED');
      expect(refusal.details).toEqual({ reason: 'not-member' });
    }
  });

  it('un membre banni ne compte pas parmi les membres actifs', async () => {
    const { db, service } = world();
    db.participant.rows.find((p) => p.userId === THIRD)!.bannedAt = new Date('2026-11-01T00:00:00Z');
    expect((await service.week({ userId: USER, conversationId: CONV, now: NOW })).eligible).toBe(false);
  });
});

describe('GroupChallengeService — le choix', () => {
  it('un membre choisit un défi proposé : il est servi à tous, avec la cible figée au choix', async () => {
    const { db, service } = world();
    const [first] = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals;

    const chosen = await service.choose({ userId: USER, conversationId: CONV, templateKey: first!.key, now: NOW });
    expect(chosen.chosen).toEqual(first);

    db.participant.rows.push({ id: 'p-late', conversationId: CONV, userId: FOURTH, isActive: true, bannedAt: null });
    db.participant.rows.push({ id: 'p-later', conversationId: CONV, userId: '68a000000000000000000005', isActive: true, bannedAt: null });
    const later = await service.week({ userId: OTHER, conversationId: CONV, now: NOW });
    expect(later.chosen).toEqual(first);
  });

  it('la ligne gardée ne nomme pas celui qui a choisi', async () => {
    const { db, service } = world();
    const [first] = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals;
    await service.choose({ userId: USER, conversationId: CONV, templateKey: first!.key, now: NOW });

    expect(db.gameGroupChallenge.rows).toHaveLength(1);
    expect(Object.values(db.gameGroupChallenge.rows[0]!)).not.toContain(USER);
  });

  it('rejouer le même choix rend le même état ; un autre défi la même semaine est refusé', async () => {
    const { db, service } = world();
    const [first, second] = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals;
    const once = await service.choose({ userId: USER, conversationId: CONV, templateKey: first!.key, now: NOW });

    expect(await service.choose({ userId: OTHER, conversationId: CONV, templateKey: first!.key, now: NOW })).toEqual(once);
    const refusal = await refusalOf(service.choose({ userId: OTHER, conversationId: CONV, templateKey: second!.key, now: NOW }));
    expect(refusal.details).toEqual({ reason: 'already-chosen' });
    expect(db.gameGroupChallenge.rows).toHaveLength(1);
  });

  it('deux choix concurrents : la contrainte unique tranche, le perdant reçoit l’état du gagnant ou le refus', async () => {
    const { db, service } = world();
    const [first, second] = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals;
    const outcomes = await Promise.allSettled([
      service.choose({ userId: USER, conversationId: CONV, templateKey: first!.key, now: NOW }),
      service.choose({ userId: OTHER, conversationId: CONV, templateKey: second!.key, now: NOW }),
    ]);

    expect(db.gameGroupChallenge.rows).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((o): o is PromiseRejectedResult => o.status === 'rejected');
    expect((rejected?.reason as GameRefusal).details).toEqual({ reason: 'already-chosen' });
  });

  it('la semaine suivante, le groupe choisit de nouveau', async () => {
    const { db, service } = world();
    const [first] = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals;
    await service.choose({ userId: USER, conversationId: CONV, templateKey: first!.key, now: NOW });

    const next = new Date('2026-12-08T10:00:00Z');
    const nextWeek = await service.week({ userId: USER, conversationId: CONV, now: next });
    expect(nextWeek.weekKey).toBe('2026-12-07');
    expect(nextWeek.chosen).toBeNull();
    await service.choose({ userId: USER, conversationId: CONV, templateKey: nextWeek.proposals[0]!.key, now: next });
    expect(db.gameGroupChallenge.rows).toHaveLength(2);
  });

  it('un défi hors des trois proposés est refusé', async () => {
    const { service } = world();
    const offered = (await service.week({ userId: USER, conversationId: CONV, now: NOW })).proposals.map((p) => p.key);
    const outside = ['group-messages', 'group-voice', 'group-reactions', 'group-prism'].find((key) => !offered.includes(key))!;

    const refusal = await refusalOf(service.choose({ userId: USER, conversationId: CONV, templateKey: outside, now: NOW }));
    expect(refusal.details).toEqual({ reason: 'not-offered' });
  });

  it('à deux, ou hors de la conversation, le choix est refusé avec sa raison', async () => {
    const pair = world({ members: [USER, OTHER] });
    const pairRefusal = await refusalOf(pair.service.choose({ userId: USER, conversationId: CONV, templateKey: 'group-voice', now: NOW }));
    expect(pairRefusal.details).toEqual({ reason: 'not-a-group' });

    const group = world();
    const outsider = await refusalOf(group.service.choose({ userId: FOURTH, conversationId: CONV, templateKey: 'group-voice', now: NOW }));
    expect(outsider.details).toEqual({ reason: 'not-member' });
    expect(group.db.gameGroupChallenge.rows).toHaveLength(0);
  });
});
