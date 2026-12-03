/**
 * #21416 — la fiche d'une personne sert, sur `?expand=relation`, le nom
 * personnel que le LECTEUR lui donne (`contactName`), pour que « Renommer » se
 * fasse depuis le profil. Les témoins traversent `app.inject`, donc le vrai
 * sérialiseur : un champ produit et non déclaré y serait supprimé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => undefined }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../routes/users/presence-gate', () => ({
  ...(jest.requireActual('../../../../routes/users/presence-gate') as object),
  getOptionalAuth: () => async () => undefined,
}));

import { directoryPersonRoutes } from '../../../../routes/directory/person';

const CIBLE = '507f1f77bcf86cd799439011';
const LECTEUR = '507f1f77bcf86cd799439022';

type Alias = { readonly ownerId: string; readonly targetUserId: string; readonly name: string | null };

function prismaDouble(alias: readonly Alias[], aliasEnPanne = false) {
  const findMany = jest.fn<any>(async (args: any) => {
    if (aliasEnPanne) throw new Error('mongo down');
    return alias.filter((ligne) => ligne.ownerId === args.where.ownerId && args.where.targetUserId.in.includes(ligne.targetUserId));
  });
  return {
    profileAddress: { findMany: async () => [] },
    communityMember: { findMany: async () => [] },
    contactAlias: { findMany },
    userContact: { findMany: jest.fn<any>(async () => []) },
    user: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn<any>(async (args?: any) =>
        args?.where?.blockedUserIds
          ? null
          : { id: CIBLE, username: 'cible', displayName: 'Ada', avatar: null, role: 'USER', createdAt: new Date('2025-01-01T00:00:00Z') }),
      findUnique: jest.fn<any>(async () => null),
    },
    friendRequest: { findFirst: jest.fn<any>(async () => null), count: jest.fn<any>(async () => 0) },
  };
}

async function monter(viewerId: string | null, prisma: ReturnType<typeof prismaDouble>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.addHook('onRequest', async (req: any) => {
    req.authContext = viewerId
      ? { isAuthenticated: true, userId: viewerId, registeredUser: { id: viewerId, role: 'USER' } }
      : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' };
  });
  await app.register(directoryPersonRoutes, { prefix: '/api/v1/directory' });
  await app.ready();
  return app;
}

const lire = async (app: FastifyInstance, qs: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/v1/directory/people/${CIBLE}${qs}` });
  await app.close();
  return res;
};

describe('#21416 — la fiche sert le nom personnel que le lecteur donne à la personne', () => {
  it('sert MON nom pour elle sur `?expand=relation`, jamais celui d’un autre', async () => {
    const prisma = prismaDouble([
      { ownerId: '507f1f77bcf86cd799439033', targetUserId: CIBLE, name: 'La Patronne' },
      { ownerId: LECTEUR, targetUserId: CIBLE, name: 'Tata Ada' },
    ]);

    const data = (await lire(await monter(LECTEUR, prisma), '?expand=relation')).json().data;

    expect(data.contactName).toBe('Tata Ada');
    expect(data.displayName).toBe('Ada');
  });

  it('sert `null` quand je ne lui ai donné aucun nom, ou que je l’ai vidé', async () => {
    const prisma = prismaDouble([{ ownerId: LECTEUR, targetUserId: CIBLE, name: null }]);

    const data = (await lire(await monter(LECTEUR, prisma), '?expand=relation')).json().data;

    expect(data).toHaveProperty('contactName', null);
  });

  it('survit à la restriction `?fields=` : le nom voyage avec la relation', async () => {
    const prisma = prismaDouble([{ ownerId: LECTEUR, targetUserId: CIBLE, name: 'Tata Ada' }]);

    const data = (await lire(await monter(LECTEUR, prisma), '?expand=relation&fields=id')).json().data;

    expect(data.contactName).toBe('Tata Ada');
  });

  it('ne pose pas la question sans `expand=relation`, ni pour soi', async () => {
    const sans = prismaDouble([{ ownerId: LECTEUR, targetUserId: CIBLE, name: 'Tata Ada' }]);
    const dataSans = (await lire(await monter(LECTEUR, sans), '')).json().data;
    expect('contactName' in dataSans).toBe(false);
    expect(sans.contactAlias.findMany).not.toHaveBeenCalled();

    const soi = prismaDouble([{ ownerId: CIBLE, targetUserId: CIBLE, name: 'Moi' }]);
    const dataSoi = (await lire(await monter(CIBLE, soi), '?expand=relation')).json().data;
    expect(dataSoi).toHaveProperty('contactName', null);
    expect(soi.contactAlias.findMany).not.toHaveBeenCalled();
  });

  it('une panne de la lecture du nom ne retire pas la fiche : le champ est omis', async () => {
    const res = await lire(await monter(LECTEUR, prismaDouble([], true)), '?expand=relation');

    expect(res.statusCode).toBe(200);
    expect(res.json().data.relation).toBe('none');
    expect('contactName' in res.json().data).toBe(false);
  });
});
