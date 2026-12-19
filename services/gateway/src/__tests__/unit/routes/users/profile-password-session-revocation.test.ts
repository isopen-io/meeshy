/**
 * `PATCH /users/me/password` révoque toute AUTRE session (#6435) — reprendre
 * un compte (lien magique → on pose un mot de passe) doit chasser l'intrus
 * qui y était déjà connecté, pas seulement changer le mot de passe. Extrait
 * en fichier dédié (`profile.test.ts` est déjà hors budget de taille) : ce
 * harnais n'exerce que la révocation, pas la suite de la route.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn(),
  logWarn: jest.fn(),
}));

jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ del: jest.fn().mockResolvedValue(undefined) })),
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));

jest.mock('../../../../utils/password-hash', () => ({
  ...(jest.requireActual('../../../../utils/password-hash') as Record<string, unknown>),
  verifyPassword: jest.fn<any>().mockResolvedValue(true),
  hashPassword: jest.fn<any>().mockResolvedValue('hashed_new_password'),
}));

jest.mock('@meeshy/shared/utils/validation', () => ({
  updatePasswordSchema: { parse: jest.fn((b: any) => b) },
}));

const mockGetUserSessions = jest.fn<any>();
const mockInvalidateAllSessions = jest.fn<any>().mockResolvedValue(1);

jest.mock('../../../../services/SessionService', () => ({
  getUserSessions: (...args: any[]) => mockGetUserSessions(...args),
  invalidateAllSessions: (...args: any[]) => mockInvalidateAllSessions(...args),
}));

const mockDisconnectSession = jest.fn<any>().mockResolvedValue(undefined);

jest.mock('../../../../socketio/disconnectSession', () => ({
  disconnectSession: (...args: any[]) => mockDisconnectSession(...args),
}));

import { updateUserPassword } from '../../../../routes/users/profile-credentials';
import { SEASONED_SID, seasonedSessions } from './seasoned-caller-session';

const USER_ID = '507f1f77bcf86cd799439011';
const mockUser = { id: USER_ID, password: '$2b$12$hashedpassword' };
const CURRENT_TOKEN = 'current-session-token';

async function buildApp(
  compte: { id: string; password: string | null } = mockUser,
  sessionId: string | null = SEASONED_SID
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', {
    userSession: seasonedSessions(USER_ID),
    user: {
      findUnique: jest.fn<any>().mockResolvedValue(compte),
      update: jest.fn<any>().mockResolvedValue(compte),
    },
  });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      userId: USER_ID,
      registeredUser: { id: USER_ID, role: 'USER', username: 'alice' },
      ...(sessionId ? { sessionId } : {}),
    };
    (req as any).user = { userId: USER_ID };
  });
  app.decorate('notificationService', null as any);
  const getIO = jest.fn(() => 'io-instance');
  app.decorate('socketIOHandler', { getManager: jest.fn(() => ({ getIO })) });
  await updateUserPassword(app);
  await app.ready();
  return app;
}

describe('PATCH /users/me/password — session revocation (#6435)', () => {
  it('revokes every OTHER session and disconnects only their sockets, keeping the caller', async () => {
    mockGetUserSessions.mockResolvedValueOnce([
      { id: 'session-current', isCurrentSession: true },
      { id: 'session-other-a', isCurrentSession: false },
      { id: 'session-other-b', isCurrentSession: false },
    ]);

    const app = await buildApp();
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/me/password',
      headers: { 'x-session-token': CURRENT_TOKEN },
      payload: { currentPassword: 'correctpassword', newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
    });

    expect(res.statusCode).toBe(200);

    const parEnTete = { sessionId: SEASONED_SID, sessionToken: CURRENT_TOKEN };
    expect(mockGetUserSessions).toHaveBeenCalledWith(USER_ID, parEnTete);
    expect(mockInvalidateAllSessions).toHaveBeenCalledWith(USER_ID, parEnTete, 'password_changed');

    // Les deux AUTRES sessions sont coupées — jamais la courante.
    const disconnectedSessionIds = mockDisconnectSession.mock.calls.map((call: any[]) => call[0].sessionId);
    expect(disconnectedSessionIds.sort()).toEqual(['session-other-a', 'session-other-b']);
    expect(disconnectedSessionIds).not.toContain('session-current');
    expect(mockDisconnectSession).toHaveBeenCalledTimes(2);

    await app.close();
  });

  // #21181 — sans `sid`, la porte d'ancienneté refuse avant toute écriture :
  // « révoquer sans épargner personne » n'est plus atteignable par cette route.
  it('refuses, and revokes nothing, when nothing names the current session (#21181)', async () => {
    mockInvalidateAllSessions.mockClear();
    mockDisconnectSession.mockClear();

    const app = await buildApp(mockUser, null);
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/me/password',
      payload: { currentPassword: 'correctpassword', newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
    });

    expect(res.statusCode).toBe(401);
    expect(mockInvalidateAllSessions).not.toHaveBeenCalled();
    expect(mockDisconnectSession).not.toHaveBeenCalled();

    await app.close();
  });

  // #6447 — le cas même que #6435 nomme : un compte né d'une adresse seule
  // (#6424) reprend la main par lien magique et pose son PREMIER mot de passe.
  // L'intrus déjà connecté doit sortir, la session qui pose le mot de passe
  // rester. Aucun autre témoin ne porte sur un compte sans mot de passe.
  it('revokes the other sessions when the account sets its FIRST password (#6424, #6435)', async () => {
    mockInvalidateAllSessions.mockClear();
    mockDisconnectSession.mockClear();
    mockGetUserSessions.mockResolvedValueOnce([
      { id: 'session-current', isCurrentSession: true },
      { id: 'session-intruder', isCurrentSession: false },
    ]);

    const app = await buildApp({ id: USER_ID, password: null });
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/me/password',
      headers: { 'x-session-token': CURRENT_TOKEN },
      payload: { newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockInvalidateAllSessions).toHaveBeenCalledWith(
      USER_ID, { sessionId: SEASONED_SID, sessionToken: CURRENT_TOKEN }, 'password_changed'
    );
    expect(mockDisconnectSession.mock.calls.map((call: any[]) => call[0].sessionId)).toEqual(['session-intruder']);

    await app.close();
  });

  // #9606 — aucun client inscrit n'envoie `x-session-token` en REST : la
  // courante se lit sur le `sid` du JWT, posé sur le contexte par le middleware.
  it('keeps the session named by the JWT `sid` when no header is sent (#9606)', async () => {
    mockInvalidateAllSessions.mockClear();
    mockDisconnectSession.mockClear();
    mockGetUserSessions.mockResolvedValueOnce([
      { id: SEASONED_SID, isCurrentSession: true },
      { id: 'session-other', isCurrentSession: false },
    ]);

    const app = await buildApp(mockUser, SEASONED_SID);
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/me/password',
      payload: { currentPassword: 'correctpassword', newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
    });

    expect(res.statusCode).toBe(200);
    const parSid = { sessionId: SEASONED_SID, sessionToken: null };
    expect(mockGetUserSessions).toHaveBeenCalledWith(USER_ID, parSid);
    expect(mockInvalidateAllSessions).toHaveBeenCalledWith(USER_ID, parSid, 'password_changed');
    expect(mockDisconnectSession.mock.calls.map((call: any[]) => call[0].sessionId)).toEqual(['session-other']);

    await app.close();
  });
});
