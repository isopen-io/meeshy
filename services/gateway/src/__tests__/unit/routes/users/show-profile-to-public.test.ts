/**
 * `showProfileToPublic` (#14486) : un profil masqué au Public est indiscernable
 * d'un autre masqué, quel que soit l'âge déclaré du propriétaire.
 *
 * La décision ne lit jamais l'âge directement : un mineur sans choix stocké et
 * un majeur ayant stocké `false` rendent la MÊME forme réduite
 * (`id`, `username`, `displayName`, `avatar`, `profileDecor`) sur les portes
 * `/users/:id`, `/u/:username` et `/directory/people/:handle`. Soi-même, un ami
 * et un lecteur partageant une communauté voient la fiche entière. Les
 * assertions portent sur la charge SÉRIALISÉE (`app.inject`).
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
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

import { getUserById, getUserByUsername } from '../../../../routes/users/profile';
import { directoryPersonRoutes } from '../../../../routes/directory/person';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';

const MINEUR = '507f1f77bcf86cd799439011';
const MAJEUR_CACHE = '507f1f77bcf86cd799439022';
const MAJEUR_VISIBLE = '507f1f77bcf86cd799439033';
const ETRANGER = '507f1f77bcf86cd799439044';
const COMMUNAUTE = '507f1f77bcf86cd799439055';
const AMI = '507f1f77bcf86cd799439066';

const REDUITE = ['avatar', 'displayName', 'id', 'profileDecor', 'username'];

type Compte = Record<string, unknown>;

const riche = (id: string, username: string, displayName: string, birthDate: Date): Compte => ({
  id,
  username,
  firstName: displayName,
  lastName: 'Famille',
  displayName,
  avatar: null,
  banner: null,
  bio: `Bio de ${displayName}`,
  bioLanguage: 'fr',
  bioTranslations: {},
  role: 'USER',
  isOnline: true,
  lastActiveAt: new Date('2026-08-01T10:00:00Z'),
  deactivatedAt: null,
  createdAt: new Date('2025-01-01T00:00:00Z'),
  registrationCountry: 'FR',
  timezone: 'Europe/Paris',
  city: 'Lyon',
  cityCircle: 'PUBLIC',
  profileAccentColor: '#FF2E63',
  equippedAvatarRing: 'ring-1',
  equippedBanner: null,
  equippedBannerFrame: null,
  systemLanguage: 'fr',
  regionalLanguage: 'en',
  customDestinationLanguage: 'es',
  voiceModel: { voicePublicAt: new Date('2026-01-01T00:00:00Z'), referenceAudioUrl: 'https://exemple.fr/voix.mp3', totalDurationMs: 1200, qualityScore: 9 },
  birthDate,
  isActive: true,
  deletedAt: null,
  blockedUserIds: [],
});

const COMPTES: Record<string, Compte> = {
  [MINEUR]: riche(MINEUR, 'mineur-cache', 'Mina', new Date('2012-06-01T00:00:00Z')),
  [MAJEUR_CACHE]: riche(MAJEUR_CACHE, 'majeur-cache', 'Majeur', new Date('1990-06-01T00:00:00Z')),
  [MAJEUR_VISIBLE]: riche(MAJEUR_VISIBLE, 'majeur-visible', 'Visible', new Date('1990-06-01T00:00:00Z')),
  [ETRANGER]: riche(ETRANGER, 'etranger', 'Etranger', new Date('1990-06-01T00:00:00Z')),
  [COMMUNAUTE]: riche(COMMUNAUTE, 'communaute', 'Communaute', new Date('1990-06-01T00:00:00Z')),
  [AMI]: riche(AMI, 'ami', 'Ami', new Date('1990-06-01T00:00:00Z')),
};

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

const estAmi = (a: string, b: string): boolean =>
  (a === AMI && (b === MINEUR || b === MAJEUR_CACHE)) || (b === AMI && (a === MINEUR || a === MAJEUR_CACHE));

function prismaDouble(options: { decisionFails?: boolean } = {}) {
  return {
    profileAddress: { findMany: async () => [] },
    trackingLink: { findMany: async () => [] },
    userCommunityPreferences: { findMany: async () => [] },
    community: { findMany: async () => [] },
    userPreferences: {
      findUnique: jest.fn<any>(async (args: any) => {
        if (options.decisionFails && (args?.where?.userId === MINEUR || args?.where?.userId === MAJEUR_CACHE)) {
          throw new Error('lecture de la décision en échec');
        }
        const userId = args?.where?.userId as string;
        return { userId, privacy: PRIVACY[userId] ?? null };
      }),
      findMany: jest.fn<any>(async (args: any) =>
        ((args?.where?.userId?.in as string[] | undefined) ?? []).map((userId) => ({ userId, privacy: PRIVACY[userId] ?? null })),
      ),
    },
    userPreference: { findMany: jest.fn<any>(async () => []) },
    user: withBlockRawRead({
      findMany: jest.fn<any>(async (args: any) => {
        if (args?.where?.blockedUserIds) return [];
        const ids = args?.where?.id?.in as string[] | undefined;
        return ids ? ids.map((id) => COMPTES[id]).filter(Boolean) : [];
      }),
      findFirst: jest.fn<any>(async (args: any) => {
        if (args?.where?.blockedUserIds || args?.where?.OR) return null;
        if (args?.where?.id) return COMPTES[args.where.id] ?? null;
        if (args?.where?.username?.equals) {
          return Object.values(COMPTES).find((c) => String(c.username).toLowerCase() === String(args.where.username.equals).toLowerCase()) ?? null;
        }
        return null;
      }),
      findUnique: jest.fn<any>(async (args: any) => COMPTES[args?.where?.id] ?? null),
    }),
    userRelation: {
      findUnique: jest.fn<any>(async (args: any) => {
        const { userLowId, userHighId } = args?.where?.userLowId_userHighId ?? {};
        if (!estAmi(userLowId, userHighId)) return null;
        return { id: 'r1', userLowId, userHighId, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND', transitions: [] };
      }),
      findMany: jest.fn<any>(async () => []),
    },
    friendRequest: {
      findFirst: jest.fn<any>(async (args: any) => {
        const clauses = args?.where?.OR as Array<Record<string, unknown>> | undefined;
        const paire = clauses?.some((clause) => estAmi(String(clause.senderId ?? ''), String(clause.receiverId ?? '')));
        if (!paire) return null;
        return { id: 'fr1', status: 'accepted', senderId: AMI, receiverId: MINEUR, respondedAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') };
      }),
      findMany: jest.fn<any>(async () => []),
      count: jest.fn<any>(async () => 0),
    },
    communityMember: {
      findMany: jest.fn<any>(async (args: any) => {
        const wanted = typeof args?.where?.userId === 'string'
          ? [args.where.userId]
          : ((args?.where?.userId?.in as string[] | undefined) ?? []);
        return wanted.flatMap((userId) => (MEMBRES[userId] ?? []).map((communityId) => ({ userId, communityId })));
      }),
    },
    message: { count: jest.fn<any>(async () => 0), groupBy: jest.fn<any>(async () => []) },
    participant: { findMany: jest.fn<any>(async () => []), count: jest.fn<any>(async () => 0) },
    post: { count: jest.fn<any>(async () => 0) },
  };
}

async function monter(viewerId: string | null, options: { decisionFails?: boolean } = {}): Promise<FastifyInstance> {
  clearPrivacyPreferencesCache();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prismaDouble(options) as never);
  (app as unknown as { redis?: unknown }).redis = undefined;
  app.addHook('onRequest', async (req: any) => {
    req.authContext = viewerId
      ? { isAuthenticated: true, type: 'user', userId: viewerId, registeredUser: { id: viewerId, role: 'USER' } }
      : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' };
  });
  await app.register(async (i) => {
    await getUserById(i);
    await getUserByUsername(i);
  }, { prefix: '/api/v1' });
  await app.register(directoryPersonRoutes, { prefix: '/api/v1/directory' });
  await app.ready();
  return app;
}

const cles = (data: Record<string, unknown>): string[] => Object.keys(data).sort();

describe('un mineur masqué et un majeur masqué sont indiscernables', () => {
  it('`/users/:id` : les deux rendent exactement la forme réduite', async () => {
    const appMineur = await monter(ETRANGER);
    const mineur = (await appMineur.inject({ method: 'GET', url: `/api/v1/users/${MINEUR}` })).json().data as Record<string, unknown>;
    await appMineur.close();

    const appMajeur = await monter(ETRANGER);
    const majeur = (await appMajeur.inject({ method: 'GET', url: `/api/v1/users/${MAJEUR_CACHE}` })).json().data as Record<string, unknown>;
    await appMajeur.close();

    expect(cles(mineur)).toEqual(REDUITE);
    expect(cles(majeur)).toEqual(REDUITE);
    expect(cles(mineur)).toEqual(cles(majeur));
    expect(mineur.id).toBe(MINEUR);
    expect(mineur.username).toBe('mineur-cache');
    expect(mineur.displayName).toBe('Mina');
  });

  it('`/u/:username` : les deux rendent les mêmes clés, sans aucun champ riche', async () => {
    const appMineur = await monter(ETRANGER);
    const mineur = (await appMineur.inject({ method: 'GET', url: '/api/v1/u/mineur-cache' })).json().data as Record<string, unknown>;
    await appMineur.close();

    const appMajeur = await monter(ETRANGER);
    const majeur = (await appMajeur.inject({ method: 'GET', url: '/api/v1/u/majeur-cache' })).json().data as Record<string, unknown>;
    await appMajeur.close();

    expect(cles(mineur)).toEqual(cles(majeur));
    for (const data of [mineur, majeur]) {
      for (const champ of ['firstName', 'lastName', 'bio', 'isOnline', 'lastActiveAt', 'city', 'languages', 'voicePublic', 'createdAt', 'role', 'openCommunities']) {
        expect(champ in data).toBe(false);
      }
      expect(data.id).toBeDefined();
      expect(data.username).toBeDefined();
      expect(data.displayName).toBeDefined();
      expect('avatar' in data).toBe(true);
    }
  });

  it('`/directory/people/:handle` : les deux rendent exactement la forme réduite', async () => {
    const appMineur = await monter(ETRANGER);
    const mineur = (await appMineur.inject({ method: 'GET', url: `/api/v1/directory/people/${MINEUR}` })).json().data as Record<string, unknown>;
    await appMineur.close();

    const appMajeur = await monter(ETRANGER);
    const majeur = (await appMajeur.inject({ method: 'GET', url: `/api/v1/directory/people/${MAJEUR_CACHE}` })).json().data as Record<string, unknown>;
    await appMajeur.close();

    expect(cles(mineur)).toEqual(REDUITE);
    expect(cles(majeur)).toEqual(REDUITE);
  });

  it('une lecture de la décision en échec masque (fail-closed)', async () => {
    const app = await monter(ETRANGER, { decisionFails: true });
    const res = await app.inject({ method: 'GET', url: `/api/v1/users/${MINEUR}` });
    expect(res.statusCode).toBe(200);
    expect(cles(res.json().data as Record<string, unknown>)).toEqual(REDUITE);
    await app.close();
  });

  it('un lecteur sans compte ne distingue pas les deux masqués', async () => {
    const app = await monter(null);
    const mineur = await app.inject({ method: 'GET', url: `/api/v1/users/${MINEUR}` });
    const majeur = await app.inject({ method: 'GET', url: `/api/v1/users/${MAJEUR_CACHE}` });
    expect(mineur.statusCode).toBe(majeur.statusCode);
    expect(mineur.json()).toEqual(majeur.json());
    await app.close();
  });
});

describe('les exceptions voient la fiche entière', () => {
  it('un majeur non masqué sert la fiche riche à un étranger', async () => {
    const app = await monter(ETRANGER);
    const data = (await app.inject({ method: 'GET', url: `/api/v1/users/${MAJEUR_VISIBLE}` })).json().data as Record<string, unknown>;
    expect(data.firstName).toBe('Visible');
    expect(data.bio).toBe('Bio de Visible');
    expect('createdAt' in data).toBe(true);
    expect('languages' in data).toBe(true);
    await app.close();
  });

  it('soi-même voit sa fiche entière, même masqué', async () => {
    const app = await monter(MINEUR);
    const data = (await app.inject({ method: 'GET', url: `/api/v1/users/${MINEUR}` })).json().data as Record<string, unknown>;
    expect(data.firstName).toBe('Mina');
    expect(data.bio).toBe('Bio de Mina');
    await app.close();
  });

  it('un ami voit la fiche entière d’un masqué', async () => {
    const app = await monter(AMI);
    const data = (await app.inject({ method: 'GET', url: `/api/v1/users/${MAJEUR_CACHE}` })).json().data as Record<string, unknown>;
    expect(data.firstName).toBe('Majeur');
    expect(data.bio).toBe('Bio de Majeur');
    await app.close();
  });

  it('un lecteur partageant une communauté voit la fiche entière d’un masqué', async () => {
    const app = await monter(COMMUNAUTE);
    const data = (await app.inject({ method: 'GET', url: `/api/v1/users/${MAJEUR_CACHE}` })).json().data as Record<string, unknown>;
    expect(data.firstName).toBe('Majeur');
    expect(data.bio).toBe('Bio de Majeur');
    await app.close();
  });
});

describe('`?fields=` et les expansions ne rouvrent rien', () => {
  it('demander des champs riches sur un masqué ne les sert pas', async () => {
    const app = await monter(ETRANGER);
    const res = await app.inject({ method: 'GET', url: `/api/v1/directory/people/${MINEUR}?fields=bio,firstName,isOnline,openCommunities` });
    expect(res.statusCode).toBe(200);
    const data = res.json().data as Record<string, unknown>;
    for (const champ of ['bio', 'firstName', 'isOnline', 'lastActiveAt', 'openCommunities']) expect(champ in data).toBe(false);
    expect(data.id).toBe(MINEUR);
    await app.close();
  });

  it('les expansions `stats`, `relation`, `circle` et `presence` sont absentes sur un masqué', async () => {
    const app = await monter(ETRANGER);
    const res = await app.inject({ method: 'GET', url: `/api/v1/directory/people/${MINEUR}?expand=stats,relation,circle,presence` });
    expect(res.statusCode).toBe(200);
    expect(cles(res.json().data as Record<string, unknown>)).toEqual(REDUITE);
    await app.close();
  });
});
