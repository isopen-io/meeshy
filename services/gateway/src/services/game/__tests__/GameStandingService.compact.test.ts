/**
 * LE JEU DES AMIS, EN COMPACT ET EN LOT (#22743, vue Amis v3 — M, S2) — `compactForMany` sert la liste d'amis. Il
 * doit rendre, pour CHAQUE membre, exactement ce que `GET /users/:userId/game` (`standingFor`) lui montrerait — la
 * même porte, la même loi de niveau et de rang — et rien quand cette porte est fermée ; en un nombre de lectures
 * qui ne dépend pas du nombre d'amis.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { friendGameCompactSchema, type FriendGameCompact, type UserGameProfileResponse } from '@meeshy/shared/types/game';
import { GameStandingService } from '../GameStandingService';
import { fakeGameDb, relateAt, seedUser, type FakeGameDb } from './fakeGameDb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const hidingFromSearch = new Set<string>();
let privacyFails = false;
jest.mock('../../preferences/privacy-cache', () => ({
  loadPrivacyPreferencesCached: async (_prisma: unknown, ids: string[]) => {
    if (privacyFails) throw new Error('privacy store down');
    return new Map(ids.map((id) => [id, { hideProfileFromSearch: hidingFromSearch.has(id) }]));
  },
}));

const NOW = new Date('2026-12-07T10:00:00Z');
const READER = '68a0000000000000000000aa';
const id = (n: number): string => `68a0000000000000000001${String(n).padStart(2, '0')}`;

const FRIEND = id(1);
const CLOSE = id(2);
const STRANGER_OPEN = id(3);
const STRANGER = id(4);
const BLOCKED = id(5);
const BLOCKER = id(6);
const HIDDEN_GAME = id(7);
const RANK_ME = id(8);
const HIDES_FROM_SEARCH = id(9);
const DELETED = id(10);
const MYTHIC = id(11);
const UNKNOWN = id(12);
const BLOOD = id(13);

const EVERYONE = [FRIEND, CLOSE, STRANGER_OPEN, STRANGER, BLOCKED, BLOCKER, HIDDEN_GAME, RANK_ME, HIDES_FROM_SEARCH, DELETED, MYTHIC, UNKNOWN, BLOOD, 'pas-un-identifiant'];

let sequence = 0;
const member = (db: FakeGameDb, userId: string, facts: { sparks?: number; glory?: number; mints?: number; missions?: number; user?: Record<string, unknown> } = {}): void => {
  seedUser(db, { engagementScore: facts.sparks ?? 4000, levelRecord: 3, prestige: 0, longestStreakDays: 9, ...facts.user }, userId);
  if (facts.glory) db.gloryLedger.rows.push({ id: `g-${++sequence}`, userId, delta: facts.glory, reason: 'level', requestId: `level:${sequence}` });
  for (let i = 0; i < (facts.mints ?? 0); i++) db.meeshLedger.rows.push({ id: `mint-${++sequence}`, userId, delta: 1, reason: 'mint', requestId: `mint-${sequence}` });
  // Un don change le solde sans être une frappe : il ne doit pas compter pour les étapes.
  db.meeshLedger.rows.push({ id: `gift-${++sequence}`, userId, delta: 2, reason: 'gift', requestId: `gift-${sequence}` });
  for (let i = 0; i < (facts.missions ?? 0); i++) {
    db.dailyMission.rows.push({ id: `dm-${++sequence}`, userId, dayKey: `2026-11-${String(i + 1).padStart(2, '0')}`, slot: 0, completedAt: new Date('2026-11-01T10:00:00Z') });
  }
  db.dailyMission.rows.push({ id: `dm-open-${++sequence}`, userId, dayKey: '2026-12-07', slot: 1, completedAt: null });
};

const befriend = (db: FakeGameDb, other: string): void => {
  db.friendRequest.rows.push({ id: `f-${++sequence}`, status: 'accepted', senderId: READER, receiverId: other, respondedAt: new Date('2026-01-01T00:00:00Z') });
};

const setup = () => {
  const db = fakeGameDb();
  seedUser(db, { blockedUserIds: [BLOCKED] }, READER);

  member(db, FRIEND, { sparks: 100 * 20 * 20, glory: 3000, mints: 1, missions: 1 });
  befriend(db, FRIEND);
  member(db, CLOSE, { sparks: 100 * 30 * 30, glory: 16_000, mints: 3, missions: 12 });
  relateAt(db, READER, CLOSE, 'CLOSE');
  member(db, BLOOD, { sparks: 900, glory: 0 });
  relateAt(db, READER, BLOOD, 'BLOOD');
  member(db, STRANGER_OPEN, { glory: 7000 });
  db.gameProfile.rows.push({ id: 'p-open', userId: STRANGER_OPEN, rankVisibility: 'everyone' });
  member(db, STRANGER, { glory: 7000 });
  member(db, BLOCKED, { glory: 500 });
  befriend(db, BLOCKED);
  member(db, BLOCKER, { glory: 500, user: { blockedUserIds: [READER] } });
  befriend(db, BLOCKER);
  member(db, HIDDEN_GAME, { glory: 500 });
  befriend(db, HIDDEN_GAME);
  db.gameProfile.rows.push({ id: 'p-hidden', userId: HIDDEN_GAME, gameHiddenAt: new Date('2026-06-01T00:00:00Z') });
  member(db, RANK_ME, { glory: 500 });
  befriend(db, RANK_ME);
  db.gameProfile.rows.push({ id: 'p-me', userId: RANK_ME, rankVisibility: 'me' });
  member(db, HIDES_FROM_SEARCH, { glory: 500 });
  db.gameProfile.rows.push({ id: 'p-search', userId: HIDES_FROM_SEARCH, rankVisibility: 'everyone' });
  member(db, DELETED, { glory: 500, user: { deletedAt: new Date('2026-05-01T00:00:00Z') } });
  befriend(db, DELETED);
  member(db, MYTHIC, { sparks: 100 * 60 * 60, glory: 1_200_000, mints: 30, missions: 60 });
  befriend(db, MYTHIC);
  db.mythicSeat.rows.push({ id: 'seat-7', userId: MYTHIC, number: 7, edition: 1, glory: 1_200_000, grantedAt: new Date('2026-03-01T00:00:00Z') });

  return { db, service: new GameStandingService(db.prisma) };
};

const reader = { userId: READER, role: 'USER' as const };

/** Ce que la fiche d'un membre montre, ramené à la forme compacte — la référence de la parité. */
const compactOf = (single: UserGameProfileResponse): FriendGameCompact | undefined => {
  const standing = single.standing;
  if (standing === null || standing.ladder === undefined) return undefined;
  return {
    level: standing.ladder.level,
    tier: standing.ladder.tier,
    rank: standing.rank,
    division: standing.division5 ?? null,
    mythicSeat: standing.mythic ?? null,
    ...(standing.glory === undefined ? {} : { glory: standing.glory }),
  };
};

beforeEach(() => {
  hidingFromSearch.clear();
  hidingFromSearch.add(HIDES_FROM_SEARCH);
  privacyFails = false;
  sequence = 0;
});

describe('le jeu des amis en lot dit ce que la fiche de chacun dirait', () => {
  it.each([
    ['un lecteur ordinaire', reader],
    ['un administrateur', { userId: READER, role: 'ADMIN' as const }],
    ['un lecteur anonyme', null],
  ])('pour %s, membre par membre', async (_nom, viewer) => {
    const { service } = setup();

    const batch = await service.compactForMany({ viewer, targetIds: EVERYONE });

    for (const targetId of EVERYONE) {
      const single = compactOf(await service.standingFor({ viewer, targetId, now: NOW }));
      expect([targetId, batch.get(targetId)]).toEqual([targetId, single]);
    }
  });

  it('sert un bloc que le contrat partagé accepte, et rien d’autre que ses six clés', async () => {
    const { service } = setup();

    const batch = await service.compactForMany({ viewer: reader, targetIds: EVERYONE });

    expect(batch.size).toBeGreaterThan(0);
    for (const compact of batch.values()) {
      expect(friendGameCompactSchema.strict().safeParse(compact).success).toBe(true);
    }
  });
});

describe('ce que chaque lecteur voit', () => {
  it('un Ami lit le niveau, le rang et la division, jamais la Gloire', async () => {
    const { service } = setup();
    const compact = (await service.compactForMany({ viewer: reader, targetIds: [FRIEND] })).get(FRIEND);

    expect(compact).toEqual({ level: 20, tier: expect.any(String), rank: 'echo', division: expect.any(Number), mythicSeat: null });
    expect(compact).not.toHaveProperty('glory');
  });

  it('un Proche et un Sang lisent aussi la Gloire', async () => {
    const { service } = setup();
    const batch = await service.compactForMany({ viewer: reader, targetIds: [CLOSE, BLOOD] });

    expect(batch.get(CLOSE)).toMatchObject({ rank: 'conteur', glory: 16_000 });
    expect(batch.get(BLOOD)).toMatchObject({ rank: 'murmure', glory: 0 });
  });

  it('un membre du Mythe porte sa place et son édition, sans division', async () => {
    const { service } = setup();
    const compact = (await service.compactForMany({ viewer: reader, targetIds: [MYTHIC] })).get(MYTHIC);

    expect(compact).toMatchObject({ rank: 'mythe', division: null, mythicSeat: { number: 7, edition: 1 } });
  });

  it.each([
    ['que le lecteur a bloqué', BLOCKED],
    ['qui a bloqué le lecteur', BLOCKER],
    ['qui a masqué son jeu', HIDDEN_GAME],
    ['qui garde son rang pour lui', RANK_ME],
    ['dont le compte est supprimé', DELETED],
    ['qui n’est pas un ami et n’a rien ouvert', STRANGER],
    ['qui n’existe pas', UNKNOWN],
    ['dont l’identifiant est malformé', 'pas-un-identifiant'],
  ])('un membre %s est absent de la carte', async (_nom, targetId) => {
    const { service } = setup();
    const batch = await service.compactForMany({ viewer: reader, targetIds: [FRIEND, targetId] });

    expect([...batch.keys()]).toEqual([FRIEND]);
  });

  it('se cacher de la recherche plafonne « tout le monde » à « amis » : un inconnu ne lit plus rien', async () => {
    const { service } = setup();
    expect((await service.compactForMany({ viewer: reader, targetIds: [HIDES_FROM_SEARCH, STRANGER_OPEN] })).has(HIDES_FROM_SEARCH)).toBe(false);

    hidingFromSearch.clear();
    expect((await service.compactForMany({ viewer: reader, targetIds: [HIDES_FROM_SEARCH] })).has(HIDES_FROM_SEARCH)).toBe(true);
  });

  it('un plafond de recherche illisible ferme tout ce qui n’est pas ouvert aux amis', async () => {
    const { service } = setup();
    privacyFails = true;

    const batch = await service.compactForMany({ viewer: reader, targetIds: [FRIEND, STRANGER_OPEN] });

    expect([...batch.keys()]).toEqual([FRIEND]);
  });

  it('le lecteur se lit lui-même, Gloire comprise', async () => {
    const { db, service } = setup();
    db.gloryLedger.rows.push({ id: 'g-self', userId: READER, delta: 2500, reason: 'level', requestId: 'level:self' });

    expect((await service.compactForMany({ viewer: reader, targetIds: [READER] })).get(READER)).toMatchObject({ rank: 'echo', glory: 2500 });
  });

  it('ne lit rien pour une liste vide', async () => {
    const { service } = setup();
    expect((await service.compactForMany({ viewer: reader, targetIds: [] })).size).toBe(0);
  });
});

describe('une lecture groupée, pas une par ami', () => {
  const counting = (db: FakeGameDb) => {
    const calls: string[] = [];
    const prisma = new Proxy(db.prisma as unknown as Record<string, Record<string, unknown>>, {
      get: (target, model: string) => {
        const delegate = target[model];
        if (typeof delegate !== 'object' || delegate === null) return delegate;
        return new Proxy(delegate, {
          get: (inner, method: string) => {
            const fn = (inner as Record<string, unknown>)[method];
            if (typeof fn !== 'function') return fn;
            return (...args: unknown[]) => {
              calls.push(`${model}.${method}`);
              return (fn as (...a: unknown[]) => unknown).apply(inner, args);
            };
          },
        });
      },
    });
    return { calls, service: new GameStandingService(prisma as never) };
  };

  it('fait le même nombre de lectures pour deux amis et pour quarante', async () => {
    const few = setup();
    const many = setup();
    const crowd = Array.from({ length: 38 }, (_, i) => id(40 + i));
    for (const userId of crowd) {
      member(many.db, userId, { glory: 1000 + userId.length, mints: 1, missions: 2 });
      befriend(many.db, userId);
    }

    const a = counting(few.db);
    const b = counting(many.db);
    const two = await a.service.compactForMany({ viewer: reader, targetIds: [FRIEND, CLOSE] });
    const forty = await b.service.compactForMany({ viewer: reader, targetIds: [FRIEND, CLOSE, ...crowd] });

    expect(two.size).toBe(2);
    expect(forty.size).toBe(40);
    expect(b.calls.length).toBe(a.calls.length);
    expect(a.calls.length).toBeLessThanOrEqual(12);
    expect(a.calls.filter((call) => call.endsWith('.findUnique') && !call.startsWith('user.'))).toEqual([]);
  });
});
