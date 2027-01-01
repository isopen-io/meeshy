/**
 * #14528 — **une clé que ce serveur ne connaît pas encore porte un code
 * dédié, pas le 400 `VALIDATION_ERROR` opaque.**
 *
 * Un client récent envoie `autoAcquaintance` seul ; un serveur plus ancien,
 * dont le schéma `privacy` est `.strict()`, le refuse. Le client lit ce 400
 * comme « serveur trop vieux » et défait le seul interrupteur — mais le
 * serveur peut mieux faire : quand les issues ne contiennent QUE des
 * `unrecognized_keys`, la réponse nomme `UNKNOWN_PREFERENCE_KEY` et les clés
 * refusées, au lieu de faire deviner. Dès qu'une autre issue se mêle (un
 * mauvais type, par exemple), c'est toujours `VALIDATION_ERROR` : le code
 * dédié ne masque pas une vraie erreur de forme.
 *
 * Le témoin passe par les deux routes qui attrapent `ZodError` — l'unifiée
 * et la route de catégorie — car c'est là que le code est choisi.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyRequest } from 'fastify';

jest.mock('../../../../../middleware/auth', () => ({ createUnifiedAuthMiddleware: jest.fn() }));
jest.mock('../../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('@meeshy/shared/types/socketio-events', () => ({
  ...(jest.requireActual('@meeshy/shared/types/socketio-events') as object),
}));
jest.mock('../../../../../services/preferences/privacy-cache', () => ({ invalidatePrivacyPreferences: jest.fn() }));
jest.mock('../../../../../services/ConsentValidationService', () => ({
  ConsentValidationService: jest.fn().mockImplementation(() => ({ validatePreferences: async () => [] })),
}));
jest.mock('../../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../../utils/withMutationLog') as object),
  withMutationLog: ({ op }: { op: () => Promise<unknown> }) => op(),
}));

import { createUnifiedAuthMiddleware } from '../../../../../middleware/auth';
import { userPreferencesRoutes } from '../../../../../routes/me/preferences/index';
import { makeUserPreferencesStore } from '../../../../helpers/user-preferences-store';

const USER_ID = '507f1f77bcf86cd799439011';

async function buildApp(store: ReturnType<typeof makeUserPreferencesStore>) {
  (createUnifiedAuthMiddleware as jest.MockedFunction<any>).mockImplementation(() => async (req: FastifyRequest) => {
    (req as any).auth = { userId: USER_ID, isAuthenticated: true };
  });
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const emitter = { to: () => ({ emit: () => undefined }) };
  app.decorate('prisma', { ...store, userPreference: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) } } as unknown);
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => emitter }) } as unknown);
  app.decorate('mutationLogService', null as unknown);
  await app.register(userPreferencesRoutes, { prefix: '/me/preferences' });
  await app.ready();
  return app;
}

const storedPrivacy = (store: ReturnType<typeof makeUserPreferencesStore>) =>
  store.rowOf(USER_ID)?.privacy as Record<string, unknown> | undefined;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('#14528 — une clé inconnue de version future porte un code dédié', () => {
  it.each([
    ['unifiée', '/me/preferences', (keys: object) => ({ privacy: keys })],
    ['de catégorie', '/me/preferences/privacy', (keys: object) => keys],
  ])('par l’adresse %s : une seule clé inconnue → 400 UNKNOWN_PREFERENCE_KEY, rien n’est écrit', async (_name, url, bodyOf) => {
    const store = makeUserPreferencesStore({ rows: { [USER_ID]: { privacy: { showOnlineStatus: true } } } });
    const app = await buildApp(store);

    const res = await app.inject({ method: 'PATCH', url, payload: bodyOf({ futureToggleFromNewerClient: true }) });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('UNKNOWN_PREFERENCE_KEY');
    const issues = res.json().issues as Array<{ code: string; keys?: string[] }> | undefined;
    expect(issues?.some((issue) => issue.code === 'unrecognized_keys' && issue.keys?.includes('futureToggleFromNewerClient'))).toBe(true);
    expect(storedPrivacy(store)).toEqual({ showOnlineStatus: true });
    await app.close();
  });

  it('une clé inconnue mêlée à une clé valide : le code dédié, et la clé valide NON écrite', async () => {
    const store = makeUserPreferencesStore({ rows: { [USER_ID]: { privacy: { showOnlineStatus: true } } } });
    const app = await buildApp(store);

    const res = await app.inject({
      method: 'PATCH',
      url: '/me/preferences/privacy',
      payload: { showOnlineStatus: false, futureToggleFromNewerClient: true },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('UNKNOWN_PREFERENCE_KEY');
    expect(storedPrivacy(store)).toEqual({ showOnlineStatus: true });
    await app.close();
  });

  it('une clé inconnue mêlée à un mauvais type : toujours VALIDATION_ERROR, jamais le code dédié', async () => {
    const store = makeUserPreferencesStore({ rows: { [USER_ID]: { privacy: { showOnlineStatus: true } } } });
    const app = await buildApp(store);

    const res = await app.inject({
      method: 'PATCH',
      url: '/me/preferences/privacy',
      payload: { showOnlineStatus: 'oui', futureToggleFromNewerClient: true },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('VALIDATION_ERROR');
    expect(storedPrivacy(store)).toEqual({ showOnlineStatus: true });
    await app.close();
  });
});
