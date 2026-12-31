/**
 * `showProfileToPublic` (#14486) sur les portes de préférences : `PATCH`
 * persiste le choix, `GET` résout le défaut selon l'âge déclaré quand la clé
 * est absente, et un remplacement qui ne nomme pas la clé conserve le choix
 * stocké. Assertions sur la charge sérialisée et sur la colonne écrite.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

jest.mock('../../../../services/ConsentValidationService', () => ({
  ConsentValidationService: jest.fn().mockImplementation(() => ({
    validatePreferences: jest.fn<any>().mockResolvedValue([]),
  })),
}));

jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn<any>(({ op }: { op: () => Promise<unknown> }) => op()),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

import { unifiedPreferenceRoutes } from '../../../../routes/me/preferences/unified-routes';
import { columnAfterReplacement, columnAfterReset } from '../../../helpers/rewritten-preferences';
import { makeUserPreferencesStore } from '../../../helpers/user-preferences-store';

const MINEUR = '507f1f77bcf86cd799439011';
const MAJEUR = '507f1f77bcf86cd799439022';
const INCONNU = '507f1f77bcf86cd799439033';

const BIRTH_DATES: Record<string, Date | null> = {
  [MINEUR]: new Date('2012-06-01T00:00:00Z'),
  [MAJEUR]: new Date('1990-06-01T00:00:00Z'),
  [INCONNU]: null,
};

async function monter(userId: string): Promise<{ app: FastifyInstance; store: ReturnType<typeof makeUserPreferencesStore> }> {
  const store = makeUserPreferencesStore();
  const prisma = {
    ...store,
    user: {
      findUnique: jest.fn<any>(async (args: any) => ({ id: args?.where?.id, birthDate: BIRTH_DATES[args?.where?.id as string] ?? null })),
    },
    userPreference: {
      findMany: jest.fn<any>(async () => []),
      deleteMany: jest.fn<any>(async () => ({ count: 0 })),
    },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.addHook('preHandler', async (req: FastifyRequest) => {
    (req as any).auth = { userId, isAuthenticated: true, isAnonymous: false };
  });
  await app.register(unifiedPreferenceRoutes, { prefix: '/me/preferences' });
  await app.ready();
  return { app, store };
}

const getPrivacy = async (app: FastifyInstance): Promise<Record<string, unknown>> => {
  const res = await app.inject({ method: 'GET', url: '/me/preferences?categories=privacy' });
  expect(res.statusCode).toBe(200);
  return (res.json().data as { privacy: Record<string, unknown> }).privacy;
};

describe('`GET /me/preferences` résout le défaut selon l’âge déclaré', () => {
  it('sans choix stocké : mineur désactivé, majeur et âge inconnu activés', async () => {
    const { app: appMineur } = await monter(MINEUR);
    expect((await getPrivacy(appMineur)).showProfileToPublic).toBe(false);
    await appMineur.close();

    const { app: appMajeur } = await monter(MAJEUR);
    expect((await getPrivacy(appMajeur)).showProfileToPublic).toBe(true);
    await appMajeur.close();

    const { app: appInconnu } = await monter(INCONNU);
    expect((await getPrivacy(appInconnu)).showProfileToPublic).toBe(true);
    await appInconnu.close();
  });

  it('un choix stocké l’emporte sur le défaut, dans les deux sens', async () => {
    const { app } = await monter(MINEUR);
    const patch = await app.inject({ method: 'PATCH', url: '/me/preferences', payload: { privacy: { showProfileToPublic: true } } });
    expect(patch.statusCode).toBe(200);
    expect((await getPrivacy(app)).showProfileToPublic).toBe(true);
    await app.close();

    const { app: appMajeur } = await monter(MAJEUR);
    const patchMajeur = await appMajeur.inject({ method: 'PATCH', url: '/me/preferences', payload: { privacy: { showProfileToPublic: false } } });
    expect(patchMajeur.statusCode).toBe(200);
    expect((await getPrivacy(appMajeur)).showProfileToPublic).toBe(false);
    await appMajeur.close();
  });
});

describe('`PATCH /me/preferences` persiste le choix', () => {
  it('le choix écrit est dans la colonne, et la réponse le rend', async () => {
    const { app, store } = await monter(MAJEUR);
    const res = await app.inject({ method: 'PATCH', url: '/me/preferences', payload: { privacy: { showProfileToPublic: false } } });
    expect(res.statusCode).toBe(200);
    expect((res.json().data as { privacy: Record<string, unknown> }).privacy.showProfileToPublic).toBe(false);
    expect((store.rowOf(MAJEUR)?.privacy as Record<string, unknown>).showProfileToPublic).toBe(false);
    await app.close();
  });
});

describe('keptWhenUnnamed — un remplacement sans la clé conserve le choix stocké', () => {
  it('un remplacement qui ne la nomme pas garde un choix stocké, dans les deux sens', async () => {
    expect(await columnAfterReplacement({ category: 'privacy', stored: { showLastSeen: true, showProfileToPublic: false }, named: { showLastSeen: false }, document: { showLastSeen: false } }))
      .toEqual({ showLastSeen: false, showProfileToPublic: false });
    expect(await columnAfterReplacement({ category: 'privacy', stored: { showProfileToPublic: true }, named: { showLastSeen: false }, document: { showLastSeen: false } }))
      .toEqual({ showLastSeen: false, showProfileToPublic: true });
  });

  it('un remplacement qui la NOMME l’emporte', async () => {
    expect(await columnAfterReplacement({ category: 'privacy', stored: { showProfileToPublic: false }, named: { showProfileToPublic: true }, document: { showProfileToPublic: true } }))
      .toEqual({ showProfileToPublic: true });
  });

  it('la réinitialisation garde le choix stocké', async () => {
    expect(await columnAfterReset({ category: 'privacy', stored: { showLastSeen: false, showProfileToPublic: false } })).toEqual({ showProfileToPublic: false });
  });
});
