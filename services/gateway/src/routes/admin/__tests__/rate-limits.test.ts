/**
 * Les deux routes de remise à zéro des limites de débit (#24173) :
 * - POST /users/:userId/reset — les limites d'UN compte ;
 * - POST /reset — toutes les limites de l'application, confirmation `all`.
 *
 * Rang d'administration (BIGBOSS, ADMIN), fail-closed ; la trace d'audit PRÉCÈDE
 * l'effacement, et un journal indisponible n'efface rien. Les réponses traversent le vrai
 * sérialiseur (`app.inject`) : un témoin assert sur ce que la réponse DIT.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describe, it, expect, jest } from '@jest/globals';
import { buildAdminRateLimitRoutes } from '../rate-limits';
import type { RateLimitKeyStore } from '../../../services/admin/rate-limit-reset';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined }),
  },
}));

const ACTOR_ID = '507f1f77bcf86cd799439011';
const TARGET_ID = '507f1f77bcf86cd799439022';
type StoredAccount = { id: string; email: string; emailVerifiedAt: Date | null; phoneNumber: string; phoneVerifiedAt: Date | null; role: string };
const VERIFIED = { emailVerifiedAt: new Date(0), phoneVerifiedAt: new Date(0) };
const TARGET: StoredAccount = { id: TARGET_ID, email: 'cible@meeshy.me', phoneNumber: '+33600000000', role: 'USER', ...VERIFIED };
const ACTOR: StoredAccount = { id: ACTOR_ID, email: 'acteur@meeshy.me', phoneNumber: '+33611111111', role: 'ADMIN', ...VERIFIED };

function memoryStore(keys: readonly string[]) {
  const live = new Set(keys);
  const patterns: string[] = [];
  const store: RateLimitKeyStore = {
    scan: async ({ pattern }) => {
      patterns.push(pattern);
      const prefix = pattern.slice(0, -1);
      return { cursor: '0', keys: [...live].filter((key) => key.startsWith(prefix)) };
    },
    unlink: async (batch) => batch.filter((key) => live.delete(key)).length,
  };
  return { store, live, patterns };
}

type Options = { role?: string | null; keys?: readonly string[]; storeAbsent?: boolean; auditFails?: boolean; user?: StoredAccount | null; actor?: StoredAccount; sharedContact?: boolean };

async function buildApp({ role = 'ADMIN', keys = [], storeAbsent = false, auditFails = false, user = TARGET, actor = ACTOR, sharedContact = false }: Options = {}) {
  const memory = memoryStore(keys);
  const auditCreate = jest.fn<(args: unknown) => Promise<{ id: string }>>(async () => {
    if (auditFails) throw new Error('mongo down');
    return { id: 'audit-1' };
  });
  const auditUpdate = jest.fn<(args: unknown) => Promise<unknown>>(async () => ({}));
  const findUnique = jest.fn<(args: unknown) => Promise<Partial<StoredAccount> | null>>(async (args) => {
    const { where, select } = args as { where: { id: string }; select: Record<string, true> };
    const row = where.id === ACTOR_ID ? { ...actor, role: role ?? 'USER' } : user;
    return row && Object.fromEntries(Object.entries(row).filter(([column]) => select[column]));
  });
  const findFirst = jest.fn(async () => (sharedContact ? { id: '507f1f77bcf86cd799439033' } : null));
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', { adminAuditLog: { create: auditCreate, update: auditUpdate }, user: { findUnique, findFirst } } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    if (role === null) return;
    Object.assign(request, {
      authContext: {
        isAuthenticated: true,
        isAnonymous: false,
        userId: ACTOR_ID,
        registeredUser: { id: ACTOR_ID, role, username: 'acteur' },
      },
    });
  });
  await app.register(buildAdminRateLimitRoutes({ store: () => (storeAbsent ? null : memory.store) }));
  await app.ready();
  return { app, auditCreate, auditUpdate, findUnique, ...memory };
}

const LIMITS = [
  `ratelimit:bring:day:${TARGET_ID}`,
  'ratelimit:password-reset:email:cible@meeshy.me',
  'ratelimit:auth:login:ip:9.9.9.9:cib',
  'fastify-rate-limit-global:9.9.9.9',
  `ratelimit:bring:day:${ACTOR_ID}`,
];
const FOREIGN = ['session:abc', `user:${TARGET_ID}`];

describe('POST /users/:userId/reset', () => {
  it.each(['USER', 'MODERATOR', 'AUDIT', 'ANALYST'])('refuse un %s et n’efface rien', async (role) => {
    const { app, live, auditCreate } = await buildApp({ role, keys: LIMITS });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(live.size).toBe(LIMITS.length);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('refuse sans authentification', async () => {
    const { app, live } = await buildApp({ role: null, keys: LIMITS });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(401);
    expect(live.size).toBe(LIMITS.length);
  });

  it.each(['ADMIN', 'BIGBOSS'])('remet à zéro les limites du compte pour un %s, journalise, et compte par famille', async (role) => {
    const { app, live, auditCreate, auditUpdate } = await buildApp({ role, keys: [...LIMITS, ...FOREIGN] });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: { reason: 'recette' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: { scope: 'user', deleted: 2, families: { bring: 1, 'password-reset': 1 }, truncated: false },
    });
    expect([...live].sort()).toEqual(
      ['ratelimit:auth:login:ip:9.9.9.9:cib', 'fastify-rate-limit-global:9.9.9.9', `ratelimit:bring:day:${ACTOR_ID}`, ...FOREIGN].sort(),
    );
    const audit = auditCreate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(audit.data).toMatchObject({ adminId: ACTOR_ID, userId: TARGET_ID, action: 'RESET_RATE_LIMITS', entity: 'User', entityId: TARGET_ID });
    expect(JSON.parse(String(audit.data.metadata))).toEqual({ scope: 'user', reason: 'recette' });
    const report = auditUpdate.mock.calls[0]?.[0] as { where: { id: string }; data: { changes: string } };
    expect(report.where).toEqual({ id: 'audit-1' });
    expect(JSON.parse(report.data.changes)).toEqual({ deleted: 2, families: { bring: 1, 'password-reset': 1 }, truncated: false });
  });

  it.each(['ADMIN', 'BIGBOSS'])('sur son propre compte, un %s ne remet pas à zéro les essais de mot de passe et de code', async (role) => {
    const proofs = [
      `ratelimit:auth:password-confirm:${ACTOR_ID}`,
      `ratelimit:auth:2fa-account:user:${ACTOR_ID}`,
      `ratelimit:password-reset:user:${ACTOR_ID}`,
      `fastify-rate-limit-POST/api/v1/users/me/verify-phone-change-${ACTOR_ID}`,
    ];
    const { app, live } = await buildApp({ role, keys: [...LIMITS, ...proofs] });
    const res = await app.inject({ method: 'POST', url: `/users/${ACTOR_ID}/reset`, payload: { ip: '9.9.9.9' } });
    expect(res.json().data).toMatchObject({ deleted: 1, families: { bring: 1 } });
    expect([...live]).toEqual(expect.arrayContaining(proofs));
  });

  it('une clé d’identité qui porte l’acteur reste, quel que soit le compte visé', async () => {
    const shared = 'ratelimit:auth:phone-code:verify:phone:+33611111111';
    const { app, live } = await buildApp({ keys: [shared], user: { ...TARGET, phoneNumber: ACTOR.phoneNumber } });
    await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect([...live]).toEqual([shared]);
  });

  it.each([
    ['une adresse', { emailVerifiedAt: null }, 'ratelimit:password-reset:email:cible@meeshy.me'],
    ['un numéro', { phoneVerifiedAt: null }, 'ratelimit:auth:phone-code:verify:phone:+33600000000'],
  ])('%s à vérifier qu’un autre compte porte ne désigne pas celui-ci : ses compteurs restent, ceux du compte repartent', async (_label, unverified, key) => {
    const { app, live } = await buildApp({ keys: [key, `ratelimit:bring:day:${TARGET_ID}`], user: { ...TARGET, ...unverified }, sharedContact: true });
    await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect([...live]).toEqual([key]);

    for (const own of [{ user: TARGET, sharedContact: true }, { user: { ...TARGET, ...unverified } }]) {
      const served = await buildApp({ keys: [key], ...own });
      await served.app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
      expect(served.live.size).toBe(0);
    }
  });

  it('ce qui touche à l’acteur reste, ses contacts fussent-ils encore à vérifier', async () => {
    const shared = 'ratelimit:auth:phone-code:verify:phone:+33611111111';
    const { app, live } = await buildApp({ keys: [shared], user: { ...TARGET, phoneNumber: ACTOR.phoneNumber }, actor: { ...ACTOR, phoneVerifiedAt: null } });
    await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect([...live]).toEqual([shared]);
  });

  it.each([['ADMIN', 'BIGBOSS'], ['ADMIN', 'ADMIN'], ['BIGBOSS', 'BIGBOSS']])('un %s ne remet pas à zéro les limites d’un %s', async (role, targetRole) => {
    const { app, live, auditCreate } = await buildApp({ role, keys: LIMITS, user: { ...TARGET, role: targetRole } });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(live.size).toBe(LIMITS.length);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('les essais du compte de quelqu’un d’autre se remettent toujours à zéro', async () => {
    const { app, live } = await buildApp({ keys: [`ratelimit:auth:password-confirm:${TARGET_ID}`] });
    await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(live.size).toBe(0);
  });

  it('atteint les clés d’une adresse IP donnée explicitement', async () => {
    const { app, live } = await buildApp({ keys: LIMITS });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: { ip: '9.9.9.9' } });
    expect(res.json().data).toMatchObject({ deleted: 4, families: { bring: 1, 'password-reset': 1, auth: 1, http: 1 } });
    expect([...live]).toEqual([`ratelimit:bring:day:${ACTOR_ID}`]);
  });

  it('rend 404 pour un compte inconnu, sans rien effacer ni journaliser', async () => {
    const { app, live, auditCreate } = await buildApp({ keys: LIMITS, user: null });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ success: false, code: 'USER_NOT_FOUND' });
    expect(live.size).toBe(LIMITS.length);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('rend 400 pour un identifiant ou une adresse invalide', async () => {
    const { app } = await buildApp({ keys: LIMITS });
    expect((await app.inject({ method: 'POST', url: '/users/pas-un-id/reset', payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: { ip: '*' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: { ip: 'abc' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: { ip: '507f1f77bcf86cd799439022' } })).statusCode).toBe(400);
  });

  it('n’efface rien quand le journal est indisponible (503)', async () => {
    const { app, live } = await buildApp({ keys: LIMITS, auditFails: true });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'AUDIT_UNAVAILABLE' });
    expect(live.size).toBe(LIMITS.length);
  });

  it('dit 503 quand aucun magasin Redis n’est branché', async () => {
    const { app, auditCreate } = await buildApp({ keys: LIMITS, storeAbsent: true });
    const res = await app.inject({ method: 'POST', url: `/users/${TARGET_ID}/reset`, payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'RATE_LIMIT_STORE_UNAVAILABLE' });
    expect(auditCreate).not.toHaveBeenCalled();
  });
});

describe('POST /reset', () => {
  it.each(['USER', 'MODERATOR'])('refuse un %s', async (role) => {
    const { app, live } = await buildApp({ role, keys: LIMITS });
    const res = await app.inject({ method: 'POST', url: '/reset', payload: { confirm: 'all' } });
    expect(res.statusCode).toBe(403);
    expect(live.size).toBe(LIMITS.length);
  });

  it('exige la confirmation qui nomme le geste', async () => {
    const { app, live, auditCreate } = await buildApp({ keys: LIMITS });
    const res = await app.inject({ method: 'POST', url: '/reset', payload: {} });
    expect(res.statusCode).toBe(400);
    expect(live.size).toBe(LIMITS.length);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('garde les essais de mot de passe et de code de chaque compte', async () => {
    const proofs = ['auth:password-confirm', 'auth:2fa-account:user', 'auth:2fa-login', 'auth:phone-reset-code', 'auth:phone-reset-identity', 'auth:phone-transfer-code', 'auth:reset-verify:token', 'auth:verify-email:email']
      .map((counter) => `ratelimit:${counter}:${ACTOR_ID}`);
    const { app, live } = await buildApp({ role: 'BIGBOSS', keys: [...LIMITS, ...proofs] });
    const res = await app.inject({ method: 'POST', url: '/reset', payload: { confirm: 'all' } });
    expect(res.json().data).toMatchObject({ deleted: LIMITS.length });
    expect([...live].sort()).toEqual([...proofs].sort());
  });

  it('efface toutes les limites, sur les deux espaces de noms, et rien d’autre', async () => {
    const { app, live, patterns, auditCreate } = await buildApp({ role: 'BIGBOSS', keys: [...LIMITS, ...FOREIGN] });
    const res = await app.inject({ method: 'POST', url: '/reset', payload: { confirm: 'all' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: { scope: 'all', deleted: 5, families: { bring: 2, 'password-reset': 1, auth: 1, http: 1 }, truncated: false },
    });
    expect([...live].sort()).toEqual([...FOREIGN].sort());
    expect(new Set(patterns)).toEqual(new Set(['ratelimit:*', 'fastify-rate-limit-*']));
    const audit = auditCreate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(audit.data).toMatchObject({ adminId: ACTOR_ID, userId: ACTOR_ID, action: 'RESET_RATE_LIMITS', entity: 'Server', entityId: 'all' });
  });
});
