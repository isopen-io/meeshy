/**
 * #25992 — `POST /auth/refresh` et `POST /auth/verify-email` rendent au
 * propriétaire sa décoration équipée. Un client tient la réponse de session pour
 * le compte courant : une clé absente y effaçait le contour déjà affiché.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

const USER_ID = '507f1f77bcf86cd799439011';

const mockVerify = jest.fn<any>(() => ({ userId: '507f1f77bcf86cd799439011', sid: 'sess-1', iat: Math.floor(Date.now() / 1000) }));
jest.mock('jsonwebtoken', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
  decode: jest.fn().mockReturnValue({ userId: '507f1f77bcf86cd799439011', sid: 'sess-1' }),
}));

jest.mock('@meeshy/shared/utils/validation', () => ({
  AuthSchemas: { refreshToken: {}, verifyEmail: {}, resendVerification: {}, sendPhoneCode: {}, verifyPhone: {} },
  SessionSchemas: { validateToken: {} },
  validateSchema: jest.fn((_schema: unknown, data: unknown) => data),
}));

jest.mock('@meeshy/shared/types', () => ({
  ...(jest.requireActual('@meeshy/shared/types/api-schemas') as object),
  refreshTokenRequestSchema: { type: 'object', properties: { token: { type: 'string' }, sessionToken: { type: 'string' } } },
  verifyEmailRequestSchema: { type: 'object', properties: { token: { type: 'string' } } },
  resendVerificationRequestSchema: { type: 'object', properties: { email: { type: 'string' } } },
  sendPhoneCodeRequestSchema: { type: 'object', properties: { phoneNumber: { type: 'string' } } },
  verifyPhoneRequestSchema: { type: 'object', properties: { phoneNumber: { type: 'string' } } },
  validateSessionRequestSchema: { type: 'object', properties: { sessionToken: { type: 'string' } } },
}));

jest.mock('../../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async () => undefined,
  findTrustedSession: jest.fn(async () => null),
}));

jest.mock('../../../../services/notifications/contact-joined', () => ({
  scheduleContactJoinedAnnouncement: jest.fn(),
}));

jest.mock('../../../../services/GeoIPService', () => ({
  ...(jest.requireActual('../../../../services/GeoIPService') as object),
  getRequestContext: jest.fn(async () => ({ ip: '203.0.113.7', userAgent: 'test', deviceInfo: null, geoData: null })),
}));
jest.mock('../../../../services/SessionService', () => ({
  ...(jest.requireActual('../../../../services/SessionService') as object),
  createSession: jest.fn(async () => ({ id: 'sess-1', isMobile: false, createdAt: new Date() })),
  generateSessionToken: jest.fn(() => 'session-token'),
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ get: async () => null, set: async () => undefined, setnx: async () => true, del: async () => undefined }),
}));

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';

const EQUIPE = { equippedAvatarRing: 'contours-essentiels/filet', equippedBanner: null, equippedBannerFrame: null };
const SERVI = {
  avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
  banner: null,
  bannerFrame: null,
};

const socketUser = () => ({
  id: USER_ID,
  username: 'alice',
  email: 'alice@example.com',
  role: 'USER',
  isActive: true,
  systemLanguage: 'fr',
  createdAt: new Date(),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});

const mount = async (decorRead: typeof EQUIPE | Error, secondFactor = 'absent', birthDate: Date | null = null) => {
  const findUnique = jest.fn<any>(async (args: { select?: Record<string, unknown> }) => {
    if (args?.select && 'equippedAvatarRing' in args.select) {
      if (decorRead instanceof Error) throw decorRead;
      return decorRead;
    }
    return { isActive: true, deletedAt: null, birthDate };
  });
  const prisma = {
    user: { findUnique, update: jest.fn<any>(async () => ({})) },
    accountDeletionRequest: { findFirst: jest.fn<any>(async () => null) },
    userSession: {
      findFirst: jest.fn<any>(async () => ({ id: 'sess-1' })),
      update: jest.fn<any>(async () => ({})),
      count: jest.fn<any>(async () => 1),
    },
  };
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async () => undefined);
  registerMagicLinkRoutes({
    fastify: app,
    authService: {
      jwtSecret: 'secret',
      getUserById: jest.fn<any>(async () => socketUser()),
      generateToken: jest.fn<any>(() => 'nouveau'),
      getUserPermissions: jest.fn<any>(() => []),
      verifyEmail: jest.fn<any>(async () => ({
        success: true, userId: USER_ID, verifiedAt: new Date(), alreadyVerified: true, passwordSet: false, secondFactor,
      })),
    },
    prisma,
    redis: null,
    phoneTransferService: {},
    smsService: {},
    cacheStore: {},
  } as never);
  await app.ready();
  return { app, findUnique };
};

const decorReads = (findUnique: jest.Mock<any>) =>
  findUnique.mock.calls.filter(([args]: any[]) => args?.select && 'equippedAvatarRing' in args.select);

const PORTES = [
  ['/refresh', { token: 'jeton' }],
  ['/verify-email', { email: 'alice@example.com', code: '123456' }],
] as const;

describe.each(PORTES)('POST /auth%s — la décoration équipée revient avec la session (#25992)', (url, payload) => {
  it('sert le contour équipé, relu pour ce compte seulement', async () => {
    const { app, findUnique } = await mount(EQUIPE);

    const res = await app.inject({ method: 'POST', url, payload });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data.user.profileDecor).toEqual(SERVI);
    expect(decorReads(findUnique)).toEqual([[{
      where: { id: USER_ID },
      select: { equippedAvatarRing: true, equippedBanner: true, equippedBannerFrame: true },
    }]]);
  });

  it('une panne de lecture n\'affirme rien et laisse passer la session', async () => {
    const { app } = await mount(new Error('mongo down'));

    const res = await app.inject({ method: 'POST', url, payload });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('nouveau');
    expect('profileDecor' in res.json().data.user).toBe(false);
  });
});

it('un second facteur indéterminé ne lit ni ne sert la décoration', async () => {
  const { app, findUnique } = await mount(EQUIPE, 'indeterminate');

  const res = await app.inject({ method: 'POST', url: '/verify-email', payload: PORTES[1][1] });
  await app.close();

  expect(res.statusCode).toBe(500);
  expect(decorReads(findUnique)).toEqual([]);
});

it('un jeton refusé ne lit aucune décoration', async () => {
  mockVerify.mockImplementationOnce(() => { throw new Error('invalid signature'); });
  const { app, findUnique } = await mount(EQUIPE);

  const res = await app.inject({ method: 'POST', url: '/refresh', payload: { token: 'jeton' } });
  await app.close();

  expect(res.statusCode).toBe(401);
  expect(decorReads(findUnique)).toEqual([]);
});

it('un second facteur requis ne lit ni ne sert la décoration', async () => {
  const { app, findUnique } = await mount(EQUIPE, 'required');

  const res = await app.inject({ method: 'POST', url: '/verify-email', payload: PORTES[1][1] });
  await app.close();

  expect(res.json().data.requires2FA).toBe(true);
  expect(res.body).not.toContain('profileDecor');
  expect(decorReads(findUnique)).toEqual([]);
});

it('un compte sous l\'âge minimum est refusé au rafraîchissement sans lecture de sa décoration', async () => {
  const { app, findUnique } = await mount(EQUIPE, 'absent', new Date(Date.now() - 10 * 365 * 24 * 60 * 60 * 1000));

  const res = await app.inject({ method: 'POST', url: '/refresh', payload: { token: 'jeton' } });
  await app.close();

  expect(res.json().code).toBe('AGE_BELOW_MINIMUM');
  expect(decorReads(findUnique)).toEqual([]);
});
