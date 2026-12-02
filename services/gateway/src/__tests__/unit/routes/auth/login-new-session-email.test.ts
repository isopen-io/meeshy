/**
 * #21220 — les portes de connexion envoient l'e-mail « Nouvelle connexion » à
 * CHAQUE session créée, appareil connu ou non. La notification in-app reste
 * réservée à l'appareil inconnu, et l'envoi ne fait jamais échouer la connexion.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));

jest.mock('../../../../utils/rate-limiter.js', () => ({
  createLoginRateLimiter: jest.fn(() => ({ middleware: jest.fn(() => async () => {}) })),
  createAuthGlobalRateLimiter: jest.fn(() => ({ middleware: jest.fn(() => async () => {}) })),
  createTwoFactorLoginRateLimiter: jest.fn(() => ({ middleware: jest.fn(() => async () => {}) })),
}));

const IPHONE_UA = 'Meeshy/1.0.9 (iPhone; iOS 26.6.2)';

jest.mock('../../../../services/GeoIPService', () => ({
  getRequestContext: jest.fn(async () => ({
    ip: '176.187.76.108',
    userAgent: 'Meeshy/1.0.9 (iPhone; iOS 26.6.2)',
    deviceInfo: { type: 'mobile', vendor: 'Apple', model: 'iPhone', os: 'iOS', browser: 'Meeshy' },
    geoData: { country: 'FR', countryName: 'France', city: 'Lyon', location: 'Lyon, France', timezone: 'Europe/Paris' },
  })),
  parseUserAgent: jest.requireActual<typeof import('../../../../services/GeoIPService')>('../../../../services/GeoIPService').parseUserAgent,
}));

jest.mock('../../../../services/SessionService', () => ({
  markSessionTrusted: jest.fn(async () => true),
  invalidateAllSessions: jest.fn(async () => undefined),
}));

const throttleKeys = new Set<string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    setnx: async (key: string) => {
      if (throttleKeys.has(key)) return false;
      throttleKeys.add(key);
      return true;
    },
    del: async (key: string) => { throttleKeys.delete(key); },
  }),
}));

jest.mock('@meeshy/shared/utils/validation', () => ({
  AuthSchemas: { login: {} },
  validateSchema: (_s: unknown, data: any) => ({
    username: data?.username,
    password: data?.password,
    rememberDevice: false,
  }),
}));

import { registerLoginRoutes } from '../../../../routes/auth/login';

const USER_ID = '507f1f77bcf86cd799439011';

const utilisateur = {
  id: USER_ID, username: 'alice', email: 'alice@test.com',
  firstName: 'Alice', lastName: 'Smith', displayName: 'Alice Smith',
  role: 'USER', isActive: true, systemLanguage: 'en',
  emailVerifiedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
};

const session = { id: 'session-neuve', deviceType: 'mobile', isMobile: true, isTrusted: false, createdAt: new Date() };

/** Une session antérieure du MÊME appareil : il est connu du compte. */
const APPAREIL_CONNU = {
  deviceType: 'mobile', deviceVendor: 'Apple', deviceModel: 'iPhone', osName: 'iOS',
  browserName: 'Meeshy', userAgent: IPHONE_UA, country: 'FR', isValid: true, invalidatedReason: null,
};

type Monde = {
  app: FastifyInstance;
  sendLoginAlertEmail: jest.Mock<(data: { to: string }) => Promise<unknown>>;
  createLoginNewDeviceNotification: jest.Mock<(p: unknown) => Promise<unknown>>;
};

async function monde(options: { anterieures?: unknown[]; envoi?: () => Promise<unknown>; twoFactor?: boolean } = {}): Promise<Monde> {
  const sendLoginAlertEmail = jest.fn(async (_data: { to: string }) => (options.envoi ? options.envoi() : { success: true }));
  const createLoginNewDeviceNotification = jest.fn(async (_p: unknown) => undefined);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: FastifyRequest) => { (req as any).user = { userId: USER_ID }; });
  app.decorate('prisma', {
    user: { findUnique: jest.fn(async () => ({ email: 'alice@test.com', username: 'alice', systemLanguage: 'en' })) },
    userSession: { findMany: jest.fn(async () => options.anterieures ?? [APPAREIL_CONNU]) },
  } as never);
  app.decorate('emailService', { sendLoginAlertEmail } as never);
  app.decorate('notificationService', { createLoginNewDeviceNotification } as never);
  registerLoginRoutes({
    fastify: app,
    authService: {
      authenticate: jest.fn(async () => (options.twoFactor
        ? { user: utilisateur, sessionToken: '', session: { ...session, id: '' }, requires2FA: true, twoFactorToken: 'tf' }
        : { user: utilisateur, sessionToken: 'st', session, requires2FA: false })),
      completeAuthWith2FA: jest.fn(async () => ({ user: utilisateur, sessionToken: 'st', session })),
      generateToken: jest.fn(() => 'jwt'),
      getUserPermissions: jest.fn(() => []),
      updateOnlineStatus: jest.fn(async () => undefined),
    },
    redis: null,
    prisma: null,
    phoneTransferService: {},
    smsService: {},
    cacheStore: {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
      del: jest.fn(async () => undefined),
    },
  } as never);
  await app.ready();
  return { app, sendLoginAlertEmail, createLoginNewDeviceNotification };
}

const connexion = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: '/login', payload: { username: 'alice', password: 'secret123' } });

const secondFacteur = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: '/login/2fa', payload: { twoFactorToken: 'tf', code: '123456' } });

const laisserPartir = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  throttleKeys.clear();
});

describe('#21220 — toute session ouverte par mot de passe prévient par e-mail', () => {
  it('appareil CONNU ⇒ e-mail envoyé, aucune notification in-app', async () => {
    const { app, sendLoginAlertEmail, createLoginNewDeviceNotification } = await monde();

    const res = await connexion(app);
    await laisserPartir();

    expect(res.statusCode).toBe(200);
    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(sendLoginAlertEmail.mock.calls[0]![0].to).toBe('alice@test.com');
    expect(createLoginNewDeviceNotification).not.toHaveBeenCalled();
    await app.close();
  });

  it('appareil INCONNU ⇒ e-mail ET notification in-app, un seul e-mail', async () => {
    const { app, sendLoginAlertEmail, createLoginNewDeviceNotification } = await monde({ anterieures: [] });

    await connexion(app);
    await laisserPartir();

    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(createLoginNewDeviceNotification).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('deux connexions en une minute ⇒ un seul e-mail', async () => {
    const { app, sendLoginAlertEmail } = await monde();

    await connexion(app);
    await connexion(app);
    await laisserPartir();

    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("un envoi qui échoue ne fait pas échouer la connexion", async () => {
    const { app, sendLoginAlertEmail } = await monde({ envoi: async () => { throw new Error('SMTP indisponible'); } });

    const res = await connexion(app);
    await laisserPartir();

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('jwt');
    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    await app.close();
  });
});

describe('#21220 — la porte du second facteur', () => {
  it("l'étape 1 n'ouvre aucune session et n'envoie rien ; l'étape 2 envoie l'e-mail", async () => {
    const { app, sendLoginAlertEmail } = await monde({ twoFactor: true });

    await connexion(app);
    await laisserPartir();
    expect(sendLoginAlertEmail).not.toHaveBeenCalled();

    const res = await secondFacteur(app);
    await laisserPartir();

    expect(res.statusCode).toBe(200);
    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
