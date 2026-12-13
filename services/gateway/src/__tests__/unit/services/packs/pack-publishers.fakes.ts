/**
 * Le double Prisma des ÉDITEURS (#16274) : `partnerProfile`, `user` et
 * `adminAuditLog`, et la lecture `{ slug: null } | { slug: { isSet: false } }`
 * d'un profil d'avant les éditeurs, dont le champ est ABSENT.
 *
 * SANS index unique (audit #16274, constats 1 et 2) : comme une base où la
 * migration n'a pas encore tourné, il accepte deux profils pour un compte ou
 * deux profils à la même adresse. Seul `upsert` est atomique, comme celui de
 * Mongo sur une clé. Le code doit tenir l'unicité sans supposer l'index.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesNegation } from '../../../helpers/mongo-where';

export type PublisherUserSeed = {
  readonly username: string;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly blockedUserIds?: readonly string[];
  readonly isActive?: boolean;
  readonly deactivatedAt?: Date | null;
  readonly deletedAt?: Date | null;
  readonly emailVerifiedAt?: Date | null;
  readonly phoneVerifiedAt?: Date | null;
};

export type ProfileRow = Record<string, unknown> & { id: string; userId: string; displayName: string; slug?: string | null };

type Where = Record<string, unknown>;

const fieldMatches = (row: Record<string, unknown>, key: string, condition: unknown): boolean => {
  const value = row[key];
  if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
    const spec = condition as Record<string, unknown>;
    if ('in' in spec) return (spec.in as readonly unknown[]).includes(value);
    if ('notIn' in spec) return !(spec.notIn as readonly unknown[]).includes(value);
    if ('isSet' in spec) return spec.isSet === (key in row && value !== undefined);
    if ('not' in spec) return spec.not === null ? value !== null && value !== undefined : value !== spec.not;
  }
  if (key === 'NOT') return matchesNegation(row, condition, whereMatches);
  if (condition === null) return key in row && value === null;
  return value === condition;
};

export const whereMatches = (row: Record<string, unknown>, where: Where | undefined): boolean =>
  Object.entries(where ?? {}).every(([key, condition]) =>
    key === 'OR' ? (condition as readonly Where[]).some((branch) => whereMatches(row, branch)) : fieldMatches(row, key, condition),
  );

const project = (row: Record<string, unknown> | undefined, select: Record<string, unknown> | undefined) => {
  if (row === undefined) return null;
  if (select === undefined) return { ...row };
  return Object.fromEntries(Object.keys(select).map((key) => [key, row[key] ?? null]));
};

const accountOf = (id: string, seed: PublisherUserSeed) => ({ id, isActive: true, deactivatedAt: null, deletedAt: null, emailVerifiedAt: null, phoneVerifiedAt: null, blockedUserIds: [] as readonly string[], ...seed });

type UserWhere = { readonly id?: string; readonly blockedUserIds?: { readonly has: string } };

const userMatches = (account: { readonly id: string; readonly blockedUserIds?: readonly string[] }, where: UserWhere): boolean =>
  (where.id === undefined || account.id === where.id) && (where.blockedUserIds === undefined || (account.blockedUserIds ?? []).includes(where.blockedUserIds.has));

/** Un compte inscrit, actif et à l'adresse vérifiée : le compte ordinaire d'une suite qui ne teste pas la vérification. */
export const verifiedAccount = (id: string): PublisherUserSeed => ({ username: `user_${id.slice(-4)}`, emailVerifiedAt: new Date('2026-01-01T00:00:00Z') });

/**
 * `fallback` : le compte rendu pour un identifiant que la suite n'a pas semé
 * (`verifiedAccount` pour les suites des boutiques) ; absent, le compte est inconnu.
 */
export type AuditRow = Record<string, unknown>;

export function publisherModels(seedUsers: Readonly<Record<string, PublisherUserSeed>>, profiles: ProfileRow[] = [], fallback?: (id: string) => PublisherUserSeed) {
  let seq = 0;
  const users = new Map(Object.entries(seedUsers).map(([id, seed]) => [id, accountOf(id, seed)]));
  const accountFor = (id: string) => users.get(id) ?? (fallback === undefined ? undefined : accountOf(id, fallback(id)));
  const audit: AuditRow[] = [];
  const auditState = { down: false };
  const insert = (data: Record<string, unknown>) => {
    const row: ProfileRow = { id: `68e00000000000000000${String((seq += 1)).padStart(4, '0')}`, verifiedAt: null, verifiedBy: null, website: null, logoSrc: null, ...data, userId: String(data.userId), displayName: String(data.displayName) };
    profiles.push(row);
    return row;
  };

  const partnerProfile = {
    findUnique: async ({ where, select }: { where: Where; select?: Record<string, unknown> }) => project(profiles.find((row) => whereMatches(row, where)), select),
    findFirst: async ({ where, select }: { where: Where; select?: Record<string, unknown> }) => project(profiles.find((row) => whereMatches(row, where)), select),
    findMany: async ({ where, select, orderBy }: { where?: Where; select?: Record<string, unknown>; orderBy?: Record<string, 'asc' | 'desc'> }) => {
      const hits = profiles.filter((row) => whereMatches(row, where));
      const sorted = orderBy?.createdAt === 'desc' ? [...hits].reverse() : hits;
      return sorted.map((row) => project(row, select));
    },
    create: async ({ data, select }: { data: Record<string, unknown>; select?: Record<string, unknown> }) => project(insert(data), select),
    upsert: async ({ where, create, update, select }: { where: Where; create: Record<string, unknown>; update: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const found = profiles.find((row) => whereMatches(row, where));
      if (found === undefined) return project(insert(create), select);
      Object.assign(found, update);
      return project(found, select);
    },
    updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hits = profiles.filter((row) => whereMatches(row, where));
      hits.forEach((row) => Object.assign(row, data));
      return { count: hits.length };
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const before = profiles.length;
      profiles.splice(0, profiles.length, ...profiles.filter((row) => !whereMatches(row, where)));
      return { count: before - profiles.length };
    },
    count: async ({ where }: { where?: Where }) => profiles.filter((row) => whereMatches(row, where)).length,
  };

  const user = {
    findFirst: async ({ where, select }: { where: UserWhere & { readonly OR?: readonly UserWhere[] }; select?: Record<string, unknown> }) => {
      const branches = where.OR ?? [where];
      const hit = [...users.values()].find((account) => branches.some((branch) => userMatches(account, branch)));
      return project(hit, select);
    },
    findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) => project(accountFor(where.id), select),
    findMany: async ({ where, select }: { where: { id: { in: readonly string[] } }; select?: Record<string, unknown> }) =>
      where.id.in.flatMap((id) => {
        const account = accountFor(id);
        return account === undefined ? [] : [project(account, select)];
      }),
  };

  const adminAuditLog = {
    create: async ({ data }: { data: AuditRow }) => {
      if (auditState.down) throw new Error('audit store unavailable');
      audit.push(data);
      return data;
    },
  };

  return { partnerProfile, user, adminAuditLog, profiles, users, audit, auditState };
}

export function memoryPublisherDb(seedUsers: Readonly<Record<string, PublisherUserSeed>>) {
  const models = publisherModels(seedUsers);
  const prisma = { partnerProfile: models.partnerProfile, user: models.user, adminAuditLog: models.adminAuditLog } as unknown as PrismaClient;
  return { prisma, profiles: models.profiles, users: models.users, audit: models.audit, auditState: models.auditState, partnerProfile: models.partnerProfile };
}
