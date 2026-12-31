/**
 * #24001 — la CHAÎNE entière, sans double de `jsonwebtoken` ni de
 * `generateToken` : un vrai jeton signé par `AuthService`, rafraîchi par la
 * route, puis re-présenté au vrai `middleware/auth` et au vrai `AuthHandler`.
 * Les lectures et écritures de session passent par un monde qui ÉVALUE leur
 * `where`. Ce que ces témoins ne prouvent pas : MongoDB réel, deux instances
 * de passerelle, ni le temps qui passe (les horodatages de la ligne sont
 * reculés à la main).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import Fastify from 'fastify';
import type { Socket } from 'socket.io';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

jest.mock('@meeshy/shared/utils/validation', () => ({
  ...(jest.requireActual('@meeshy/shared/utils/validation') as object),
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

jest.mock('../../../../services/notifications/contact-joined', () => ({
  scheduleContactJoinedAnnouncement: jest.fn(),
}));

import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';
import { AuthService } from '../../../../services/AuthService';
import { createUnifiedAuthMiddleware } from '../../../../middleware/auth';
import { AuthHandler } from '../../../../socketio/handlers/AuthHandler';
import {
  SESSION_GENERATION_GRACE_MS,
  SESSION_ROTATION_UNCONFIRMED_GRACE_MS,
} from '../../../../services/auth/session-generation';

const SECRET = 'secret-de-chaine-24001-suffisamment-long';
const USER_ID = '507f1f77bcf86cd799439011';
const SID = '507f1f77bcf86cd799439012';
const DAY_MS = 24 * 60 * 60 * 1000;

type SessionRow = Record<string, unknown> & {
  isValid: boolean;
  tokenGeneration?: number | null;
  tokenGenerationConfirmedAt?: Date | null;
  tokenGenerationRotatedAt?: Date | null;
};

const userRow = () => ({
  id: USER_ID,
  username: 'alice',
  email: 'alice@example.com',
  firstName: 'Alice',
  lastName: 'Martin',
  displayName: 'Alice',
  bio: null,
  avatar: null,
  banner: null,
  phoneNumber: null,
  role: 'USER',
  isActive: true,
  deletedAt: null,
  birthDate: null,
  city: null,
  cityCircle: null,
  systemLanguage: 'fr',
  regionalLanguage: 'en',
  customDestinationLanguage: null,
  deviceLocale: null,
  isOnline: true,
  lastActiveAt: new Date(),
  emailVerifiedAt: new Date('2025-01-02T00:00:00Z'),
  createdAt: new Date('2025-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});

const mount = async () => {
  process.env.JWT_SECRET = SECRET;
  const row: SessionRow = {
    id: SID,
    userId: USER_ID,
    isValid: true,
    expiresAt: new Date(Date.now() + 29 * DAY_MS + 23 * 60 * 60 * 1000),
    adoptedExpiresAt: null,
    isTrusted: false,
    userAgent: 'Navigateur/1',
    deviceType: 'desktop',
    platform: 'web',
  };
  const matching = (where: MongoDocument | undefined) => (matchesMongoWhere(row as MongoDocument, where) ? [row] : []);
  const prisma = {
    user: { findUnique: jest.fn<any>(async () => userRow()), update: jest.fn<any>(async () => ({})) },
    accountDeletionRequest: { findFirst: jest.fn<any>(async () => null) },
    userSession: {
      findFirst: jest.fn<any>(async (args: { where: MongoDocument }) => {
        const [found] = matching(args.where);
        return found ? { ...found } : null;
      }),
      findUnique: jest.fn<any>(async () => null),
      update: jest.fn<any>(async () => ({})),
      updateMany: jest.fn<any>(async (args: { where: MongoDocument; data: Record<string, unknown> }) => {
        const touched = matching(args.where);
        touched.forEach((candidate) => Object.assign(candidate, args.data));
        return { count: touched.length };
      }),
      count: jest.fn<any>(async () => 0),
    },
    securityEvent: { create: jest.fn<any>(async () => ({})) },
    signalPreKeyBundle: { updateMany: jest.fn<any>(async () => ({ count: 0 })), findMany: jest.fn<any>(async () => []) },
    pushToken: { deleteMany: jest.fn<any>(async () => ({ count: 0 })), updateMany: jest.fn<any>(async () => ({ count: 0 })) },
    participant: { findFirst: jest.fn<any>(async () => null), findUnique: jest.fn<any>(async () => null), findMany: jest.fn<any>(async () => []) },
    callParticipant: { findMany: jest.fn<any>(async () => []) },
  };
  const authService = new AuthService(prisma as never, SECRET);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async () => undefined);
  app.decorate('emailService', { sendSecurityAlertEmail: jest.fn<any>(async () => ({ success: true })) } as never);
  registerMagicLinkRoutes({
    fastify: app, authService, prisma, redis: null, phoneTransferService: {}, smsService: {}, cacheStore: {},
  } as never);
  app.get('/moi', { preValidation: [createUnifiedAuthMiddleware(prisma as never, { requireAuth: true })] }, async () => ({ ok: true }));
  await app.ready();

  const user = { id: USER_ID, username: 'alice', role: 'USER' };
  const born = authService.generateToken(user as never, SID);
  const ordinary = (token: string) => app.inject({ method: 'GET', url: '/moi', headers: { authorization: `Bearer ${token}` } });
  const refresh = (token: string, userAgent = 'Navigateur/1') =>
    app.inject({ method: 'POST', url: '/refresh', payload: { token }, headers: { 'user-agent': userAgent } });
  const socketAdmits = async (token: string) => {
    const connectedUsers = new Map<string, unknown>();
    const handler = new AuthHandler({
      prisma: prisma as never,
      statusService: { updateLastSeen: jest.fn(), noteHeartbeat: jest.fn(), markConnected: jest.fn(), markDisconnected: jest.fn() } as never,
      maintenanceService: { updateUserOnlineStatus: jest.fn<any>(async () => undefined), updateAnonymousOnlineStatus: jest.fn<any>(async () => undefined) } as never,
      callService: { leaveCall: jest.fn<any>(async () => undefined) } as never,
      connectedUsers: connectedUsers as never,
      socketToUser: new Map(),
      userSockets: new Map(),
    });
    const socket = {
      id: `socket-${connectedUsers.size}-${token.length}`,
      connected: true,
      handshake: { auth: { token }, headers: {} },
      data: {},
      emit: jest.fn(), join: jest.fn(), leave: jest.fn(), on: jest.fn(), disconnect: jest.fn(),
    };
    await handler.handleTokenAuthentication(socket as unknown as Socket);
    return { admitted: connectedUsers.size === 1, socket };
  };
  const elapse = () => {
    row.tokenGenerationConfirmedAt = new Date(Date.now() - SESSION_GENERATION_GRACE_MS - 5000);
    row.tokenGenerationRotatedAt = new Date(Date.now() - SESSION_ROTATION_UNCONFIRMED_GRACE_MS - 10 * 60 * 1000);
  };
  return { app, row, born, ordinary, refresh, socketAdmits, elapse };
};

const generationOf = (token: string) => (jwt.decode(token) as { gen?: number }).gen;

describe('la chaîne jeton → rafraîchissement → portes (#24001)', () => {
  it('le jeton rendu par le rafraîchissement ouvre le REST et le socket, et confirme sa génération', async () => {
    const { app, row, born, ordinary, refresh, socketAdmits } = await mount();

    expect(generationOf(born)).toBe(0);
    expect((await ordinary(born)).statusCode).toBe(200);

    const refreshed = await refresh(born);
    const next = refreshed.json().data.token as string;

    expect(refreshed.statusCode).toBe(200);
    expect(generationOf(next)).toBe(1);
    expect(row.tokenGeneration).toBe(1);
    expect(row.tokenGenerationConfirmedAt ?? null).toBeNull();

    expect((await ordinary(next)).statusCode).toBe(200);
    expect(row.tokenGenerationConfirmedAt).toBeInstanceOf(Date);
    expect((await socketAdmits(next)).admitted).toBe(true);
    await app.close();
  });

  it('l’ancien jeton passe encore pendant la grâce, puis est refusé par le REST et par le socket sans fermer la session', async () => {
    const { app, row, born, ordinary, refresh, socketAdmits, elapse } = await mount();
    const next = (await refresh(born)).json().data.token as string;
    await ordinary(next);

    expect((await ordinary(born)).statusCode).toBe(200);
    expect((await socketAdmits(born)).admitted).toBe(true);

    elapse();

    expect((await ordinary(born)).statusCode).toBe(401);
    const refused = await socketAdmits(born);
    expect(refused.admitted).toBe(false);
    expect(refused.socket.disconnect).toHaveBeenCalledWith(true);
    expect(row.isValid).toBe(true);
    expect((await ordinary(next)).statusCode).toBe(200);
    await app.close();
  });

  it('l’ancien jeton rafraîchi après la fenêtre depuis une autre origine ferme la session : le jeton courant n’ouvre plus rien', async () => {
    const { app, row, born, ordinary, refresh, socketAdmits, elapse } = await mount();
    const next = (await refresh(born)).json().data.token as string;
    await ordinary(next);
    elapse();

    const replay = await refresh(born, 'Autre/9');

    expect(replay.statusCode).toBe(401);
    expect(replay.json().code).toBe('SESSION_REVOKED');
    expect(row.isValid).toBe(false);
    expect((await ordinary(next)).statusCode).toBe(401);
    expect((await socketAdmits(next)).admitted).toBe(false);
    await app.close();
  });

  it('un jeton émis sans claim par un ancien serveur, sur une session déjà tournée, est resynchronisé et non révoqué', async () => {
    const { app, row, born, ordinary, refresh, elapse } = await mount();
    await refresh(born);
    elapse();
    const fromOldServer = jwt.sign({ userId: USER_ID, username: 'alice', role: 'USER', sid: SID }, SECRET, { expiresIn: '24h' });

    expect((await ordinary(fromOldServer)).statusCode).toBe(200);
    const resynced = await refresh(fromOldServer);

    expect(resynced.statusCode).toBe(200);
    expect(generationOf(resynced.json().data.token)).toBe(1);
    expect(row.tokenGeneration).toBe(1);
    expect(row.isValid).toBe(true);
    await app.close();
  });
});
