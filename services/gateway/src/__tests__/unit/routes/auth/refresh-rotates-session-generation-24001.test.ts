/**
 * #24001 — `POST /auth/refresh` fait tourner la génération de la session
 * nommée, la porte dans le jeton rendu, et révoque la session sur le rejeu
 * d'une génération périmée. Les lectures et écritures de session passent par
 * un monde qui ÉVALUE leur `where` (`helpers/mongo-where`). Ce que ces témoins
 * ne prouvent pas : le connecteur réel, la coupure des sockets, ni le rendu de
 * l'e-mail (son appel seul est observé).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439011';
const SID = '507f1f77bcf86cd799439012';
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const mockVerify = jest.fn<any>(() => ({ userId: USER_ID, sid: SID, iat: Math.floor(Date.now() / 1000) }));
jest.mock('jsonwebtoken', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
  decode: jest.fn().mockReturnValue({ userId: '507f1f77bcf86cd799439011', sid: '507f1f77bcf86cd799439012' }),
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

const mockFindTrustedSession = jest.fn<any>(async () => null);
jest.mock('../../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async () => undefined,
  findTrustedSession: (...args: unknown[]) => mockFindTrustedSession(...args),
}));

jest.mock('../../../../services/notifications/contact-joined', () => ({
  scheduleContactJoinedAnnouncement: jest.fn(),
}));

const mockLookupGeoIp = jest.fn<any>(async () => null);
jest.mock('../../../../services/GeoIPService', () => ({
  ...(jest.requireActual('../../../../services/GeoIPService') as object),
  lookupGeoIp: (...args: unknown[]) => mockLookupGeoIp(...args),
}));

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';
import { initSessionService } from '../../../../services/SessionService';
import { SESSION_GENERATION_GRACE_MS } from '../../../../services/auth/session-generation';

type SessionRow = {
  id: string;
  userId: string;
  isValid: boolean;
  expiresAt: Date;
  adoptedExpiresAt: Date | null;
  isTrusted: boolean;
  userAgent: string | null;
  deviceType: string | null;
  country?: string | null;
  invalidatedReason?: string;
  tokenGeneration?: number | null;
  tokenGenerationConfirmedAt?: Date | null;
};

const session = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  id: SID,
  userId: USER_ID,
  isValid: true,
  expiresAt: new Date(Date.now() + 29 * DAY_MS + 23 * 60 * MINUTE_MS),
  adoptedExpiresAt: null,
  isTrusted: false,
  userAgent: 'Mozilla/5.0 Chrome/131.0',
  deviceType: 'desktop',
  ...overrides,
});

const presenting = (generation?: number) =>
  mockVerify.mockReturnValueOnce({
    userId: USER_ID,
    sid: SID,
    iat: Math.floor(Date.now() / 1000),
    ...(generation === undefined ? {} : { gen: generation }),
  });

const mount = async (row: SessionRow, options: { readonly birthDate?: Date } = {}) => {
  const rows = [row];
  const matching = (where: MongoDocument | undefined) => rows.filter((candidate) => matchesMongoWhere(candidate as MongoDocument, where));
  const updateMany = jest.fn<any>(async (args: { where: MongoDocument; data: Partial<SessionRow> }) => {
    const touched = matching(args.where);
    touched.forEach((candidate) => Object.assign(candidate, args.data));
    return { count: touched.length };
  });
  const findFirst = jest.fn<any>(async (args: { where: MongoDocument }) => {
    const [found] = matching(args.where);
    return found ? { ...found } : null;
  });
  const securityEventCreate = jest.fn<any>(async () => ({}));
  const sendSecurityAlertEmail = jest.fn<any>(async () => ({ success: true }));
  const generateToken = jest.fn<any>(() => 'nouveau');
  const prisma = {
    user: {
      findUnique: jest.fn<any>(async () => ({
        isActive: true, deletedAt: null, birthDate: options.birthDate ?? null, city: null, cityCircle: null,
        email: 'alice@example.com', username: 'alice', firstName: 'Alice', displayName: null,
        systemLanguage: 'de', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
      })),
    },
    accountDeletionRequest: { findFirst: jest.fn<any>(async () => null) },
    userSession: { findFirst, update: jest.fn<any>(async () => ({})), updateMany, count: jest.fn<any>(async () => 0) },
    securityEvent: { create: securityEventCreate },
    signalPreKeyBundle: { updateMany: jest.fn<any>(async () => ({ count: 0 })), findMany: jest.fn<any>(async () => []) },
    pushToken: { deleteMany: jest.fn<any>(async () => ({ count: 0 })), updateMany: jest.fn<any>(async () => ({ count: 0 })) },
  };
  initSessionService(prisma as never);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async () => undefined);
  app.decorate('emailService', { sendSecurityAlertEmail } as never);
  registerMagicLinkRoutes({
    fastify: app,
    authService: {
      jwtSecret: 'secret',
      getUserById: jest.fn<any>(async () => ({
        id: USER_ID, username: 'alice', email: 'alice@example.com', role: 'USER', isActive: true,
        systemLanguage: 'fr', createdAt: new Date('2025-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
      })),
      generateToken,
      getUserPermissions: jest.fn<any>(() => []),
    },
    prisma,
    redis: null,
    phoneTransferService: {},
    smsService: {},
    cacheStore: {},
  } as never);
  await app.ready();
  return { app, updateMany, generateToken, securityEventCreate, sendSecurityAlertEmail };
};

const refresh = async (app: FastifyInstance) => {
  const res = await app.inject({ method: 'POST', url: '/refresh', payload: { token: 'jeton' } });
  for (const _round of [1, 2, 3, 4, 5]) await new Promise((resolve) => setImmediate(resolve));
  await app.close();
  return res;
};

const eventsOf = (create: jest.Mock<any>, eventType: string) =>
  create.mock.calls.map(([args]) => (args as { data: { eventType: string; metadata?: Record<string, unknown> } }).data).filter((data) => data.eventType === eventType);

describe('POST /auth/refresh — la génération du jeton tourne (#24001)', () => {
  it('un jeton SANS génération sur une session SANS champ est rafraîchi, et le jeton rendu porte la génération 1', async () => {
    const row = session();
    const { app, generateToken } = await mount(row);
    presenting();

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBe('nouveau');
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 1);
    expect(row.tokenGeneration).toBe(1);
    expect(row.isValid).toBe(true);
  });

  it('le jeton courant avance la session d’une génération', async () => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
    expect(row.tokenGeneration).toBe(7);
    expect(row.tokenGenerationConfirmedAt).toBeNull();
  });

  it('le rejeu du jeton précédent après une réponse perdue rend la génération courante, sans révoquer ni avancer', async () => {
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: null });
    const { app, generateToken, securityEventCreate } = await mount(row);
    presenting(6);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
    expect(row.tokenGeneration).toBe(7);
    expect(row.isValid).toBe(true);
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_REPLAY')).toEqual([]);
  });

  it('le jeton précédent reste rafraîchissable pendant la grâce qui suit la confirmation', async () => {
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: new Date(Date.now() - SESSION_GENERATION_GRACE_MS / 2) });
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
    expect(row.isValid).toBe(true);
  });

  it('le rejeu d’une génération périmée RÉVOQUE la session, répond 401 SESSION_REVOKED, journalise et prévient le titulaire', async () => {
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: new Date(Date.now() - SESSION_GENERATION_GRACE_MS - 5000) });
    const { app, generateToken, securityEventCreate, sendSecurityAlertEmail } = await mount(row);
    presenting(6);

    const res = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(generateToken).not.toHaveBeenCalled();
    expect(row.isValid).toBe(false);
    expect(row.invalidatedReason).toBe('token_replay');
    expect(row.tokenGeneration).toBe(7);
    const [event, ...others] = eventsOf(securityEventCreate, 'SESSION_TOKEN_REPLAY');
    expect(others).toEqual([]);
    expect(event).toMatchObject({ userId: USER_ID, severity: 'HIGH', status: 'BLOCKED', metadata: { sessionId: SID, presentedGeneration: 6, currentGeneration: 7 } });
    expect(sendSecurityAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'alice@example.com', alertType: 'session_closed_token_replay', language: 'de' })
    );
  });

  it('un jeton sans génération rejoué sur une session déjà tournée deux fois est un rejeu', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null });
    const { app } = await mount(row);
    presenting();

    const res = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(row.isValid).toBe(false);
  });

  it('un rafraîchissement refusé plus bas (âge) ne fait pas tourner la génération', async () => {
    const row = session({ tokenGeneration: 3, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken } = await mount(row, { birthDate: new Date(Date.now() - 5 * 365 * DAY_MS) });
    presenting(3);

    const res = await refresh(app);

    expect(res.statusCode).toBe(403);
    expect(generateToken).not.toHaveBeenCalled();
    expect(row.tokenGeneration).toBe(3);
  });
});

describe('POST /auth/refresh — une rotation qui échoue ne ferme rien (#24001)', () => {
  it('une écriture de génération qui lève rend un jeton de la génération lue, et le rafraîchissement aboutit', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken, updateMany } = await mount(row);
    updateMany.mockRejectedValue(new Error('base'));
    presenting(4);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 4);
    expect(row.isValid).toBe(true);
    expect(row.tokenGeneration).toBe(4);
  });
});

describe('POST /auth/refresh — un rafraîchissement venu d’un autre pays se journalise (#24001)', () => {
  it('pays différent de celui de la session : un événement, et le rafraîchissement aboutit', async () => {
    mockLookupGeoIp.mockResolvedValueOnce({ country: 'BR' });
    const row = session({ country: 'FR' });
    const { app, securityEventCreate } = await mount(row);
    presenting();

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    const [event, ...others] = eventsOf(securityEventCreate, 'SESSION_REFRESH_COUNTRY_CHANGED');
    expect(others).toEqual([]);
    expect(event).toMatchObject({ userId: USER_ID, metadata: { sessionId: SID, sessionCountry: 'FR', requestCountry: 'BR' } });
    expect(row.isValid).toBe(true);
  });

  it('même pays, ou pays inconnu d’un côté : aucun événement', async () => {
    mockLookupGeoIp.mockResolvedValueOnce({ country: 'FR' });
    const same = await mount(session({ country: 'FR' }));
    presenting();
    await refresh(same.app);

    mockLookupGeoIp.mockResolvedValueOnce({ country: null });
    const unknown = await mount(session({ country: 'FR' }));
    presenting();
    await refresh(unknown.app);

    mockLookupGeoIp.mockResolvedValueOnce({ country: 'BR' });
    const unlocated = await mount(session({ country: null }));
    presenting();
    await refresh(unlocated.app);

    expect(eventsOf(same.securityEventCreate, 'SESSION_REFRESH_COUNTRY_CHANGED')).toEqual([]);
    expect(eventsOf(unknown.securityEventCreate, 'SESSION_REFRESH_COUNTRY_CHANGED')).toEqual([]);
    expect(eventsOf(unlocated.securityEventCreate, 'SESSION_REFRESH_COUNTRY_CHANGED')).toEqual([]);
  });
});
