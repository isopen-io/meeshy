/**
 * #21181 — un appareil neuf attend 72 h pour fermer toutes les autres
 * sessions, ou une session plus ancienne que lui. Un appareil ancien ferme
 * toujours un appareil récent. Le serveur fait foi : la mesure est relue sur
 * la session nommée par le `sid` du JWT.
 *
 * Chaîne RÉELLE (middleware unifié, AuthService, SessionService) contre un
 * double de `userSession` qui APPLIQUE les `where` (`user-session-store.ts`).
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import Fastify, { type FastifyInstance } from 'fastify';
import { createUnifiedAuthMiddleware } from '../../../../middleware/auth';
import { AuthService } from '../../../../services/AuthService';
import { registerMagicLinkRoutes } from '../../../../routes/auth/magic-link';
import { registerSessionSelectionRoutes } from '../../../../routes/auth/session-selection';
import { updateUserPassword } from '../../../../routes/users/profile-credentials';
import { SessionActivitySampler } from '../../../../services/auth/session-activity';
import { hashSessionToken } from '../../../../utils/session-token';
import { createUserSessionStore, makeSession, type StoredSession, type UserSessionStore } from './user-session-store';

jest.mock('../../../../services/CacheStore', () => {
  const store = new Map<string, string>();
  const mockStore = {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => { store.set(key, value); }),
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
  return { getCacheStore: jest.fn(() => mockStore), __mockStoreMap: store };
});

const JWT_SECRET = 'test-secret-device-seniority-21181';
const USER_ID = '507f1f77bcf86cd799439011';
const OTHER_USER = '507f1f77bcf86cd7994390ff';
const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR);

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const PIXEL_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

const SID_NEUF = '507f1f77bcf86cd799439031';
const SID_ANCIEN = '507f1f77bcf86cd799439032';
const SID_RECENT = '507f1f77bcf86cd799439033';
const SID_AUTRUI = '507f1f77bcf86cd799439034';

const user = {
  id: USER_ID, username: 'alice', email: 'alice@example.com', firstName: 'Alice', lastName: 'Martin',
  displayName: 'Alice', bio: null, avatar: null, banner: null, phoneNumber: null, role: 'USER',
  systemLanguage: 'fr', regionalLanguage: 'fr', customDestinationLanguage: null, isOnline: true,
  lastActiveAt: new Date(), isActive: true, emailVerifiedAt: new Date(), emailReleasedAt: null,
  createdAt: new Date(), updatedAt: new Date(), deviceLocale: null, profileCompletionRate: null,
};

function session(id: string, ageHours: number, extra: Partial<StoredSession> = {}): StoredSession {
  return makeSession({
    id, userId: USER_ID, sessionToken: hashSessionToken(`raw-${id}`),
    createdAt: hoursAgo(ageHours), userAgent: IPHONE_UA, country: 'FR', ...extra,
  });
}

/** L'appareil qui appelle (iPhone) a `callerAge` heures ; un Mac ancien et un Pixel récent sont aussi connectés. */
function parc(callerAge: number): UserSessionStore {
  return createUserSessionStore([
    session(SID_NEUF, callerAge),
    session(SID_ANCIEN, 400, { userAgent: MAC_UA }),
    session(SID_RECENT, Math.max(callerAge - 1, 0.5), { userAgent: PIXEL_UA }),
    makeSession({ id: SID_AUTRUI, userId: OTHER_USER, sessionToken: hashSessionToken('raw-autrui'), createdAt: hoursAgo(1) }),
  ]);
}

const signFor = (sid: string | undefined) =>
  jwt.sign({ userId: USER_ID, username: 'alice', role: 'USER', ...(sid ? { sid } : {}) }, JWT_SECRET, { expiresIn: '1h' });
const bearer = (sid: string | undefined) => ({ authorization: `Bearer ${signFor(sid)}` });

async function buildApp(sessions: UserSessionStore, sockets: Array<{ data: Record<string, unknown>; emit: jest.Mock; disconnect: jest.Mock }> = []): Promise<FastifyInstance> {
  const prisma = {
    user: { findUnique: jest.fn(async () => user), update: jest.fn(async () => user) },
    userSession: sessions,
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', createUnifiedAuthMiddleware(prisma as never, {
    requireAuth: true, allowAnonymous: false, sessionActivity: new SessionActivitySampler(),
  }));
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => ({ in: () => ({ fetchSockets: async () => sockets }) }) }) } as never);
  const context = {
    fastify: app, authService: new AuthService(prisma as never, JWT_SECRET), prisma,
    redis: null, phoneTransferService: {}, smsService: {}, cacheStore: {},
  };
  registerMagicLinkRoutes(context as never);
  registerSessionSelectionRoutes(context as never);
  await updateUserPassword(app);
  await app.ready();
  return app;
}

beforeEach(() => {
  process.env.JWT_SECRET = JWT_SECRET;
  const { __mockStoreMap } = require('../../../../services/CacheStore');
  __mockStoreMap.clear();
});

describe('GET /sessions — l’ancienneté de l’appareil courant est servie', () => {
  it('sert seniorityStartedAt, canChangePasswordAt (+48 h) et canRevokeOthersAt (+72 h)', async () => {
    const sessions = parc(10);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'GET', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    const first = sessions.byId(SID_NEUF).createdAt.getTime();
    expect(new Date(data.seniorityStartedAt).getTime()).toBe(first);
    expect(new Date(data.canChangePasswordAt).getTime()).toBe(first + 48 * HOUR);
    expect(new Date(data.canRevokeOthersAt).getTime()).toBe(first + 72 * HOUR);
    expect(data.sessions).toHaveLength(3);
  });
});

describe('DELETE /sessions — tout fermer attend 72 h', () => {
  it('un appareil de 71 h est refusé en 403 DEVICE_TOO_RECENT, et rien n’est fermé', async () => {
    const sessions = parc(71);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body).toMatchObject({ success: false, code: 'DEVICE_TOO_RECENT', action: 'revoke_others' });
    expect(new Date(body.availableAt).getTime()).toBe(sessions.byId(SID_NEUF).createdAt.getTime() + 72 * HOUR);
    expect(sessions.rows.every((s) => s.isValid)).toBe(true);
  });

  it('un appareil de 73 h ferme toutes les autres sessions', async () => {
    const sessions = parc(73);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(sessions.byId(SID_NEUF).isValid).toBe(true);
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(false);
    expect(sessions.byId(SID_RECENT).isValid).toBe(false);
    expect(sessions.byId(SID_AUTRUI).isValid).toBe(true);
  });

  it('une nouvelle connexion repart de zéro, même sur le téléphone habituel du titulaire', async () => {
    const sessions = createUserSessionStore([
      session(SID_NEUF, 2),
      session('507f1f77bcf86cd799439041', 200, { isValid: false, invalidatedReason: 'logout', invalidatedAt: hoursAgo(100) }),
      session(SID_ANCIEN, 400, { userAgent: MAC_UA }),
    ]);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(true);
  });

  it('recopier l’agent, le modèle et le pays d’un appareil ancien encore connecté n’en hérite pas l’ancienneté', async () => {
    const sessions = createUserSessionStore([
      session(SID_NEUF, 2, { deviceModel: 'iPhone 15 Pro' }),
      session(SID_ANCIEN, 400, { deviceModel: 'iPhone 15 Pro' }),
    ]);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(true);
  });

  it('une révocation d’une AUTRE session, même pour motif de sécurité, ne touche pas l’ancienneté de celle qui appelle', async () => {
    const sessions = createUserSessionStore([
      session(SID_NEUF, 400),
      session('507f1f77bcf86cd799439041', 200, { userAgent: PIXEL_UA, isValid: false, invalidatedReason: 'password_changed', invalidatedAt: hoursAgo(3) }),
      session(SID_RECENT, 2, { userAgent: MAC_UA }),
    ]);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(sessions.byId(SID_RECENT).isValid).toBe(false);
  });
});

describe('POST /sessions/revoke — fermer une sélection', () => {
  it('un appareil récent ferme une session plus récente que lui, et coupe son socket', async () => {
    const sessions = parc(10);
    const pixel = { data: { sessionId: SID_RECENT }, emit: jest.fn(), disconnect: jest.fn() };
    const app = await buildApp(sessions, [pixel]);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload: { sessionIds: [SID_RECENT] } });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ revokedCount: 1, revokedSessionIds: [SID_RECENT] });
    expect(sessions.byId(SID_RECENT).isValid).toBe(false);
    expect(sessions.byId(SID_RECENT).invalidatedReason).toBe('user_revoked');
    expect(pixel.disconnect).toHaveBeenCalled();
  });

  it('un appareil récent ne ferme pas une session plus ancienne que lui — 403, rien n’est fermé', async () => {
    const sessions = parc(10);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload: { sessionIds: [SID_RECENT, SID_ANCIEN] } });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'DEVICE_TOO_RECENT', action: 'revoke_others' });
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(true);
    expect(sessions.byId(SID_RECENT).isValid).toBe(true);
  });

  it('un appareil ancien ferme un appareil récent', async () => {
    const sessions = parc(10);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_ANCIEN), payload: { sessionIds: [SID_NEUF] } });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(sessions.byId(SID_NEUF).isValid).toBe(false);
  });

  it('après 72 h, une session plus ancienne se ferme', async () => {
    const sessions = parc(73);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload: { sessionIds: [SID_ANCIEN] } });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(false);
  });

  it('la session d’un autre utilisateur n’est jamais fermée', async () => {
    const sessions = parc(400);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload: { sessionIds: [SID_AUTRUI] } });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ revokedCount: 0, revokedSessionIds: [] });
    expect(sessions.byId(SID_AUTRUI).isValid).toBe(true);
  });

  it('la session courante ne se ferme pas par cette route — 400', async () => {
    const sessions = parc(400);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload: { sessionIds: [SID_NEUF, SID_RECENT] } });
    await app.close();

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('CURRENT_SESSION_NOT_REVOCABLE');
    expect(sessions.rows.every((s) => s.isValid)).toBe(true);
  });

  it('refuse un corps invalide : liste vide, plus de 50 identifiants, identifiant qui n’est pas un ObjectId', async () => {
    const sessions = parc(400);
    const app = await buildApp(sessions);
    const ids = Array.from({ length: 51 }, (_, i) => `507f1f77bcf86cd7994${String(i).padStart(5, '0')}`);
    for (const payload of [{ sessionIds: [] }, { sessionIds: ids }, { sessionIds: ['pas-un-id'] }, {}]) {
      const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_NEUF), payload });
      expect(res.statusCode).toBe(400);
    }
    await app.close();
    expect(sessions.rows.every((s) => s.isValid)).toBe(true);
  });

  it('un jeton sans `sid` est refusé, rien n’est fermé', async () => {
    const sessions = parc(400);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(undefined), payload: { sessionIds: [SID_RECENT] } });
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(sessions.rows.every((s) => s.isValid)).toBe(true);
  });
});

describe('DELETE /sessions/:sessionId — même règle, sinon on contourne le délai une session à la fois', () => {
  it('un appareil récent ne ferme pas une session plus ancienne', async () => {
    const sessions = parc(10);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: `/sessions/${SID_ANCIEN}`, headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'DEVICE_TOO_RECENT', action: 'revoke_others' });
    expect(sessions.byId(SID_ANCIEN).isValid).toBe(true);
  });

  it('un appareil récent ferme une session plus récente que lui', async () => {
    const sessions = parc(10);
    const app = await buildApp(sessions);
    const res = await app.inject({ method: 'DELETE', url: `/sessions/${SID_RECENT}`, headers: bearer(SID_NEUF) });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(sessions.byId(SID_RECENT).isValid).toBe(false);
  });
});

describe('prise de contrôle — un attaquant de 50 h qui change le mot de passe n’éjecte pas le titulaire', () => {
  const SID_VICTIME = SID_ANCIEN;
  const SID_ATTAQUANT = SID_NEUF;
  const SID_PLUS_RECENT = SID_RECENT;
  const scene = () => createUserSessionStore([
    session(SID_VICTIME, 100, { userAgent: MAC_UA }),
    session(SID_ATTAQUANT, 50),
    session(SID_PLUS_RECENT, 2, { userAgent: PIXEL_UA }),
  ]);
  const attaque = (app: FastifyInstance) => app.inject({
    method: 'PATCH', url: '/users/me/password', headers: bearer(SID_ATTAQUANT), payload: { newPassword: 'Xk9$mQ2vLp8#nR4wZ' },
  });

  it('la session de la victime survit au changement, et FERME TOUT ensuite', async () => {
    const sessions = scene();
    const app = await buildApp(sessions);
    expect((await attaque(app)).statusCode).toBe(200);
    expect(sessions.byId(SID_VICTIME).isValid).toBe(true);
    expect(sessions.byId(SID_PLUS_RECENT).isValid).toBe(false);

    const riposte = await app.inject({ method: 'DELETE', url: '/sessions', headers: bearer(SID_VICTIME) });
    await app.close();

    expect(riposte.statusCode).toBe(200);
    expect(sessions.byId(SID_ATTAQUANT).isValid).toBe(false);
  });

  it('la session de la victime ferme aussi l’attaquant par la sélection', async () => {
    const sessions = scene();
    const app = await buildApp(sessions);
    expect((await attaque(app)).statusCode).toBe(200);

    const riposte = await app.inject({ method: 'POST', url: '/sessions/revoke', headers: bearer(SID_VICTIME), payload: { sessionIds: [SID_ATTAQUANT] } });
    await app.close();

    expect(riposte.statusCode).toBe(200);
    expect(sessions.byId(SID_ATTAQUANT).isValid).toBe(false);
  });
});
