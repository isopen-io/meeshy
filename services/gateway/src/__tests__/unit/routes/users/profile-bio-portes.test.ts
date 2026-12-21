/**
 * #19395 — les PORTES de la fiche servent la bio traduite, par le VRAI sérialiseur.
 *
 * `withServedBio` compose `bioLanguage` et `bioTranslation` ; un champ produit et non
 * DÉCLARÉ par le schéma de réponse est supprimé par fast-json-stringify sans un mot. L'alias
 * `/u/:username` déclarait sa propre liste de propriétés : la bio y partait, sa langue et sa
 * traduction non. La carte brute (`bioTranslations`) ne sort par aucune porte.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyRequest } from 'fastify';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logWarn: jest.fn() }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));
jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));
jest.mock('../../../../middleware/auth', () => ({
  authUserCacheKey: jest.fn((id: string) => `auth:user:${id}`),
  createUnifiedAuthMiddleware: jest.fn(() => async () => {}),
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ del: jest.fn<any>().mockResolvedValue(undefined), setnx: jest.fn<any>().mockResolvedValue(false) })),
}));

const VIEWER = '507f1f77bcf86cd7994390fe';

jest.mock('../../../../routes/users/presence-gate', () => ({
  viewerFromRequest: () => null,
  presenceFor: () => null,
  applyPresenceVisibilityAsOffline: (rows: unknown) => rows,
  gateProfilePresence: async (_f: unknown, _r: unknown, user: unknown) => user,
  getOptionalAuth: () => async (req: FastifyRequest & { authContext?: unknown }) => {
    req.authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: VIEWER, registeredUser: { id: VIEWER, role: 'USER' } };
  },
}));

import { getUserById, getUserByUsername } from '../../../../routes/users/profile';
import { bioSourceHash } from '../../../../services/profile/bioTranslation';

const USER_ID = '507f1f77bcf86cd799439011';
const BIO = 'Je suis une designeuse et je vis à Lyon avec mes deux chats.';

const ligne = () => ({
  id: USER_ID, username: 'alice', firstName: 'A', lastName: 'S', displayName: 'Alice',
  avatar: null, banner: null, bio: BIO, role: 'USER', isOnline: false, lastActiveAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'), voiceModel: null, deactivatedAt: null,
  city: null, cityCircle: null, profileAccentColor: null,
  bioLanguage: 'fr',
  bioTranslations: {
    it: { text: 'Sono una designer e vivo a Lione.', sourceHash: bioSourceHash(BIO) },
    de: { text: 'Ich bin Designerin.', sourceHash: bioSourceHash(BIO) },
  },
});

async function lireFiche(url: string) {
  const row = ligne();
  const prisma = {
    profileAddress: { findMany: async () => [] },
    communityMember: { findMany: async () => [] },
    user: {
      findFirst: jest.fn<any>(async (a?: any) => (a?.where?.blockedUserIds ? null : row)),
      findUnique: jest.fn<any>(async () => ({ systemLanguage: 'it', regionalLanguage: 'fr', customDestinationLanguage: null, deviceLocale: null })),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async () => {});
  app.decorate('prisma', prisma as never);
  await app.register(async (i) => {
    await getUserById(i);
    await getUserByUsername(i);
  }, { prefix: '/api/v1' });
  await app.ready();
  const res = await app.inject({ method: 'GET', url: `/api/v1${url}` });
  await app.close();
  return res;
}

describe('#19395 — chaque porte de la fiche sert la bio dans le Prisme du lecteur', () => {
  it.each(['/u/alice', `/users/${USER_ID}`])('%s : bio inchangée, sa langue, sa traduction italienne — jamais la carte brute', async (url) => {
    const res = await lireFiche(url);
    expect(res.statusCode).toBe(200);
    const data = res.json().data as Record<string, unknown>;
    expect(data.bio).toBe(BIO);
    expect(data.bioLanguage).toBe('fr');
    expect(data.bioTranslation).toEqual({ language: 'it', text: 'Sono una designer e vivo a Lione.' });
    expect(data).not.toHaveProperty('bioTranslations');
    expect(JSON.stringify(data)).not.toContain('Ich bin Designerin.');
  });
});
