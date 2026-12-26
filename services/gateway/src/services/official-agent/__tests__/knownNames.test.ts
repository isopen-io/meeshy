import { describe, expect, it } from '@jest/globals';
import { namesKnownTo } from '../knownNames';

type Row = { readonly id: string } & Record<string, unknown>;
type Page = { where: { ownerId: string }; take: number; cursor?: { id: string }; skip?: number };

const pages = (rows: readonly Row[], reads: { count: number }) => async ({ take, cursor, skip = 0 }: Page) => {
  reads.count += 1;
  const from = cursor ? rows.findIndex((row) => row.id === cursor.id) + skip : 0;
  return rows.slice(from, from + take);
};

const numbered = (count: number, row: (n: number) => Record<string, unknown>): Row[] =>
  Array.from({ length: count }, (_, n) => ({ id: `r${n}`, ...row(n) }));

const world = ({ friends = 0, aliases = 0, contacts = 0 } = {}) => {
  const reads = { count: 0 };
  const biggestIn = { length: 0 };
  const prisma = {
    user: {
      findUnique: async () => ({ username: 'awa', displayName: 'Awa', firstName: null, lastName: null }),
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        biggestIn.length = Math.max(biggestIn.length, where.id.in.length);
        return where.id.in.map((id) => ({ username: id, displayName: `Ami ${id}`, firstName: null, lastName: null }));
      },
    },
    userRelation: { findMany: async () => [] },
    friendRequest: { findMany: async () => numbered(friends, (n) => ({ senderId: 'awa', receiverId: `f${n}`, status: 'accepted' })) },
    contactAlias: { findMany: pages(numbered(aliases, (n) => ({ name: `Surnom ${n}` })), reads) },
    userContact: { findMany: pages(numbered(contacts, (n) => ({ displayName: `Contact ${n}`, usernames: [] })), reads) },
  };
  return { prisma: prisma as never, reads, biggestIn };
};

describe('namesKnownTo — aucun nom ne s’oublie en silence (#24284)', () => {
  it('lit un carnet entier, aussi long soit-il', async () => {
    const { prisma } = world({ aliases: 2300, contacts: 7001 });
    const names = new Set(await namesKnownTo(prisma, 'awa'));
    for (const name of ['Awa', 'Surnom 0', 'Surnom 2299', 'Contact 0', 'Contact 4999', 'Contact 7000']) expect(names.has(name)).toBe(true);
  });

  it('un carnet court se lit d’un coup', async () => {
    const { prisma, reads } = world({ aliases: 2, contacts: 3 });
    await namesKnownTo(prisma, 'awa');
    expect(reads.count).toBe(2);
  });

  it('lit les amis par petites parts : une longue liste gèle la base', async () => {
    const { prisma, biggestIn } = world({ friends: 250 });
    const names = await namesKnownTo(prisma, 'awa');
    expect(names).toContain('Ami f249');
    expect(biggestIn.length).toBeLessThanOrEqual(100);
  });
});
