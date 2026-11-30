/**
 * #21181 — un appareil dont la session a moins de 48 h ne change pas le mot de
 * passe : 403 `DEVICE_TOO_RECENT`, `action: 'change_password'`, et la date de
 * disponibilité. Poser un PREMIER mot de passe (compte né d'une adresse seule,
 * #6424) attend aussi : sinon un accès par lien magique depuis un appareil
 * neuf poserait un mot de passe et s'installerait. Entre 48 h et 72 h, le
 * changement ne ferme que les sessions ouvertes APRÈS celle qui appelle.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import { createUserSessionStore, makeSession, type StoredSession } from '../auth/user-session-store';

jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ del: jest.fn(async () => undefined) })),
}));

const mockVerifyPassword = jest.fn(async () => true);
jest.mock('../../../../utils/password-hash', () => ({
  ...(jest.requireActual('../../../../utils/password-hash') as Record<string, unknown>),
  verifyPassword: (...args: unknown[]) => mockVerifyPassword(...(args as [])),
  hashPassword: jest.fn(async () => 'hashed_new_password'),
}));

const mockInvalidateAllSessions = jest.fn(async () => 1);
const mockInvalidateSession = jest.fn(async () => true);
const mockGetUserSessions = jest.fn(async (): Promise<unknown[]> => []);
jest.mock('../../../../services/SessionService', () => ({
  getUserSessions: (...args: unknown[]) => mockGetUserSessions(...(args as [])),
  invalidateAllSessions: (...args: unknown[]) => mockInvalidateAllSessions(...(args as [])),
  invalidateSession: (...args: unknown[]) => mockInvalidateSession(...(args as [])),
}));

const mockDisconnectSession = jest.fn(async (_params: { sessionId: string }) => undefined);
jest.mock('../../../../socketio/disconnectSession', () => ({
  disconnectSession: (params: { sessionId: string }) => mockDisconnectSession(params),
}));

import { updateUserPassword } from '../../../../routes/users/profile-credentials';

const USER_ID = '507f1f77bcf86cd799439011';
const SID = '507f1f77bcf86cd799439031';
const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR);
const STRONG = 'Xk9$mQ2vLp8#nR4wZ';

function sessionAged(hours: number, extra: Partial<StoredSession> = {}): StoredSession {
  return makeSession({ id: SID, userId: USER_ID, sessionToken: 'h', createdAt: hoursAgo(hours), ...extra });
}

async function buildApp(rows: StoredSession[], options: { password?: string | null; sid?: string | null } = {}) {
  const update = jest.fn(async () => ({ id: USER_ID }));
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', {
    user: {
      findUnique: jest.fn(async () => ({ id: USER_ID, password: options.password === undefined ? '$2b$12$hash' : options.password })),
      update,
    },
    userSession: createUserSessionStore(rows),
  } as never);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    const sid = options.sid === undefined ? SID : options.sid;
    (req as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER', username: 'alice' },
      ...(sid ? { sessionId: sid } : {}),
    };
  });
  app.decorate('notificationService', null as never);
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => null }) } as never);
  await updateUserPassword(app);
  await app.ready();
  return { app, update };
}

const change = (app: FastifyInstance, payload: Record<string, string> = { currentPassword: 'old', newPassword: STRONG }) =>
  app.inject({ method: 'PATCH', url: '/users/me/password', payload });

describe('PATCH /users/me/password — 48 h d’ancienneté', () => {
  it('un appareil de 47 h est refusé, le mot de passe n’est ni vérifié ni changé', async () => {
    mockVerifyPassword.mockClear();
    const { app, update } = await buildApp([sessionAged(47)]);
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body).toMatchObject({ success: false, code: 'DEVICE_TOO_RECENT', action: 'change_password' });
    expect(new Date(body.availableAt).getTime()).toBeGreaterThan(Date.now() + 0.9 * HOUR);
    expect(new Date(body.availableAt).getTime()).toBeLessThanOrEqual(Date.now() + HOUR);
    expect(update).not.toHaveBeenCalled();
    expect(mockVerifyPassword).not.toHaveBeenCalled();
  });

  it('un appareil de 49 h change le mot de passe', async () => {
    const { app, update } = await buildApp([sessionAged(49)]);
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(update).toHaveBeenCalled();
  });

  it('une réinitialisation du mot de passe postérieure à la session remet le compteur à zéro', async () => {
    const { app, update } = await buildApp([
      sessionAged(400),
      makeSession({ id: '507f1f77bcf86cd799439032', userId: USER_ID, sessionToken: 'x', createdAt: hoursAgo(300), isValid: false, invalidatedReason: 'PASSWORD_RESET', invalidatedAt: hoursAgo(10) }),
    ]);
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it('sans `sid`, la porte refuse (fail-closed)', async () => {
    const { app, update } = await buildApp([sessionAged(400)], { sid: null });
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(update).not.toHaveBeenCalled();
  });

  it('poser un PREMIER mot de passe depuis un appareil de 10 h est refusé aussi', async () => {
    const { app, update } = await buildApp([sessionAged(10)], { password: null });
    const res = await change(app, { newPassword: STRONG });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'DEVICE_TOO_RECENT', action: 'change_password' });
    expect(update).not.toHaveBeenCalled();
  });

  it('poser un premier mot de passe depuis un appareil de 49 h passe', async () => {
    const { app, update } = await buildApp([sessionAged(49)], { password: null });
    const res = await change(app, { newPassword: STRONG });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(update).toHaveBeenCalled();
  });
});

describe('PATCH /users/me/password — entre 48 h et 72 h, la règle des 72 h tient', () => {
  const OLD = '507f1f77bcf86cd799439040';
  const NEW = '507f1f77bcf86cd799439041';
  const listed = (callerAge: number) => [
    { id: SID, createdAt: hoursAgo(callerAge), isCurrentSession: true },
    { id: OLD, createdAt: hoursAgo(400), isCurrentSession: false },
    { id: NEW, createdAt: hoursAgo(1), isCurrentSession: false },
  ];

  it('un appareil de 50 h change le mot de passe : la session plus ancienne reste, la plus récente est fermée', async () => {
    mockInvalidateAllSessions.mockClear();
    mockInvalidateSession.mockClear();
    mockDisconnectSession.mockClear();
    mockGetUserSessions.mockResolvedValueOnce(listed(50));
    const { app } = await buildApp([sessionAged(50)]);
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(mockInvalidateAllSessions).not.toHaveBeenCalled();
    expect(mockInvalidateSession.mock.calls).toEqual([[NEW, 'password_changed']]);
    expect(mockDisconnectSession.mock.calls.map(([p]) => p.sessionId)).toEqual([NEW]);
  });

  it('à 73 h, le changement ferme toutes les autres sessions, comme avant', async () => {
    mockInvalidateAllSessions.mockClear();
    mockInvalidateSession.mockClear();
    mockDisconnectSession.mockClear();
    mockGetUserSessions.mockResolvedValueOnce(listed(73));
    const { app } = await buildApp([sessionAged(73)]);
    const res = await change(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(mockInvalidateAllSessions).toHaveBeenCalledWith(USER_ID, { sessionId: SID, sessionToken: null }, 'password_changed');
    expect(mockDisconnectSession.mock.calls.map(([p]) => p.sessionId).sort()).toEqual([OLD, NEW].sort());
  });
});
