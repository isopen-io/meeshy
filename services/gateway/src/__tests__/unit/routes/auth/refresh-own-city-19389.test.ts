/**
 * #19389 — `POST /auth/refresh` rend à son propriétaire sa ville et son
 * cercle. La réponse de rafraîchissement est l'une des deux charges qui
 * revalident le compte connecté : sans ces deux clés, un client garde la ville
 * tenue localement et ne voit jamais un effacement fait depuis un autre appareil.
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

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';

type CityRead = { city: string | null; cityCircle: string | null } | Error;

const socketUser = () => ({
  id: USER_ID,
  username: 'alice',
  email: 'alice@example.com',
  role: 'USER',
  isActive: true,
  systemLanguage: 'fr',
  createdAt: new Date('2025-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  city: 'Ville du cache',
  cityCircle: 'PUBLIC',
});

const mount = async (cityRead: CityRead): Promise<{ app: FastifyInstance; findUnique: jest.Mock<any> }> => {
  const findUnique = jest.fn<any>(async (args: { select?: Record<string, unknown> }) => {
    if (args?.select && 'city' in args.select) {
      if (cityRead instanceof Error) throw cityRead;
      return cityRead;
    }
    return { isActive: true, deletedAt: null, birthDate: null };
  });
  const prisma = {
    user: { findUnique },
    accountDeletionRequest: { findFirst: jest.fn<any>(async () => null) },
    userSession: {
      findFirst: jest.fn<any>(async () => ({ id: 'sess-1' })),
      update: jest.fn<any>(async () => ({})),
      count: jest.fn<any>(async () => 1),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async () => undefined);
  registerMagicLinkRoutes({
    fastify: app,
    authService: {
      jwtSecret: 'secret',
      getUserById: jest.fn<any>(async () => socketUser()),
      generateToken: jest.fn<any>(() => 'nouveau'),
      getUserPermissions: jest.fn<any>(() => []),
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

const refresh = async (app: FastifyInstance) => {
  const res = await app.inject({ method: 'POST', url: '/refresh', payload: { token: 'jeton' } });
  await app.close();
  return res;
};

describe('POST /auth/refresh — la ville déclarée revient à son propriétaire (#19389)', () => {
  it('sert la ville rognée et le cercle relus en base, jamais ceux d\'une ligne de cache', async () => {
    const { app, findUnique } = await mount({ city: ' Douala  ', cityCircle: 'CLOSE' });

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.user).toMatchObject({ id: USER_ID, city: 'Douala', cityCircle: 'CLOSE' });
    expect(findUnique.mock.calls.find(([args]: any[]) => args?.select && 'city' in args.select)?.[0]).toEqual({
      where: { id: USER_ID },
      select: { city: true, cityCircle: true },
    });
  });

  it('une ville effacée se sert `null` : l\'appareil voit l\'effacement fait ailleurs', async () => {
    const { app } = await mount({ city: null, cityCircle: null });

    const user = (await refresh(app)).json().data.user;

    expect(user.city).toBeNull();
    expect(user.cityCircle).toBeNull();
  });

  it('une panne de lecture n\'affirme rien et ne fait pas tomber le rafraîchissement', async () => {
    const { app } = await mount(new Error('mongo down'));

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('nouveau');
    expect('city' in res.json().data.user).toBe(false);
    expect('cityCircle' in res.json().data.user).toBe(false);
  });

  it('un jeton à la signature invalide est refusé sans qu\'aucune ville ne soit lue', async () => {
    mockVerify.mockImplementationOnce(() => { throw new Error('invalid signature'); });
    const { app, findUnique } = await mount({ city: 'Douala', cityCircle: 'CLOSE' });

    const res = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(JSON.stringify(res.json())).not.toContain('Douala');
    expect(findUnique.mock.calls.some(([args]: any[]) => args?.select && 'city' in args.select)).toBe(false);
  });
});
