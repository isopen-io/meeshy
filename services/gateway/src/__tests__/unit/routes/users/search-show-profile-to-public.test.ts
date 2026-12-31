/**
 * `/users/search` (#14486) : une cible masquée au Public perd `firstName`,
 * `lastName` et la présence dans la recherche — comme sur les portes de
 * profil. Un mineur sans choix stocké et un majeur ayant stocké `false`
 * rendent la MÊME forme ; un lecteur partageant une communauté voit la
 * fiche riche. Assertions sur la charge sérialisée (`app.inject`).
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: async (_viewer: unknown, ids: string[]) =>
      new Map(ids.map((id) => [id, { showOnline: true, showLastSeenTimestamp: true }])),
    resolveForTarget: async () => ({ showOnline: true, showLastSeenTimestamp: true }),
  }),
}));

import { searchUsers } from '../../../../routes/users/preferences';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';

const MINEUR = '507f1f77bcf86cd799439011';
const MAJEUR_CACHE = '507f1f77bcf86cd799439022';
const MAJEUR_VISIBLE = '507f1f77bcf86cd799439033';
const ETRANGER = '507f1f77bcf86cd799439044';
const COMMUNAUTE = '507f1f77bcf86cd799439055';

const compte = (id: string, username: string, displayName: string, birthDate: Date) => ({
  id,
  username,
  firstName: displayName,
  lastName: 'Famille',
  displayName,
  avatar: null,
  isOnline: true,
  lastActiveAt: new Date('2026-08-01T10:00:00Z'),
  systemLanguage: 'fr',
  equippedAvatarRing: 'ring-1',
  birthDate,
  isActive: true,
  deletedAt: null,
  blockedUserIds: [] as string[],
});

const COMPTES = [
  compte(MINEUR, 'mineur-cache', 'Mina', new Date('2012-06-01T00:00:00Z')),
  compte(MAJEUR_CACHE, 'majeur-cache', 'Majeur', new Date('1990-06-01T00:00:00Z')),
  compte(MAJEUR_VISIBLE, 'majeur-visible', 'Visible', new Date('1990-06-01T00:00:00Z')),
];

const PRIVACY: Record<string, Record<string, unknown> | null> = {
  [MINEUR]: null,
  [MAJEUR_CACHE]: { showProfileToPublic: false },
  [MAJEUR_VISIBLE]: null,
};

const MEMBRES: Record<string, readonly string[]> = {
  [COMMUNAUTE]: ['c1'],
  [MINEUR]: ['c1'],
  [MAJEUR_CACHE]: ['c1'],
  [MAJEUR_VISIBLE]: ['c1'],
};

function prismaDouble() {
  return {
    communityMember: {
      findMany: jest.fn<any>(async (args: any) => {
        const wanted = typeof args?.where?.userId === 'string'
          ? [args.where.userId]
          : ((args?.where?.userId?.in as string[] | undefined) ?? []);
        return wanted.flatMap((userId) => (MEMBRES[userId] ?? []).map((communityId) => ({ userId, communityId })));
      }),
    },
    user: withBlockRawRead({
      findMany: jest.fn<any>(async (args: any) => {
        if (args?.where?.blockedUserIds) return [];
        const ids = args?.where?.id?.in as string[] | undefined;
        return ids ? COMPTES.filter((c) => ids.includes(c.id)) : COMPTES;
      }),
      findUnique: jest.fn<any>(async (args: any) => COMPTES.find((c) => c.id === args?.where?.id) ?? null),
      count: jest.fn<any>(async () => COMPTES.length),
    }),
    userPreferences: {
      findUnique: jest.fn<any>(async (args: any) => ({ userId: args?.where?.userId, privacy: PRIVACY[args?.where?.userId as string] ?? null })),
      findMany: jest.fn<any>(async (args: any) =>
        ((args?.where?.userId?.in as string[] | undefined) ?? []).map((userId) => ({ userId, privacy: PRIVACY[userId] ?? null })),
      ),
    },
    userPreference: { findMany: jest.fn<any>(async () => []), deleteMany: jest.fn<any>(async () => ({ count: 0 })) },
    userRelation: {
      findUnique: jest.fn<any>(async () => null),
      findMany: jest.fn<any>(async () => []),
    },
    friendRequest: {
      findFirst: jest.fn<any>(async () => null),
      findMany: jest.fn<any>(async () => []),
      count: jest.fn<any>(async () => 0),
    },
  };
}

async function monter(viewerId: string): Promise<FastifyInstance> {
  clearPrivacyPreferencesCache();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prismaDouble() as never);
  (app as unknown as { redis?: unknown }).redis = undefined;
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true, type: 'user', userId: viewerId,
      registeredUser: { id: viewerId, role: 'USER' },
    };
    (req as any).user = { userId: viewerId, role: 'USER' };
  });
  await searchUsers(app);
  await app.ready();
  return app;
}

const parId = (res: Awaited<ReturnType<FastifyInstance['inject']>>, id: string): Record<string, unknown> =>
  (res.json().data as Array<Record<string, unknown>>).find((u) => u.id === id)!;

describe('`/users/search` réduit les cibles masquées', () => {
  it('un mineur masqué et un majeur masqué rendent la même forme, sans noms ni présence', async () => {
    const app = await monter(ETRANGER);
    const res = await app.inject({ method: 'GET', url: '/users/search?q=cache' });
    expect(res.statusCode).toBe(200);
    const mineur = parId(res, MINEUR);
    const majeur = parId(res, MAJEUR_CACHE);
    expect(Object.keys(mineur).sort()).toEqual(Object.keys(majeur).sort());
    for (const cible of [mineur, majeur]) {
      for (const champ of ['firstName', 'lastName', 'isOnline', 'lastActiveAt']) expect(champ in cible).toBe(false);
      expect(cible.username).toBeDefined();
      expect(cible.displayName).toBeDefined();
    }
    await app.close();
  });

  it('un majeur non masqué garde noms et présence dans la recherche', async () => {
    const app = await monter(ETRANGER);
    const res = await app.inject({ method: 'GET', url: '/users/search?q=cache' });
    const visible = parId(res, MAJEUR_VISIBLE);
    expect(visible.firstName).toBe('Visible');
    expect(visible.lastName).toBe('Famille');
    expect(visible.isOnline).toBe(true);
    await app.close();
  });

  it('un lecteur partageant une communauté voit la fiche riche d’une cible masquée', async () => {
    const app = await monter(COMMUNAUTE);
    const res = await app.inject({ method: 'GET', url: '/users/search?q=cache' });
    const majeur = parId(res, MAJEUR_CACHE);
    expect(majeur.firstName).toBe('Majeur');
    expect(majeur.lastName).toBe('Famille');
    expect(majeur.isOnline).toBe(true);
    await app.close();
  });
});
