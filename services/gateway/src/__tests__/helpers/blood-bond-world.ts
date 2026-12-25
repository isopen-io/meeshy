/**
 * Un monde EN MÉMOIRE pour la loi du Sang face au mode fantôme (#25217) : les
 * niveaux se lisent par la VRAIE loi (`niveauxParmi`, sur `relationStore`), les
 * blocages et l'état des comptes par un double de `user` qui honore les deux
 * formes que la passerelle envoie, et les préférences de trace par
 * `userPreferences`. Rien n'est décidé par le double : il rend des lignes.
 */
import { withBlockRawRead } from './block-raw-read';
import { jest } from '@jest/globals';
import { relationStore } from './user-relation-store';

export type WorldUser = {
  readonly id: string;
  readonly role?: string;
  readonly birthDate?: Date | null;
  readonly isActive?: boolean;
  readonly deletedAt?: Date | null;
  readonly deactivatedAt?: Date | null;
  readonly blockedUserIds?: readonly string[];
};

export type WorldPrivacy = Readonly<Record<string, Readonly<Record<string, boolean>>>>;

const userRow = (user: WorldUser) => ({
  role: 'USER',
  birthDate: null,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  blockedUserIds: [],
  ...user,
});

type UserWhere = { id?: { in?: string[] } | string; blockedUserIds?: { has?: string } };

const matchesUser = (row: ReturnType<typeof userRow>, where: UserWhere | undefined): boolean => {
  const id = where?.id;
  const idMatches = typeof id === 'string' ? row.id === id : !id?.in || id.in.includes(row.id);
  const has = where?.blockedUserIds?.has;
  return idMatches && (has === undefined || row.blockedUserIds.includes(has));
};

const project = (row: Record<string, unknown>, select: Record<string, boolean> | undefined) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

export const sangRelation = (a: string, b: string, over: Record<string, unknown> = {}) => {
  const [userLowId, userHighId] = a < b ? [a, b] : [b, a];
  return {
    id: `rel-${userLowId.slice(0, 4)}${userHighId.slice(0, 4)}`,
    userLowId,
    userHighId,
    grantedByLow: 'BLOOD',
    grantedByHigh: 'BLOOD',
    transitions: [],
    updatedAt: new Date('2026-10-01T00:00:00.000Z'),
    ...over,
  };
};

export function bloodBondWorld(seed: {
  readonly users: readonly WorldUser[];
  readonly relations?: readonly Record<string, unknown>[];
  readonly privacy?: WorldPrivacy;
}) {
  const rows = seed.users.map(userRow);
  const relations = relationStore({ relations: seed.relations ?? [] });
  const privacy = seed.privacy ?? {};
  const userRelationFindMany = jest.fn(relations.prisma.userRelation.findMany);
  const prisma = {
    ...relations.prisma,
    userRelation: { ...relations.prisma.userRelation, findMany: userRelationFindMany },
    user: withBlockRawRead({
      findMany: jest.fn(async (args: { where?: UserWhere; select?: Record<string, boolean> }) =>
        rows.filter((row) => matchesUser(row, args.where)).map((row) => project(row, args.select)),
      ),
      findUnique: jest.fn(async (args: { where: { id: string }; select?: Record<string, boolean> }) => {
        const row = rows.find((candidate) => candidate.id === args.where.id);
        return row ? project(row, args.select) : null;
      }),
    }),
    userPreferences: {
      findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => privacy[id]).map((id) => ({ userId: id, privacy: privacy[id] })),
      ),
    },
    userPreference: { findMany: jest.fn(async () => []) },
    communityMember: { findMany: jest.fn(async () => []) },
  };
  return { prisma, levelReads: userRelationFindMany };
}
