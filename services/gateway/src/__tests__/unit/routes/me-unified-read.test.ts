/**
 * Témoins HTTP de bout en bout — la lecture de soi est UNE route (#4178).
 *
 * Monte les DEUX adresses réelles — `GET /api/v1/me` (routes/me/index.ts) et
 * l'alias déprécié `GET /api/v1/auth/me` (routes/auth/magic-link.ts) — sous
 * leurs préfixes de PRODUCTION, avec le VRAI `createUnifiedAuthMiddleware`
 * (non mocké : c'est la garde `allowAnonymous` elle-même qu'on veut exercer,
 * cf. § « le second témoin qui compte ») et le VRAI hook `conditionalGetOnSend`
 * (`server.ts:326`).
 *
 * ─── Le second témoin qui compte (critère 6 de #4178) ─────────────────────
 *
 * Avant ce lot, `GET /auth/me` était monté avec
 * `createUnifiedAuthMiddleware(prisma, { requireAuth: true })` — SANS
 * `allowAnonymous`. Lu contre la garde de `middleware/auth.ts`
 * (`!options.allowAnonymous && authContext.isAnonymous && authContext.type
 * !== 'user'`), un porteur de `X-Session-Token` SEUL (sans JWT) y était
 * REFUSÉ EN 403 avant d'atteindre le handler — la branche anonyme du handler
 * était du code MORT. La suite historique de `auth/magic-link.ts`
 * (`__tests__/unit/routes/auth/magic-link.test.ts`) ne pouvait pas le voir :
 * elle MOCKE `createUnifiedAuthMiddleware` et injecte `authContext`
 * directement, contournant la garde qu'elle prétend exercer. C'est
 * exactement la mise en garde du critère 6 : « au rang JWT, une route
 * régressée vers "authentifié seulement" rendrait le même verdict qu'une
 * route juste » — le témoin qui compte est donc celui-ci, sur le porteur de
 * session, avec la VRAIE garde.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import jwt from 'jsonwebtoken';
import Fastify, { FastifyInstance } from 'fastify';

// ─── CacheStore — même fabrique en mémoire que middleware/auth.test.ts,
//     pour ne PAS dépendre d'un Redis réel et ne pas polluer entre tests ────

jest.mock('../../../services/CacheStore', () => {
  const store = new Map<string, { value: string; expiresAt: number }>();
  const mockStore = {
    get: jest.fn(async (key: string) => {
      const entry = store.get(key);
      if (entry && entry.expiresAt > Date.now()) return entry.value;
      return null;
    }),
    set: jest.fn(async (key: string, value: string, ttl?: number) => {
      store.set(key, { value, expiresAt: Date.now() + (ttl || 3600) * 1000 });
    }),
    del: jest.fn(async (key: string) => { store.delete(key); }),
    keys: jest.fn(async () => []),
    setnx: jest.fn(async () => true),
    expire: jest.fn(async () => true),
    publish: jest.fn(async () => 0),
    info: jest.fn(async () => ''),
    isAvailable: jest.fn(() => false),
    close: jest.fn(async () => {}),
    getNativeClient: jest.fn(() => null),
  };
  return {
    getCacheStore: jest.fn(() => mockStore),
    resetCacheStore: jest.fn(() => { store.clear(); }),
    __mockStoreMap: store,
  };
});

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../utils/socket-broadcast', () => ({ broadcastToUser: jest.fn() }));
jest.mock('../../../routes/me/delete-account', () => ({ deleteAccountRoutes: jest.fn(async () => {}) }));
jest.mock('../../../routes/me/export', () => ({ dataExportRoutes: jest.fn(async () => {}) }));
jest.mock('../../../services/ConsentValidationService', () => ({
  ConsentValidationService: jest.fn().mockImplementation(() => ({ validatePreferences: jest.fn<any>().mockResolvedValue([]) })),
}));
jest.mock('../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn<any>(({ op }: { op: () => Promise<any> }) => op()),
}));

// ─── Imports après les mocks ─────────────────────────────────────────────────

import meRoutes from '../../../routes/me/index';
import { registerMagicLinkRoutes } from '../../../routes/auth/magic-link';
import { conditionalGetOnSend } from '../../../utils/etag';
import { resetCacheStore } from '../../../services/CacheStore';

const JWT_SECRET = 'test-secret-me-unified-4178';
const USER_ID = '507f1f77bcf86cd799439011';
const PREFIXE_ME = '/api/v1/me';
const PREFIXE_AUTH = '/api/v1/auth';

function registeredUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    username: 'alice',
    email: 'alice@example.com',
    firstName: 'Alice',
    lastName: 'Wonder',
    displayName: 'Alice Wonder',
    bio: null,
    avatar: null,
    banner: null,
    phoneNumber: null,
    role: 'USER',
    isActive: true,
    systemLanguage: 'fr',
    regionalLanguage: 'en',
    customDestinationLanguage: null,
    isOnline: true,
    lastActiveAt: new Date('2026-08-01T00:00:00.000Z'),
    emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    deviceLocale: null,
    profileCompletionRate: 80,
    // #6424 — la ligne porte désormais un mot de passe NULLABLE, et
    // `loadSecuritySummary` la relit pour en dériver `hasPassword`. Le poser
    // ici plutôt que de laisser `undefined` rend le double fidèle à la
    // colonne : un `undefined` dirait « pas de mot de passe » pour un compte
    // qui en a un, et le témoin ci-dessous mesurerait le double, pas la loi.
    password: '$2b$12$hash-de-test',
    ...overrides,
  };
}

function anonymousParticipantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'participant-anon-1',
    conversationId: 'conv-1',
    type: 'anonymous',
    displayName: 'Visiteur',
    avatar: null,
    role: 'member',
    language: 'es',
    permissions: {
      canSendMessages: true, canSendFiles: false, canSendImages: false,
      canSendVideos: false, canSendAudios: false, canSendLocations: false, canSendLinks: false,
    },
    isActive: true,
    isOnline: true,
    lastActiveAt: new Date(),
    nickname: null,
    anonymousSession: { profile: { username: 'anon-user', firstName: null, lastName: null }, shareLinkId: 'link-1' },
    ...overrides,
  };
}

function buildPrisma() {
  return {
    user: { findUnique: jest.fn<any>().mockResolvedValue(registeredUserRow()) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue(anonymousParticipantRow()) },
    // #10437 — la résolution d'un invité relit son lien (échéance) : un lien vivant, sans échéance.
    conversationShareLink: { findUnique: jest.fn<any>().mockResolvedValue({ expiresAt: null }) },
    userSession: {
      findFirst: jest.fn<any>().mockResolvedValue({ isValid: true, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }),
      update: jest.fn<any>().mockResolvedValue({}),
    },
    signalPreKeyBundle: {
      findUnique: jest.fn<any>().mockResolvedValue({ registrationId: 4242, isActive: true, lastRotatedAt: new Date('2026-03-04T05:06:07.000Z') }),
    },
    // Mounted (but unused by the tests below) so that `meRoutes`'s sibling
    // sub-plugins (preferences/export/delete-account) can register without
    // throwing on a missing model — same shape proven by
    // `identity-twins-retired.test.ts`.
    userPreferences: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    // #19374 — « Ma voix » : l'échantillon du titulaire, public OU privé.
    userVoiceModel: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userConversationCategory: { findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0) },
    $transaction: jest.fn<any>().mockResolvedValue([]),
  } as any;
}

function signJwt(userId: string = USER_ID): string {
  return jwt.sign({ userId, sid: '507f1f77bcf86cd799439031' }, JWT_SECRET, { expiresIn: '1h' });
}

let app: FastifyInstance;
let prisma: ReturnType<typeof buildPrisma>;

async function buildApp(): Promise<{ app: FastifyInstance; prisma: ReturnType<typeof buildPrisma> }> {
  process.env.JWT_SECRET = JWT_SECRET;
  const fastify = Fastify({ logger: false, ajv: { customOptions: { strict: false, keywords: ['example'] } } });
  const p = buildPrisma();
  fastify.decorate('prisma', p);
  // Décorateur JWT-seul historique — requis par les AUTRES routes de
  // `auth/magic-link.ts` (GET/DELETE /sessions) pour s'ENREGISTRER ; aucun
  // test ci-dessous ne l'exerce (GET /me n'en dépend plus, précisément parce
  // qu'il accepte aussi une session anonyme, cf. § « le second témoin »).
  fastify.decorate('authenticate', async () => {});

  // Le hook GLOBAL réel (server.ts:326) — sans lui, aucun test de 304 ne
  // mesurerait quoi que ce soit de réel.
  fastify.addHook('onSend', conditionalGetOnSend);

  await fastify.register(meRoutes, { prefix: PREFIXE_ME });

  await fastify.register(async (instance) => {
    registerMagicLinkRoutes({
      fastify: instance,
      authService: {} as any,
      phoneTransferService: {} as any,
      smsService: {} as any,
      cacheStore: {} as any,
      redis: null,
      prisma: p,
    });
  }, { prefix: PREFIXE_AUTH });

  await fastify.ready();
  return { app: fastify, prisma: p };
}

beforeEach(async () => {
  resetCacheStore();
  ({ app, prisma } = await buildApp());
});

afterAll(async () => {
  if (app) await app.close();
});

// ═════════════════════════════════════════════════════════════════════════
// Critère 1 — S2 : JWT OU session anonyme, LA MÊME route
// ═════════════════════════════════════════════════════════════════════════

describe('GET /api/v1/me — JWT (utilisateur enregistré)', () => {
  it('rend 200 et le profil complet, sans second findUnique (authContext.registeredUser suffit)', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.user).toMatchObject({
      id: USER_ID,
      username: 'alice',
      email: 'alice@example.com',
      role: 'USER',
      displayName: 'Alice Wonder',
    });
    // Le gain visé par #4178 : la lecture de soi ne relit pas `User` une
    // deuxième fois — `authContext.registeredUser` (posé par le middleware)
    // suffit. `findUnique` n'est appelé que par le middleware lui-même, et par
    // la relecture du DÉCOR de profil (#10632) — deux colonnes que le cache d'auth
    // ne porte pas (un contour équipé à l'instant doit se lire à l'instant), et
    // qui ne s'ouvre que lorsque `profileDecor` est servi — et la ville déclarée (#19389) dans la même lecture.
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.user.findUnique.mock.calls[1][0].select).toEqual({
      equippedAvatarRing: true, equippedBanner: true, equippedBannerFrame: true, city: true, cityCircle: true,
    });
  });

  it('sert des permissions ADMIN pour un rôle ADMIN — via servedUserPermissions, la loi centrale', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(registeredUserRow({ role: 'ADMIN' }));
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.json().data.user.permissions.canAccessAdmin).toBe(true);
  });

  it('ne transporte pas passwordHash même quand la ligne User en base en porte un — défense en profondeur, formatUserResponse ET le schéma (témoin du schéma seul plus bas, get-me.test.ts)', async () => {
    // `passwordHash` : le genre de colonne qu'une ligne `User` réelle porte
    // et qu'un schéma de réponse ne déclare jamais. Ici il arrive par
    // `authContext.registeredUser` lui-même (le middleware pourrait un jour
    // élargir son `select`) — ce témoin HTTP prouve l'observable de bout en
    // bout ; il ne distingue pas laquelle des DEUX gardes agit
    // (`formatUserResponse` ne recopie pas ce champ, PUIS `meUserSchema`
    // (fast-json-stringify) le retirerait de toute façon s'il survivait) —
    // c'est `get-me.test.ts` § « meUserSchema » qui isole la seconde garde
    // SEULE, en contournant `formatUserResponse`.
    prisma.user.findUnique.mockResolvedValueOnce(
      registeredUserRow({ passwordHash: '$2b$10$secretbcrypthash' })
    );
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    const user = res.json().data.user;
    expect(user.passwordHash).toBeUndefined();
    expect('passwordHash' in user).toBe(false);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// #19374 — « Ma voix » : l'échantillon se sert à son titulaire, public OU privé
// ═════════════════════════════════════════════════════════════════════════

function voiceModelRow(overrides: Record<string, unknown> = {}) {
  return {
    voicePublicAt: null,
    referenceAudioUrl: '/api/v1/attachments/file/voice%2Falice.wav',
    totalDurationMs: 12000,
    qualityScore: 0.93,
    referenceAudioId: 'ref-audio-1',
    embeddingPath: '/models/alice.npy',
    ...overrides,
  };
}

describe('GET /api/v1/me — « Ma voix » (#19374)', () => {
  const baseAvant = process.env.API_PUBLIC_URL;
  beforeEach(() => { process.env.API_PUBLIC_URL = 'https://gate.test'; });
  afterEach(() => {
    if (baseAvant === undefined) delete process.env.API_PUBLIC_URL;
    else process.env.API_PUBLIC_URL = baseAvant;
  });

  it('sert au titulaire son échantillon PRIVÉ — voicePublic false, URL et durée présentes', async () => {
    prisma.userVoiceModel.findUnique.mockResolvedValue(voiceModelRow());
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    const user = res.json().data.user;
    expect(user.voicePublic).toBe(false);
    expect(user.voiceSampleUrl).toBe('https://gate.test/api/v1/attachments/file/voice%2Falice.wav');
    expect(user.voiceSampleDurationMs).toBe(12000);
    expect(prisma.userVoiceModel.findUnique.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID },
      select: { voicePublicAt: true, referenceAudioUrl: true, totalDurationMs: true },
    });
  });

  it('sert au titulaire son échantillon PUBLIC, et rien de ce qui voisine dans le modèle vocal', async () => {
    prisma.userVoiceModel.findUnique.mockResolvedValue(voiceModelRow({ voicePublicAt: new Date('2026-10-01T00:00:00.000Z') }));
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${signJwt()}` } });
    const user = res.json().data.user;
    expect(user.voicePublic).toBe(true);
    expect(user.voiceSampleUrl).toBe('https://gate.test/api/v1/attachments/file/voice%2Falice.wav');
    for (const voisin of ['voicePublicAt', 'qualityScore', 'voiceQuality', 'referenceAudioUrl', 'referenceAudioId', 'embeddingPath', 'voiceModel']) {
      expect(voisin in user).toBe(false);
    }
  });

  it('sans modèle vocal : voicePublic false, ni URL ni durée', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    const user = res.json().data.user;
    expect(user.voicePublic).toBe(false);
    expect('voiceSampleUrl' in user).toBe(false);
    expect('voiceSampleDurationMs' in user).toBe(false);
  });

  it('une panne de lecture ne casse pas « qui suis-je » et n\'affirme rien sur la voix', async () => {
    prisma.userVoiceModel.findUnique.mockRejectedValue(new Error('mongo down'));
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    expect('voicePublic' in res.json().data.user).toBe(false);
  });

  it('?fields= qui ne nomme aucun champ de voix n\'ouvre aucune lecture ; qui en nomme un ne sert que lui', async () => {
    prisma.userVoiceModel.findUnique.mockResolvedValue(voiceModelRow());
    await app.inject({ method: 'GET', url: `${PREFIXE_ME}?fields=id,username`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(prisma.userVoiceModel.findUnique).not.toHaveBeenCalled();

    const res = await app.inject({ method: 'GET', url: `${PREFIXE_ME}?fields=id,voicePublic`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(Object.keys(res.json().data.user).sort()).toEqual(['id', 'voicePublic']);
  });

  it('un participant anonyme n\'a pas de voix : aucune lecture, aucun champ', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { 'x-session-token': 'session-anonyme-1' } });
    expect(prisma.userVoiceModel.findUnique).not.toHaveBeenCalled();
    expect('voicePublic' in res.json().data.user).toBe(false);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// #19389 — la lecture de soi rend à son propriétaire SA ville et SON cercle
// ═════════════════════════════════════════════════════════════════════════

function rowWithCity(city: string | null, cityCircle: string | null) {
  return async (args: { select?: Record<string, unknown> }) =>
    args?.select && 'city' in args.select
      ? { equippedAvatarRing: null, equippedBanner: null, equippedBannerFrame: null, city, cityCircle }
      : registeredUserRow();
}

describe('GET /api/v1/me — la ville déclarée (#19389)', () => {
  it('sert au propriétaire sa ville rognée et son cercle, sur les DEUX adresses, en une seule relecture', async () => {
    prisma.user.findUnique.mockImplementation(rowWithCity('  Douala ', 'FRIEND'));
    for (const url of [PREFIXE_ME, '/api/v1/auth/me']) {
      prisma.user.findUnique.mockClear();
      const res = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${signJwt()}` } });
      expect(res.json().data.user).toMatchObject({ city: 'Douala', cityCircle: 'FRIEND' });
      const reads = prisma.user.findUnique.mock.calls.filter(([args]: any[]) => args?.select && 'city' in args.select);
      expect(reads).toHaveLength(1);
      expect(reads[0][0].select).toMatchObject({ equippedAvatarRing: true, city: true, cityCircle: true });
    }
  });

  it('une ville effacée se sert `null`, pour qu\'un client voie l\'effacement fait ailleurs', async () => {
    prisma.user.findUnique.mockImplementation(rowWithCity(null, null));
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    const user = res.json().data.user;
    expect(user.city).toBeNull();
    expect(user.cityCircle).toBeNull();
  });

  it('un cercle inconnu en base ne part pas tel quel : il se sert `null`', async () => {
    prisma.user.findUnique.mockImplementation(rowWithCity('Douala', 'EVERYONE'));
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.json().data.user.cityCircle).toBeNull();
  });

  it('une panne de lecture n\'affirme rien : ni `city` ni `cityCircle`, et « qui suis-je » reste servi', async () => {
    prisma.user.findUnique.mockImplementation(async (args: { select?: Record<string, unknown> }) => {
      if (args?.select && 'city' in args.select) throw new Error('mongo down');
      return registeredUserRow();
    });
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    expect('city' in res.json().data.user).toBe(false);
    expect('cityCircle' in res.json().data.user).toBe(false);
  });

  it('?fields= qui ne nomme pas la ville ne la lit pas ; qui la nomme ne sert qu\'elle', async () => {
    prisma.user.findUnique.mockImplementation(rowWithCity('Douala', 'CLOSE'));
    await app.inject({ method: 'GET', url: `${PREFIXE_ME}?fields=id,username`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(prisma.user.findUnique.mock.calls.some(([args]: any[]) => args?.select && 'city' in args.select)).toBe(false);

    const res = await app.inject({ method: 'GET', url: `${PREFIXE_ME}?fields=id,city`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.json().data.user).toEqual({ id: USER_ID, city: 'Douala' });
  });

  it('un participant anonyme n\'a pas de ville : aucun champ', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { 'x-session-token': 'session-anonyme-1' } });
    expect('city' in res.json().data.user).toBe(false);
    expect('cityCircle' in res.json().data.user).toBe(false);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// #26009 — une panne de lecture du décor n'efface pas le contour affiché :
// la clé s'omet, jamais un décor vide servi comme « aucun »
// ═════════════════════════════════════════════════════════════════════════

describe('GET /api/v1/me — le décor de profil (#26009)', () => {
  const decorReadFails = async (args: { select?: Record<string, unknown> }) => {
    if (args?.select && 'equippedAvatarRing' in args.select) throw new Error('mongo down');
    return registeredUserRow();
  };

  it('une panne de lecture omet `profileDecor` (et la ville, lue dans la même lecture) et sert « qui suis-je »', async () => {
    prisma.user.findUnique.mockImplementation(decorReadFails);
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    const user = res.json().data.user;
    expect('profileDecor' in user).toBe(false);
    expect('city' in user).toBe(false);
    expect('cityCircle' in user).toBe(false);
    expect(user).toMatchObject({ id: USER_ID, username: 'alice', displayName: 'Alice Wonder' });
  });

  it('une panne de lecture omet aussi `profileDecor` quand ?fields= le nomme', async () => {
    prisma.user.findUnique.mockImplementation(decorReadFails);
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?fields=id,username,profileDecor`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().data.user).sort()).toEqual(['id', 'username']);
    expect(prisma.user.findUnique.mock.calls.some(([args]: any[]) => args?.select && 'equippedAvatarRing' in args.select)).toBe(true);
  });

  it('?fields= qui ne nomme pas le décor ne le lit pas et ne le sert pas', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?fields=id,username`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().data.user).sort()).toEqual(['id', 'username']);
    expect(prisma.user.findUnique.mock.calls.some(([args]: any[]) => args?.select && 'equippedAvatarRing' in args.select)).toBe(false);
  });

  it('une lecture réussie sans ligne sert un décor vide : l’assertion « aucun » est légitime', async () => {
    prisma.user.findUnique.mockImplementation(async (args: { select?: Record<string, unknown> }) =>
      args?.select && 'equippedAvatarRing' in args.select ? null : registeredUserRow()
    );
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.profileDecor).toEqual({ avatarRing: null, banner: null, bannerFrame: null });
  });

  it('une lecture réussie sert le contour équipé', async () => {
    prisma.user.findUnique.mockImplementation(async (args: { select?: Record<string, unknown> }) =>
      args?.select && 'equippedAvatarRing' in args.select
        ? { equippedAvatarRing: 'contours-essentiels/filet', equippedBanner: null, equippedBannerFrame: null, city: null, cityCircle: null }
        : registeredUserRow()
    );
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
      banner: null,
      bannerFrame: null,
    });
  });
});

describe('GET /api/v1/me — X-Session-Token (participant anonyme) — LE TÉMOIN QUI COMPTE', () => {
  it('rend 200 avec role: "ANONYMOUS" — la VRAIE garde createUnifiedAuthMiddleware(…, {allowAnonymous:true}) laisse passer', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { 'x-session-token': 'session-anonyme-1' } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.user.role).toBe('ANONYMOUS');
    expect(body.data.user.id).toBe('participant-anon-1');
  });
});

describe('GET /api/v1/me — sans porteur', () => {
  it('rend 401', async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME });
    expect(res.statusCode).toBe(401);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Critère 2 — ?fields= et ?expand=security
// ═════════════════════════════════════════════════════════════════════════

describe('GET /api/v1/me?fields=', () => {
  it('ne rend que les champs demandés', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?fields=id,username,role`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().data.user).sort()).toEqual(['id', 'role', 'username']);
  });
});

describe('GET /api/v1/me?expand=security', () => {
  it('ajoute { hasSignalKeys, signalRegistrationId, lastKeyRotation, hasPassword } — la forme de GET /me/preferences/encryption, plus le mot de passe (#6424)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?expand=security`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.security).toEqual({
      hasSignalKeys: true,
      signalRegistrationId: 4242,
      lastKeyRotation: '2026-03-04T05:06:07.000Z',
      hasPassword: true,
    });
  });

  /**
   * `hasPassword` (#6424) — la seule façon pour un client de savoir s'il doit
   * proposer « définir un mot de passe » ou « changer le mot de passe ».
   *
   * Le second témoin est le plus important : le HASH ne doit jamais franchir
   * la sérialisation. `fast-json-stringify` le retirerait faute d'être
   * déclaré au schéma — mais compter sur une omission de schéma pour retenir
   * un secret est le piège que le dépôt a déjà payé (cycle 84).
   */
  it('dit hasPassword=false pour un compte né d’une inscription par e-mail seul', async () => {
    prisma.user.findUnique.mockResolvedValue(registeredUserRow({ password: null }));

    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?expand=security`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });

    expect(res.json().data.user.security.hasPassword).toBe(false);
  });

  it('ne sert JAMAIS le hash — ni dans security, ni ailleurs dans la charge', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?expand=security`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });

    expect(res.body).not.toContain('$2b$12$hash-de-test');
    expect(res.json().data.user).not.toHaveProperty('password');
  });

  it("expand=security s'ajoute MÊME quand ?fields= ne le nomme pas — la source combine les deux (fields=id,username,displayName,avatar,role&expand=security)", async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?fields=id,username,displayName,avatar,role&expand=security`,
      headers: { authorization: `Bearer ${signJwt()}` },
    });
    const user = res.json().data.user;
    expect(Object.keys(user).sort()).toEqual(['avatar', 'displayName', 'id', 'role', 'security', 'username']);
    expect(user.security.hasSignalKeys).toBe(true);
  });

  it('un participant anonyme sert security sans DB — jamais de clés Signal (CLAUDE.md « Anonymous users have NO encryption »)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PREFIXE_ME}?expand=security`,
      headers: { 'x-session-token': 'session-anonyme-1' },
    });
    expect(res.json().data.user.security).toEqual({ hasSignalKeys: false, signalRegistrationId: null, lastKeyRotation: null, hasPassword: false });
    expect(prisma.signalPreKeyBundle.findUnique).not.toHaveBeenCalled();
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Critère 6 — le 304 se prouve sur l'ETag RÉELLEMENT rendu par la 1re requête
// ═════════════════════════════════════════════════════════════════════════

describe('GET /api/v1/me — conditionalGetOnSend (ETag/304 réels)', () => {
  it('pose un ETag sur la 1re réponse, et rend 304 sur la 2e avec ce MÊME If-None-Match', async () => {
    const headers = { authorization: `Bearer ${signJwt()}` };
    const first = await app.inject({ method: 'GET', url: PREFIXE_ME, headers });
    expect(first.statusCode).toBe(200);
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();

    const second = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { ...headers, 'if-none-match': etag } });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
  });

  it("un ETag FABRIQUÉ (pas celui rendu par le serveur) ne déclenche PAS de 304 — le témoin n'est pas toujours vert", async () => {
    const headers = { authorization: `Bearer ${signJwt()}` };
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { ...headers, 'if-none-match': '"etag-invente-a-la-main"' } });
    expect(res.statusCode).toBe(200);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Critère 3 — GET /api/v1/auth/me est un ALIAS : même calcul, en-têtes en plus
// ═════════════════════════════════════════════════════════════════════════

describe('GET /api/v1/auth/me — alias déprécié', () => {
  it('rend le MÊME data.user que GET /api/v1/me pour le même appelant — un seul calcul, deux adresses', async () => {
    const headers = { authorization: `Bearer ${signJwt()}` };
    const target = await app.inject({ method: 'GET', url: PREFIXE_ME, headers });
    const alias = await app.inject({ method: 'GET', url: `${PREFIXE_AUTH}/me`, headers });
    expect(alias.statusCode).toBe(200);
    expect(alias.json().data.user).toEqual(target.json().data.user);
  });

  it('porte Deprecation + Sunset + Link (successor-version → /api/v1/me) — RFC 9745, pas le booléen du brouillon 2019', async () => {
    const res = await app.inject({ method: 'GET', url: `${PREFIXE_AUTH}/me`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.headers.deprecation).toMatch(/^@\d+$/);
    expect(res.headers.sunset).toBeTruthy();
    expect(res.headers.link).toContain('</api/v1/me>; rel="successor-version"');
  });

  it("annonce la dépréciation MÊME sur la branche 401 — l'appelant qui a le plus besoin de migrer ne doit pas être privé de l'info", async () => {
    const res = await app.inject({ method: 'GET', url: `${PREFIXE_AUTH}/me` });
    expect(res.statusCode).toBe(401);
    expect(res.headers.deprecation).toMatch(/^@\d+$/);
  });

  it('sert aussi le porteur de session anonyme — le défaut préexistant (403 avant handler) est corrigé sur les DEUX adresses', async () => {
    const res = await app.inject({ method: 'GET', url: `${PREFIXE_AUTH}/me`, headers: { 'x-session-token': 'session-anonyme-1' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.role).toBe('ANONYMOUS');
  });

  it("GET /api/v1/me (la cible) NE porte PAS l'en-tête Deprecation — seul l'alias est en sursis", async () => {
    const res = await app.inject({ method: 'GET', url: PREFIXE_ME, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.headers.deprecation).toBeUndefined();
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Critère 4 — les deux jumelles retirées restent 404 sous ce montage aussi
// (couverture complémentaire à route-auth-coverage.test.ts, qui lit le
// serveur ASSEMBLÉ ; ici, le montage direct du plugin)
// ═════════════════════════════════════════════════════════════════════════

describe('Adresses retirées — pas de résurrection sous ce montage', () => {
  it('GET /api/v1/me/me (segment doublé, #4141) rend 404', async () => {
    const res = await app.inject({ method: 'GET', url: `${PREFIXE_ME}/me`, headers: { authorization: `Bearer ${signJwt()}` } });
    expect(res.statusCode).toBe(404);
  });
});
