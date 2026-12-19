/**
 * #21192 — le refus du plafond de sessions remonte jusqu'au client en 409
 * `SESSION_LIMIT_REACHED`, au format `sendError`, par la connexion au mot de
 * passe comme par le second facteur : jamais un 401 « identifiants
 * invalides », jamais un 500.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));
jest.mock('../../../../utils/rate-limiter.js', () => {
  const passe = () => ({ middleware: jest.fn(() => async () => {}) });
  return { createLoginRateLimiter: passe, createAuthGlobalRateLimiter: passe, createTwoFactorLoginRateLimiter: passe };
});
jest.mock('../../../../services/GeoIPService', () => ({
  getRequestContext: jest.fn(async () => ({ ip: '203.0.113.7', userAgent: 'test', deviceInfo: null, geoData: null })),
}));
jest.mock('../../../../services/SessionService', () => ({
  markSessionTrusted: jest.fn(),
  invalidateAllSessions: jest.fn(),
}));

import { registerLoginRoutes } from '../../../../routes/auth/login';
import { SessionLimitReachedError } from '../../../../errors/custom-errors';

const refusal = new SessionLimitReachedError(10);

const build = async () => {
  const authService = {
    authenticate: jest.fn(async () => Promise.reject(refusal)),
    completeAuthWith2FA: jest.fn(async () => Promise.reject(refusal)),
    generateToken: jest.fn(() => 'jwt'),
    getUserPermissions: jest.fn(() => []),
  };
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async () => {});
  registerLoginRoutes({
    fastify: app,
    authService,
    redis: null,
    prisma: null,
    phoneTransferService: {},
    smsService: {},
    cacheStore: {},
    afterResponse: (task: () => Promise<void>) => void task(),
  } as never);
  await app.ready();
  return app;
};

const expected = { success: false, error: refusal.message, message: refusal.message, code: 'SESSION_LIMIT_REACHED' };

describe('connexion refusée par le plafond de sessions', () => {
  it('POST /login rend 409 SESSION_LIMIT_REACHED au format sendError', async () => {
    const app = await build();
    const res = await app.inject({ method: 'POST', url: '/login', payload: { username: 'titulaire', password: 'mot-de-passe' } });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual(expected);
    await app.close();
  });

  it('POST /login/2fa rend 409 SESSION_LIMIT_REACHED au format sendError', async () => {
    const app = await build();
    const res = await app.inject({ method: 'POST', url: '/login/2fa', payload: { twoFactorToken: 'defi', code: '123456' } });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual(expected);
    await app.close();
  });
});
