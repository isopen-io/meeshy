/**
 * @jest-environment node
 *
 * Unit tests for the bidirectional block helper `isBlockedBetween`.
 *
 * Prisma is mocked — these tests verify the helper's query shape and
 * boolean resolution without touching the database. The block model is
 * `User.blockedUserIds: String[]` (no Block table): `A.blockedUserIds`
 * containing `B.id` means "A blocked B".
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { findBlockerIds, isBlockedBetween, getBlockedUserIdsAmong, getBlockRelatedUserIds } from '../blocking';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

function createMockPrisma(findFirstImpl: (args: unknown) => unknown) {
  const findFirst = jest.fn(findFirstImpl as never);
  const prisma = { user: { findFirst } } as unknown as PrismaClient;
  return { prisma, findFirst };
}

describe('isBlockedBetween', () => {
  it('returns true when A blocked B', async () => {
    // The OR query matches the row where id=A has B in blockedUserIds.
    const { prisma, findFirst } = createMockPrisma(() => ({ id: 'A' }));

    await expect(isBlockedBetween(prisma, 'A', 'B')).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('returns true when B blocked A (other direction)', async () => {
    const { prisma } = createMockPrisma(() => ({ id: 'B' }));

    await expect(isBlockedBetween(prisma, 'A', 'B')).resolves.toBe(true);
  });

  it('returns false when neither blocked the other', async () => {
    const { prisma } = createMockPrisma(() => null);

    await expect(isBlockedBetween(prisma, 'A', 'B')).resolves.toBe(false);
  });

  it('returns false for equal ids without querying the database', async () => {
    const { prisma, findFirst } = createMockPrisma(() => ({ id: 'A' }));

    await expect(isBlockedBetween(prisma, 'A', 'A')).resolves.toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('queries both directions in a single findFirst with an OR clause', async () => {
    const { prisma, findFirst } = createMockPrisma(() => null);

    await isBlockedBetween(prisma, 'A', 'B');

    expect(findFirst).toHaveBeenCalledTimes(1);
    const arg = findFirst.mock.calls[0][0] as {
      where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> };
      select: { id: boolean };
    };
    expect(arg.where.OR).toEqual([
      { id: 'A', blockedUserIds: { has: 'B' } },
      { id: 'B', blockedUserIds: { has: 'A' } },
    ]);
    expect(arg.select).toEqual({ id: true });
  });
});

describe('getBlockedUserIdsAmong', () => {
  function createMockPrisma(opts: {
    findManyResult?: Array<{ id: string }>;
    findUniqueResult?: { blockedUserIds: string[] } | null;
  }) {
    const findMany = jest.fn(async () => opts.findManyResult ?? []);
    const findUnique = jest.fn(async () => opts.findUniqueResult ?? null);
    const prisma = { user: { findMany, findUnique } } as unknown as PrismaClient;
    return { prisma, findMany, findUnique };
  }

  it('returns empty set without querying when candidateIds is empty', async () => {
    const { prisma, findMany, findUnique } = createMockPrisma({});

    await expect(getBlockedUserIdsAmong(prisma, 'A', [])).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('excludes the userId itself from candidates without querying when it is the only candidate', async () => {
    const { prisma, findMany } = createMockPrisma({});

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['A'])).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });

  it('includes candidates who blocked userId', async () => {
    const { prisma } = createMockPrisma({ findManyResult: [{ id: 'B' }] });

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['B', 'C'])).resolves.toEqual(new Set(['B']));
  });

  it('includes candidates userId blocked (other direction)', async () => {
    const { prisma } = createMockPrisma({ findUniqueResult: { blockedUserIds: ['C'] } });

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['B', 'C'])).resolves.toEqual(new Set(['C']));
  });

  it('unions both directions and dedupes candidateIds', async () => {
    const { prisma } = createMockPrisma({
      findManyResult: [{ id: 'B' }],
      findUniqueResult: { blockedUserIds: ['C', 'not-a-candidate'] },
    });

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['B', 'B', 'C'])).resolves.toEqual(new Set(['B', 'C']));
  });

  it('returns empty set when neither direction has a block', async () => {
    const { prisma } = createMockPrisma({ findUniqueResult: { blockedUserIds: [] } });

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['B', 'C'])).resolves.toEqual(new Set());
  });

  it('handles a null blockedUserIds row gracefully', async () => {
    const { prisma } = createMockPrisma({ findUniqueResult: null });

    await expect(getBlockedUserIdsAmong(prisma, 'A', ['B'])).resolves.toEqual(new Set());
  });
});

/** La lecture brute de « qui a bloqué A ? », telle que Mongo la rend. */
const rawIds = (ids: readonly string[]) => ids.map((id) => ({ _id: { $oid: id } }));

describe('findBlockerIds', () => {
  it('lit les bloqueurs par une égalité sur le tableau, la seule forme que l\'index sert', async () => {
    const findRaw = jest.fn(async (_args: unknown) => rawIds(['B', 'C']));
    const prisma = { user: { findRaw } } as unknown as PrismaClient;

    await expect(findBlockerIds(prisma, 'A')).resolves.toEqual(['B', 'C']);
    expect(findRaw.mock.calls).toEqual([[{ filter: { blockedUserIds: { $oid: 'A' } }, options: { projection: { _id: 1 } } }]]);
  });

  it('une lecture en panne LÈVE : jamais une liste vide, qui ouvrirait le blocage', async () => {
    const findRaw = jest.fn(async () => { throw new Error('mongo down'); });
    const prisma = { user: { findRaw } } as unknown as PrismaClient;

    await expect(findBlockerIds(prisma, 'A')).rejects.toThrow('mongo down');
  });
});

describe('getBlockRelatedUserIds', () => {
  function createMockPrisma(opts: {
    blockers?: readonly string[];
    findUniqueResult?: { blockedUserIds: string[] } | null;
  }) {
    const findRaw = jest.fn(async (_args: unknown) => rawIds(opts.blockers ?? []));
    const findMany = jest.fn(async (_args: unknown) => []);
    const findUnique = jest.fn(async (_args: unknown) => opts.findUniqueResult ?? null);
    const prisma = { user: { findRaw, findMany, findUnique } } as unknown as PrismaClient;
    return { prisma, findRaw, findMany, findUnique };
  }

  it('unions both directions of the block relation', async () => {
    const { prisma } = createMockPrisma({
      blockers: ['B'],
      findUniqueResult: { blockedUserIds: ['C'] },
    });

    await expect(getBlockRelatedUserIds(prisma, 'A')).resolves.toEqual(new Set(['B', 'C']));
  });

  it('asks for who-blocked-me WITHOUT an id filter, and never through a full read of the accounts', async () => {
    // This helper exists for the callers whose only candidate list would be the
    // entire connected population, so it must not carry an `id` filter at all.
    // `findMany({ blockedUserIds: { has } })` reads the whole User collection:
    // Prisma turns it into an `$expr` that no index serves.
    const { prisma, findRaw, findMany } = createMockPrisma({});

    await getBlockRelatedUserIds(prisma, 'A');

    expect(findRaw).toHaveBeenCalledTimes(1);
    expect((findRaw.mock.calls[0][0] as { filter: unknown }).filter).toEqual({ blockedUserIds: { $oid: 'A' } });
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([['the blockers', 'findRaw'], ['the blocked list', 'findUnique']] as const)('a failed read of %s throws — the caller decides, it is never « no block »', async (_name, method) => {
    const mock = createMockPrisma({ blockers: ['B'], findUniqueResult: { blockedUserIds: ['C'] } });
    mock[method].mockRejectedValue(new Error('mongo down') as never);

    await expect(getBlockRelatedUserIds(mock.prisma, 'A')).rejects.toThrow('mongo down');
  });

  it('never reports the user as blocking themselves', async () => {
    const { prisma } = createMockPrisma({
      blockers: ['A'],
      findUniqueResult: { blockedUserIds: ['A'] },
    });

    await expect(getBlockRelatedUserIds(prisma, 'A')).resolves.toEqual(new Set());
  });

  it('handles a missing user row gracefully', async () => {
    const { prisma } = createMockPrisma({ findUniqueResult: null });

    await expect(getBlockRelatedUserIds(prisma, 'A')).resolves.toEqual(new Set());
  });

  it('returns an empty set when the user has no block relation at all', async () => {
    const { prisma } = createMockPrisma({ findUniqueResult: { blockedUserIds: [] } });

    await expect(getBlockRelatedUserIds(prisma, 'A')).resolves.toEqual(new Set());
  });
});

describe('getBlockedUserIdsAmong — au-delà de 50 candidats, la liste n\'est plus envoyée à la base', () => {
  const crowd = (size: number) => Array.from({ length: size }, (_, i) => `candidate-${i}`);
  const world = (blockers: readonly string[], blocked: readonly string[]) => {
    const findRaw = jest.fn(async (_args: unknown) => rawIds(blockers));
    const findMany = jest.fn(async (args: unknown) => {
      const { where } = args as { where: { id: { in: string[] } } };
      return blockers.filter((id) => where.id.in.includes(id)).map((id) => ({ id }));
    });
    const findUnique = jest.fn(async (_args: unknown) => ({ blockedUserIds: [...blocked] }));
    return { prisma: { user: { findRaw, findMany, findUnique } } as unknown as PrismaClient, findRaw, findMany, findUnique };
  };

  it.each([50, 51, 400])('%i candidats : les deux sens, et rien qui ne soit candidat', async (size) => {
    const { prisma } = world(['candidate-3', 'outsider'], ['candidate-7', 'stranger']);

    await expect(getBlockedUserIdsAmong(prisma, 'A', [...crowd(size), 'A'])).resolves.toEqual(new Set(['candidate-3', 'candidate-7']));
  });

  it('51 candidats : aucune lecture ne porte leur liste', async () => {
    const { prisma, findMany, findRaw } = world([], []);

    await getBlockedUserIdsAmong(prisma, 'A', crowd(51));

    expect(findMany).not.toHaveBeenCalled();
    expect(findRaw).toHaveBeenCalledTimes(1);
  });

  it('une lecture en panne lève encore', async () => {
    const { prisma, findRaw } = world([], []);
    findRaw.mockRejectedValue(new Error('mongo down') as never);

    await expect(getBlockedUserIdsAmong(prisma, 'A', crowd(51))).rejects.toThrow('mongo down');
  });
});
