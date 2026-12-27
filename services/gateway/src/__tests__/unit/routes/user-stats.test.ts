/**
 * Tests for user-stats routes.
 *
 * Pure unit tests on the extracted `computeUserStats` helper (mock prisma).
 * The `/users/:id/stats` route is owned by routes/users/preferences.ts, so its
 * route-level tests live with that handler (see NOTE below).
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { computeUserStats } from '../../../routes/user-stats';

type StatsPrismaOverrides = {
  totalMessages?: number;
  totalConversations?: number;
  totalTranslations?: number;
  friendRequestsReceived?: number;
  languages?: Array<string | null>;
  createdAt?: Date | null;
  resolvedId?: string | null;
  /**
   * Count returned when `participant.count` is called WITHOUT an
   * `isActive: true` filter (i.e. counting every conversation the user has
   * ever joined, including left/banned/removed ones). Defaults to
   * `totalConversations` so existing tests are unaffected; set it higher than
   * `totalConversations` to prove the helper only counts active memberships.
   */
  totalConversationsIncludingInactive?: number;
  postsCount?: number;
  reelsCount?: number;
  storiesCount?: number;
};

/**
 * Minimal prisma double covering exactly the methods computeUserStats /
 * resolveUserId call. message.count returns different values based on the
 * `where` clause shape (translations filter ⇒ translations count).
 */
function buildPrisma(overrides: StatsPrismaOverrides = {}): PrismaClient {
  const {
    totalMessages = 0,
    totalConversations = 0,
    totalTranslations = 0,
    friendRequestsReceived = 0,
    languages = [],
    createdAt = new Date(),
    resolvedId = 'resolved-user-id',
    totalConversationsIncludingInactive = totalConversations,
    postsCount = 0,
    reelsCount = 0,
    storiesCount = 0,
  } = overrides;

  const prisma = {
    message: {
      count: jest.fn((args: { where?: { translations?: unknown } }) =>
        Promise.resolve(args?.where?.translations ? totalTranslations : totalMessages)
      ),
      groupBy: jest.fn(() =>
        Promise.resolve(languages.map((originalLanguage) => ({ originalLanguage })))
      ),
      findMany: jest.fn(() => Promise.resolve([])),
    },
    participant: {
      findMany: jest.fn(() => Promise.resolve([{ id: "p1" }])),
      // Honors the `isActive` filter so the double distinguishes
      // "active conversations" from "every conversation ever joined". A count
      // without `isActive: true` sweeps in left/banned/removed memberships
      // (Participant rows are soft-deactivated, never deleted).
      count: jest.fn((args: { where?: { isActive?: boolean } }) =>
        Promise.resolve(
          args?.where?.isActive === true
            ? totalConversations
            : totalConversationsIncludingInactive
        )
      ),
    },
    friendRequest: {
      count: jest.fn(() => Promise.resolve(friendRequestsReceived)),
    },
    post: {
      // Compteurs de contenu du profil : le double discrimine par type et
      // n'accepte que le filtre `deletedAt: { isSet: false }` (NOT_DELETED) —
      // un `deletedAt: null` brut ne matcherait rien sur Mongo.
      count: jest.fn((args: { where?: { type?: string; deletedAt?: unknown } }) => {
        const deletedFilter = args?.where?.deletedAt as { isSet?: boolean } | undefined;
        if (!deletedFilter || deletedFilter.isSet !== false) {
          return Promise.reject(new Error('post.count must filter deletedAt with NOT_DELETED ({ isSet: false })'));
        }
        switch (args?.where?.type) {
          case 'POST': return Promise.resolve(postsCount);
          case 'REEL': return Promise.resolve(reelsCount);
          case 'STORY': return Promise.resolve(storiesCount);
          default: return Promise.resolve(0);
        }
      }),
    },
    user: withBlockRawRead({
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(() =>
        Promise.resolve(createdAt ? { createdAt } : null)
      ),
      findFirst: jest.fn(() =>
        Promise.resolve(resolvedId ? { id: resolvedId } : null)
      ),
    }),
  };

  return prisma as unknown as PrismaClient;
}

describe('computeUserStats', () => {
  it('aggregates counts, languages and member days into the iOS shape', async () => {
    const createdAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const prisma = buildPrisma({
      totalMessages: 1200,
      totalConversations: 12,
      totalTranslations: 150,
      friendRequestsReceived: 60,
      languages: ['fr', 'en', 'es'],
      createdAt,
    });

    const stats = await computeUserStats(prisma, 'u1');

    expect(stats.totalMessages).toBe(1200);
    expect(stats.totalConversations).toBe(12);
    expect(stats.totalTranslations).toBe(150);
    expect(stats.friendRequestsReceived).toBe(60);
    expect(stats.languages).toEqual(['fr', 'en', 'es']);
    expect(stats.languagesUsed).toBe(3);
    expect(stats.memberDays).toBe(10);
  });

  it('returns the exact iOS UserStats keys', async () => {
    const stats = await computeUserStats(buildPrisma(), 'u1');
    expect(Object.keys(stats).sort()).toEqual(
      [
        'achievements',
        'friendRequestsReceived',
        'languages',
        'languagesUsed',
        'memberDays',
        'postsCount',
        'reelsCount',
        'storiesCount',
        'statusesCount',
        'totalConversations',
        'totalMessages',
        'totalTranslations',
      ].sort()
    );
  });

  it('counts posts, reels and stories by type with the NOT_DELETED filter', async () => {
    // Le compteur de stories dérivé côté client valait structurellement 0
    // (GET /posts/user/:id exclut le type STORY) — c'est le backend qui doit
    // fournir les totaux, stories expirées comprises (archive auteur).
    const stats = await computeUserStats(
      buildPrisma({ postsCount: 7, reelsCount: 3, storiesCount: 12 }),
      'u1'
    );

    expect(stats.postsCount).toBe(7);
    expect(stats.reelsCount).toBe(3);
    expect(stats.storiesCount).toBe(12);
  });

  it('computes achievement unlock state and progress against thresholds', async () => {
    const stats = await computeUserStats(
      buildPrisma({ totalMessages: 1000, totalConversations: 5 }),
      'u1'
    );

    const bavard = stats.achievements.find((a) => a.id === 'bavard');
    const connecteur = stats.achievements.find((a) => a.id === 'connecteur');

    expect(bavard).toMatchObject({
      isUnlocked: true,
      progress: 1,
      threshold: 1000,
      current: 1000,
    });
    expect(connecteur).toMatchObject({
      isUnlocked: false,
      progress: 0.5,
      threshold: 10,
      current: 5,
    });
    // every achievement carries the full shape iOS decodes
    for (const a of stats.achievements) {
      expect(a).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          name: expect.any(String),
          description: expect.any(String),
          icon: expect.any(String),
          color: expect.any(String),
          isUnlocked: expect.any(Boolean),
          progress: expect.any(Number),
          threshold: expect.any(Number),
          current: expect.any(Number),
        })
      );
    }
  });

  it('preserves legacy behavior: languagesUsed counts groupBy rows including a null group, languages drops nulls', async () => {
    const stats = await computeUserStats(
      buildPrisma({ languages: ['fr', 'en', null] }),
      'u1'
    );
    expect(stats.languages).toEqual(['fr', 'en']);
    expect(stats.languagesUsed).toBe(3);
  });

  it('treats a missing user as zero member days', async () => {
    const stats = await computeUserStats(buildPrisma({ createdAt: null }), 'u1');
    expect(stats.memberDays).toBe(0);
  });

  it('counts only ACTIVE conversations, not left/banned/removed ones', async () => {
    // The user is currently in 5 conversations but has ever joined 15
    // (10 rows soft-deactivated by leave/ban/delete-for-me — Participant rows
    // are never hard-deleted). totalConversations must reflect the 5 active,
    // NOT the 15 historical.
    const stats = await computeUserStats(
      buildPrisma({
        totalConversations: 5,
        totalConversationsIncludingInactive: 15,
      }),
      'u1'
    );

    expect(stats.totalConversations).toBe(5);

    // The `connecteur` achievement (threshold 10) must stay locked: the user is
    // actively in 5 conversations, so the over-count must not falsely unlock it.
    const connecteur = stats.achievements.find((a) => a.id === 'connecteur');
    expect(connecteur).toMatchObject({ isUnlocked: false, current: 5 });
  });

  it('filters participant.count by isActive: true', async () => {
    const prisma = buildPrisma();
    await computeUserStats(prisma, 'u1');

    const participantCount = (prisma as unknown as {
      participant: { count: jest.Mock };
    }).participant.count;

    expect(participantCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'u1', isActive: true }),
      })
    );
  });

  it('filters translated messages with the runtime-safe not:{equals:null} Json filter', async () => {
    const prisma = buildPrisma();
    await computeUserStats(prisma, 'u1');

    const messageCountCalls = (prisma as unknown as {
      message: { count: jest.Mock };
    }).message.count.mock.calls;

    const translationCountCall = messageCountCalls.find(
      (call: unknown[]) =>
        Array.isArray(call) &&
        call[0] &&
        typeof call[0] === 'object' &&
        'where' in call[0] &&
        'translations' in (call[0].where as Record<string, unknown>)
    );

    expect(translationCountCall).toBeDefined();
    const where = (translationCountCall?.[0] as { where: Record<string, unknown> }).where;
    expect(where.translations).toEqual({ not: { equals: null } });
    expect(where.NOT).toBeUndefined();
  });

  /*
   * LE PROFIL LENT (coque Android, `/u/:username` sur son squelette plus de
   * 9 s) — `sender: { userId }` est une RELATION : Prisma la traduit sur
   * MongoDB en un `$lookup` par document de la collection `Message`. Les trois
   * agrégations sur les messages doivent filtrer sur `senderId` (indexé), à
   * partir des identités du compte lues une seule fois.
   */
  it('counts messages by indexed senderId — never through the `sender` relation', async () => {
    const prisma = buildPrisma({ totalMessages: 3 });
    const doubles = prisma as unknown as {
      participant: { findMany: jest.Mock };
      message: { count: jest.Mock; groupBy: jest.Mock };
    };
    doubles.participant.findMany.mockImplementation(() => Promise.resolve([{ id: 'p-a' }, { id: 'p-b' }]));

    const stats = await computeUserStats(prisma, 'u1');

    expect(stats.totalMessages).toBe(3);
    expect(doubles.participant.findMany).toHaveBeenCalledTimes(1);
    expect(doubles.participant.findMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, select: { id: true } });
    const wheres = [...doubles.message.count.mock.calls, ...doubles.message.groupBy.mock.calls].map(
      (call: unknown[]) => (call[0] as { where: Record<string, unknown> }).where
    );
    expect(wheres).toHaveLength(3);
    for (const where of wheres) {
      expect(where.sender).toBeUndefined();
      expect(where.senderId).toEqual({ in: ['p-a', 'p-b'] });
    }
  });
});

// NOTE: `GET /users/:id/stats` (any user by id/username) is owned by
// `getUserStats` in routes/users/preferences.ts, NOT by userStatsRoutes — a
// second registration here collided with it (same find-my-way pattern) and
// crashed the gateway at boot with FST_ERR_DUPLICATED_ROUTE. The route-level
// tests for it therefore live with that handler; this file only covers the
// pure `computeUserStats` helper (above) and the `/users/me/stats*` family.
