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

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439011';
const SID = '507f1f77bcf86cd799439012';
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const SESSION_SECRET = 'jeton-de-session-de-l-appareil';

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

const mockReaderKeySecret = jest.fn<any>(() => 'secret-de-test-pour-l-origine-des-rotations');
jest.mock('../../../../services/posts/readerKey', () => ({
  ...(jest.requireActual('../../../../services/posts/readerKey') as object),
  readerKeySecret: (...args: unknown[]) => mockReaderKeySecret(...args),
}));

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';
import { hashSessionToken } from '../../../../utils/session-token';
import { initSessionService } from '../../../../services/SessionService';
import { resetCacheStore } from '../../../../services/CacheStore';
import { DEFAULT_REVOCATION_MESSAGES } from '../../../../socketio/disconnectRevokedSessions';
import {
  SESSION_GENERATION_GRACE_MS,
  SESSION_ROTATION_UNCONFIRMED_GRACE_MS,
} from '../../../../services/auth/session-generation';
import { SESSION_REVOCATION_REASONS } from '../../../../routes/auth/notify-new-device';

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
  platform?: string | null;
  sessionToken?: string;
  invalidatedReason?: string;
  tokenGeneration?: number | null;
  tokenGenerationConfirmedAt?: Date | null;
  tokenGenerationRotatedAt?: Date | null;
  tokenGenerationRotatedBy?: string | null;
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
  platform: 'web',
  sessionToken: hashSessionToken(SESSION_SECRET),
  ...overrides,
});

const presenting = (generation?: number, issuedAt: Date = new Date()) =>
  mockVerify.mockReturnValueOnce({
    userId: USER_ID,
    sid: SID,
    iat: Math.floor(issuedAt.getTime() / 1000),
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
  const socket = { data: { sessionId: SID }, emit: jest.fn<any>(), disconnect: jest.fn<any>() };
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
  app.decorate('socketIOHandler', {
    getManager: () => ({ getIO: () => ({ in: () => ({ fetchSockets: async () => [socket] }) }) }),
  } as never);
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
  return { app, updateMany, findFirst, generateToken, securityEventCreate, sendSecurityAlertEmail, socket };
};

type Caller = { readonly userAgent?: string; readonly proof?: boolean };

const post = async (app: FastifyInstance, caller: Caller = {}) => {
  const res = await app.inject({
    method: 'POST',
    url: '/refresh',
    payload: { token: 'jeton', ...(caller.proof ? { sessionToken: SESSION_SECRET } : {}) },
    headers: caller.userAgent ? { 'user-agent': caller.userAgent } : {},
  });
  for (const _round of [1, 2, 3, 4, 5]) await new Promise((resolve) => setImmediate(resolve));
  return res;
};

const refresh = async (app: FastifyInstance, caller: Caller = {}) => {
  const res = await post(app, caller);
  await app.close();
  return res;
};

const rotationWrites = (updateMany: jest.Mock<any>) =>
  updateMany.mock.calls.filter(([args]) => 'tokenGeneration' in ((args as { data: Record<string, unknown> }).data ?? {}));

beforeEach(() => {
  resetCacheStore();
  mockReaderKeySecret.mockImplementation(() => 'secret-de-test-pour-l-origine-des-rotations');
});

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
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: new Date(Date.now() - 3000) });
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
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: new Date(Date.now() - SESSION_GENERATION_GRACE_MS - 5000), tokenGenerationRotatedBy: `net:${'b'.repeat(64)}` });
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

describe('POST /auth/refresh — la coupure du socket de la session rejouée (#24001)', () => {
  it('annonce une fin de session ordinaire : ni « administrateur », ni message composé sur place', async () => {
    const row = session({ tokenGeneration: 7, tokenGenerationConfirmedAt: new Date(Date.now() - SESSION_GENERATION_GRACE_MS - 5000), tokenGenerationRotatedBy: `net:${'b'.repeat(64)}` });
    const { app, socket } = await mount(row);
    presenting(6);

    await refresh(app);

    const [[event, payload]] = socket.emit.mock.calls as [[string, { reason: string; message: string; code: string }]];
    expect(event).toBe('auth:session-revoked');
    expect(payload.reason).toBe('session_expired');
    expect(payload.message).toBe(DEFAULT_REVOCATION_MESSAGES.session_expired);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('un rejeu ne fait pas redevenir « nouveau » l’appareil du titulaire', () => {
    expect(SESSION_REVOCATION_REASONS.has('token_replay')).toBe(false);
  });
});

describe('POST /auth/refresh — un jeton SANS claim de génération ne révoque jamais (#24001, retour arrière)', () => {
  it('émis après la dernière rotation (ancien serveur revenu) : réémis à la génération courante, la ligne n’avance pas', async () => {
    const rotatedAt = new Date(Date.now() - 60 * MINUTE_MS);
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: rotatedAt, tokenGenerationRotatedAt: rotatedAt });
    const { app, generateToken, updateMany, securityEventCreate, sendSecurityAlertEmail } = await mount(row);
    presenting(undefined, new Date(Date.now() - 5 * MINUTE_MS));

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 4);
    expect(rotationWrites(updateMany)).toEqual([]);
    expect(row.tokenGeneration).toBe(4);
    expect(row.isValid).toBe(true);
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_REPLAY')).toEqual([]);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
  });

  it('émis avant la dernière rotation : 401 SESSION_TOKEN_SUPERSEDED, sans révocation, sans événement de rejeu, sans e-mail', async () => {
    const rotatedAt = new Date(Date.now() - 60 * MINUTE_MS);
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: rotatedAt, tokenGenerationRotatedAt: rotatedAt });
    const { app, generateToken, securityEventCreate, sendSecurityAlertEmail, socket } = await mount(row);
    presenting(undefined, new Date(Date.now() - 3 * 60 * MINUTE_MS));

    const res = await refresh(app);

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(generateToken).not.toHaveBeenCalled();
    expect(row.isValid).toBe(true);
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_REPLAY')).toEqual([]);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
    expect(socket.disconnect).not.toHaveBeenCalled();
  });
});

describe('POST /auth/refresh — l’origine d’une rotation est une preuve d’appareil, pas une adresse (#24001)', () => {
  const STALE = 'SESSION_TOKEN_STALE_PRESENTED';
  const expire = (row: SessionRow) => {
    row.tokenGenerationConfirmedAt = new Date(Date.now() - SESSION_GENERATION_GRACE_MS - 5000);
    row.tokenGenerationRotatedAt = new Date(Date.now() - SESSION_ROTATION_UNCONFIRMED_GRACE_MS - 10 * MINUTE_MS);
  };
  const rotatedThenReplayed = async (rotation: Caller, replay: Caller, overrides: Partial<SessionRow> = {}) => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS), ...overrides });
    const mounted = await mount(row);
    presenting(6);
    await post(mounted.app, rotation);
    expire(row);
    presenting(6);
    const res = await post(mounted.app, replay);
    return { ...mounted, row, res };
  };

  it('la rotation mémorise si son auteur tenait le jeton de session, et une empreinte hachée de son réseau', async () => {
    const proven = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const first = await mount(proven);
    presenting(6);
    await refresh(first.app, { userAgent: 'Navigateur/1', proof: true });

    const unproven = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const second = await mount(unproven);
    presenting(6);
    await refresh(second.app, { userAgent: 'Navigateur/1' });

    expect(proven.tokenGenerationRotatedBy).toMatch(/^holder:[0-9a-f]{64}$/);
    expect(unproven.tokenGenerationRotatedBy).toMatch(/^net:[0-9a-f]{64}$/);
    expect(proven.tokenGenerationRotatedAt).toBeInstanceOf(Date);
  });

  it('MOBILE qui a changé de réseau : le même appareil (jeton de session présenté des deux côtés) reçoit le 401 doux, jamais la révocation', async () => {
    const { app, row, res, securityEventCreate, sendSecurityAlertEmail, socket } = await rotatedThenReplayed(
      { userAgent: 'Meeshy/2.1 iOS', proof: true },
      { userAgent: 'Meeshy/2.2 iOS', proof: true },
      { platform: 'ios' }
    );
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_REPLAY')).toEqual([]);
    expect(eventsOf(securityEventCreate, STALE)).toEqual([expect.objectContaining({ severity: 'MEDIUM', metadata: expect.objectContaining({ origin: 'same' }) })]);
  });

  it('MOBILE sans aucune preuve d’appareil, agent commun à toute une version : 401 doux et événement, jamais la révocation', async () => {
    const { app, row, res, securityEventCreate, sendSecurityAlertEmail } = await rotatedThenReplayed(
      { userAgent: 'Meeshy/2.1 Android' },
      { userAgent: 'Autre/9' },
      { platform: 'android' }
    );
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
    expect(eventsOf(securityEventCreate, STALE)).toEqual([expect.objectContaining({ severity: 'MEDIUM', metadata: expect.objectContaining({ origin: 'unknown' }) })]);
  });

  it('le voleur a tourné SANS le jeton de session, le titulaire présente l’ancien jeton AVEC : l’origine diffère, la session est fermée et le titulaire prévenu', async () => {
    const { app, row, res, sendSecurityAlertEmail } = await rotatedThenReplayed(
      { userAgent: 'Meeshy/2.1 iOS' },
      { userAgent: 'Meeshy/2.1 iOS', proof: true },
      { platform: 'ios' }
    );
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(row.isValid).toBe(false);
    expect(sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
  });

  it('le titulaire a tourné AVEC le jeton de session, un porteur sans preuve présente l’ancien : refusé sans fermer la session du titulaire', async () => {
    const { app, row, res, securityEventCreate, sendSecurityAlertEmail } = await rotatedThenReplayed(
      { userAgent: 'Navigateur/1', proof: true },
      { userAgent: 'Autre/9' }
    );
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
    expect(eventsOf(securityEventCreate, STALE)).toEqual([expect.objectContaining({ severity: 'MEDIUM' })]);
  });

  it('WEB sans jeton de session des deux côtés : le repli adresse et agent — identiques, 401 doux ; différents, révocation', async () => {
    const same = await rotatedThenReplayed({ userAgent: 'Navigateur/1' }, { userAgent: 'Navigateur/1' });
    await same.app.close();
    resetCacheStore();
    const other = await rotatedThenReplayed({ userAgent: 'Navigateur/1' }, { userAgent: 'Autre/9' });
    await other.app.close();

    expect(same.res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(same.row.isValid).toBe(true);
    expect(eventsOf(same.securityEventCreate, STALE)).toEqual([expect.objectContaining({ severity: 'LOW' })]);
    expect(other.res.json().code).toBe('SESSION_REVOKED');
    expect(other.row.isValid).toBe(false);
    expect(other.sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
  });

  it('une ligne tournée par la version précédente (empreinte nue) : un porteur qui prouve l’appareil n’est pas révoqué', async () => {
    const row = session({
      tokenGeneration: 7,
      tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS),
      tokenGenerationRotatedAt: new Date(Date.now() - DAY_MS),
      tokenGenerationRotatedBy: 'a'.repeat(64),
      platform: 'ios',
    });
    const { app } = await mount(row);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.2 iOS', proof: true });

    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
  });

  it('le rejeu doux RÉPÉTÉ sur la même session web, même réseau, sans preuve : monte d’un cran, puis se tait, sans e-mail', async () => {
    const { app, res, securityEventCreate, sendSecurityAlertEmail } = await rotatedThenReplayed({ userAgent: 'Navigateur/1' }, { userAgent: 'Navigateur/1' });
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(eventsOf(securityEventCreate, STALE).map((event) => (event as { severity?: string }).severity)).toEqual(['LOW', 'MEDIUM']);
    expect(sendSecurityAlertEmail).not.toHaveBeenCalled();
  });

  it('deux porteurs du jeton de session, hors grâce (vol complet possible) : MEDIUM, puis HIGH et le titulaire prévenu à la répétition, sans fermer la session', async () => {
    const { app, row, res, securityEventCreate, sendSecurityAlertEmail } = await rotatedThenReplayed(
      { userAgent: 'Meeshy/2.1 iOS', proof: true },
      { userAgent: 'Meeshy/2.1 iOS', proof: true },
      { platform: 'ios' }
    );
    const mailsAfterFirst = sendSecurityAlertEmail.mock.calls.length;
    presenting(6);
    await post(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });
    presenting(6);
    await post(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });
    await app.close();

    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
    expect(mailsAfterFirst).toBe(0);
    expect(eventsOf(securityEventCreate, STALE).map((event) => (event as { severity?: string }).severity)).toEqual(['MEDIUM', 'HIGH']);
    expect(sendSecurityAlertEmail).toHaveBeenCalledTimes(1);
    expect(sendSecurityAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'alice@example.com', alertType: 'session_token_reuse_suspected', language: 'de' })
    );
  });

  it('un secret d’empreinte indisponible ne fait pas tomber le rafraîchissement, et un rejeu y reste doux', async () => {
    mockReaderKeySecret.mockImplementation(() => { throw new Error('READER_KEY_HMAC_SECRET must be set'); });
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken } = await mount(row);
    presenting(6);
    const rotated = await post(app, { userAgent: 'Navigateur/1' });
    expire(row);
    presenting(6);

    const replay = await refresh(app, { userAgent: 'Autre/9' });

    expect(rotated.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
  });
});

describe('POST /auth/refresh — un jeton sans claim dépassé laisse une trace (#24001)', () => {
  it('émis avant la dernière rotation : le 401 doux écrit un événement', async () => {
    const rotatedAt = new Date(Date.now() - 60 * MINUTE_MS);
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: rotatedAt, tokenGenerationRotatedAt: rotatedAt, tokenGenerationRotatedBy: `net:${'b'.repeat(64)}` });
    const { app, securityEventCreate } = await mount(row);
    presenting(undefined, new Date(Date.now() - 3 * 60 * MINUTE_MS));

    const res = await refresh(app, { userAgent: 'Autre/9' });

    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(row.isValid).toBe(true);
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_STALE_PRESENTED')).toEqual([
      expect.objectContaining({ userId: USER_ID, metadata: expect.objectContaining({ sessionId: SID, unversioned: true }) }),
    ]);
  });

  it('émis après la dernière rotation et réémis (déploiement mixte) : la réémission écrit un événement', async () => {
    const rotatedAt = new Date(Date.now() - 60 * MINUTE_MS);
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: rotatedAt, tokenGenerationRotatedAt: rotatedAt });
    const { app, securityEventCreate } = await mount(row);
    presenting(undefined, new Date(Date.now() - 5 * MINUTE_MS));

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(eventsOf(securityEventCreate, 'SESSION_TOKEN_REISSUE_SUSPECT')).toEqual([
      expect.objectContaining({ metadata: expect.objectContaining({ sessionId: SID, generation: 4, cause: 'unversioned' }) }),
    ]);
  });
});

describe('POST /auth/refresh — une réémission hors du motif attendu se journalise (#24001)', () => {
  const SUSPECT = 'SESSION_TOKEN_REISSUE_SUSPECT';

  it('la réponse perdue rejouée aussitôt par la même origine : aucun événement', async () => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken, securityEventCreate } = await mount(row);
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    presenting(6);

    const res = await refresh(app, { userAgent: 'Navigateur/1' });

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenLastCalledWith(expect.anything(), SID, 7);
    expect(eventsOf(securityEventCreate, SUSPECT)).toEqual([]);
  });

  it('réémis à une AUTRE origine que celle de la rotation : un événement, et le rafraîchissement aboutit', async () => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, securityEventCreate } = await mount(row);
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    presenting(6);

    const res = await refresh(app, { userAgent: 'Autre/9' });

    expect(res.statusCode).toBe(200);
    const [event, ...others] = eventsOf(securityEventCreate, SUSPECT);
    expect(others).toEqual([]);
    expect(event).toMatchObject({ userId: USER_ID, severity: 'MEDIUM', metadata: { sessionId: SID, generation: 7, sameOrigin: false } });
  });

  it('réémis par la même origine mais plusieurs minutes après la rotation : un événement', async () => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, securityEventCreate } = await mount(row);
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    row.tokenGenerationRotatedAt = new Date(Date.now() - 4 * MINUTE_MS);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Navigateur/1' });

    expect(res.statusCode).toBe(200);
    expect(eventsOf(securityEventCreate, SUSPECT)).toHaveLength(1);
    expect(eventsOf(securityEventCreate, SUSPECT)[0]).toMatchObject({ metadata: { sameOrigin: true } });
  });
});

describe('POST /auth/refresh — une rotation qui échoue ne ferme rien (#24001)', () => {
  it('une écriture de génération qui lève rend un jeton de la génération RELUE, et le rafraîchissement aboutit', async () => {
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

  it('l’écriture lève alors qu’un autre rafraîchissement a déjà tourné la ligne : le jeton porte la génération relue, pas celle d’avant', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken, updateMany } = await mount(row);
    updateMany.mockImplementation(async () => {
      Object.assign(row, { tokenGeneration: 5, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: new Date() });
      throw new Error('base');
    });
    presenting(4);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 5);
  });

  it('trois écritures perdues d’affilée : le jeton porte la génération relue après la troisième, sans quatrième tentative', async () => {
    const row = session({ tokenGeneration: 1, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken, updateMany } = await mount(row);
    updateMany.mockImplementation(async (args: { data: Record<string, unknown> }) => {
      if ('tokenGeneration' in args.data) row.tokenGeneration = (row.tokenGeneration ?? 0) + 1;
      return { count: 0 };
    });
    presenting(9);

    const res = await refresh(app);

    expect(res.statusCode).toBe(200);
    expect(rotationWrites(updateMany)).toHaveLength(3);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 4);
    expect(row.isValid).toBe(true);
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

describe('POST /auth/refresh — la réémission exige la preuve que la rotation a donnée (#24001)', () => {
  const STALE = 'SESSION_TOKEN_STALE_PRESENTED';
  const rotatedByHolder = async (overrides: Partial<SessionRow> = {}) => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS), platform: 'ios', ...overrides });
    const mounted = await mount(row);
    presenting(6);
    await post(mounted.app, { userAgent: 'Meeshy/2.1 iOS', proof: true });
    mounted.generateToken.mockClear();
    return { ...mounted, row };
  };

  it('rotation holder, puis previous présenté SANS preuve dans la grâce : pas de jeton, 401 doux et événement', async () => {
    const { app, row, generateToken, securityEventCreate } = await rotatedByHolder();
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS' });

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(res.json().data).toBeUndefined();
    expect(generateToken).not.toHaveBeenCalled();
    expect(row.tokenGeneration).toBe(7);
    expect(row.isValid).toBe(true);
    expect(eventsOf(securityEventCreate, STALE)).toEqual([expect.objectContaining({ severity: 'MEDIUM', metadata: expect.objectContaining({ origin: 'unknown' }) })]);
  });

  it('rotation holder, puis previous présenté AVEC preuve dans la grâce : la génération courante est réémise', async () => {
    const { app, generateToken } = await rotatedByHolder();
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.2 iOS', proof: true });

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
  });

  it('rotation SANS preuve (web), previous présenté sans preuve dans la grâce : réémis comme avant', async () => {
    const row = session({ tokenGeneration: 6, tokenGenerationConfirmedAt: new Date(Date.now() - DAY_MS) });
    const { app, generateToken } = await mount(row);
    presenting(6);
    await post(app, { userAgent: 'Navigateur/1' });
    presenting(6);

    const res = await refresh(app, { userAgent: 'Navigateur/1' });

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenLastCalledWith(expect.anything(), SID, 7);
  });
});

describe('POST /auth/refresh — une génération jamais utilisée se réémet à son titulaire sans limite de temps (#24001)', () => {
  const longAgo = () => new Date(Date.now() - SESSION_ROTATION_UNCONFIRMED_GRACE_MS - 30 * MINUTE_MS);
  const lostResponse = (overrides: Partial<SessionRow> = {}) =>
    session({
      platform: 'ios',
      tokenGeneration: 7,
      tokenGenerationConfirmedAt: null,
      tokenGenerationRotatedAt: longAgo(),
      tokenGenerationRotatedBy: `holder:${'a'.repeat(64)}`,
      ...overrides,
    });

  it('réponse perdue, puis plus de six minutes sans réessai : le titulaire (preuve) reçoit la génération courante, la ligne n’avance pas', async () => {
    const row = lostResponse();
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });

    expect(res.statusCode).toBe(200);
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), SID, 7);
    expect(row.tokenGeneration).toBe(7);
    expect(row.isValid).toBe(true);
  });

  it('le même retard SANS preuve reste fermé par la borne de cinq minutes', async () => {
    const row = lostResponse();
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS' });

    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(generateToken).not.toHaveBeenCalled();
    expect(row.isValid).toBe(true);
  });

  it('dès que la génération a été UTILISÉE, le titulaire en retard n’est plus réémis', async () => {
    const row = lostResponse({ tokenGenerationConfirmedAt: new Date(Date.now() - 20 * MINUTE_MS) });
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });

    expect(res.json().code).toBe('SESSION_TOKEN_SUPERSEDED');
    expect(generateToken).not.toHaveBeenCalled();
  });

  it('une génération plus ancienne que la précédente n’est jamais réémise, même au titulaire', async () => {
    const row = lostResponse();
    const { app, generateToken } = await mount(row);
    presenting(5);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });

    expect(res.statusCode).toBe(401);
    expect(generateToken).not.toHaveBeenCalled();
  });

  it('rotation faite SANS preuve et jamais utilisée, titulaire en retard AVEC preuve : l’origine diffère, la session est fermée', async () => {
    const row = lostResponse({ tokenGenerationRotatedBy: `net:${'b'.repeat(64)}` });
    const { app, generateToken } = await mount(row);
    presenting(6);

    const res = await refresh(app, { userAgent: 'Meeshy/2.1 iOS', proof: true });

    expect(res.json().code).toBe('SESSION_REVOKED');
    expect(row.isValid).toBe(false);
    expect(generateToken).not.toHaveBeenCalled();
  });
});
