/**
 * @jest-environment node
 *
 * Donner ou retirer son accord vocal rend les trois dates que la route annonce, et `null` une fois l'accord retiré.
 * L'inscription n'annonce que ce qu'elle accepte : de l'audio en base64, dans un corps JSON.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';

const USER_ID = '68c000000000000000000001';

jest.mock('../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async (request: { authContext?: unknown }) => {
    request.authContext = { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } };
  },
}));
jest.mock('../../../services/ZmqSingleton', () => ({ ZMQSingleton: { getInstance: async () => ({ on: () => undefined }) } }));

import { voiceProfileRoutes } from '../../../routes/voice-profile';

const GIVEN = new Date('2026-05-01T10:00:00.000Z');

type UserRow = Record<string, Date | null>;

const buildApp = async (row: UserRow) => {
  const user = {
    findUnique: async () => ({ ...row }),
    update: async ({ data }: { data: UserRow }) => Object.assign(row, data),
    updateMany: async ({ data }: { data: UserRow }) => {
      Object.assign(row, data);
      return { count: 1 };
    },
  };
  const routes: RouteOptions[] = [];
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', { user } as never);
  app.addHook('onRoute', (route) => { routes.push(route); });
  await app.register(voiceProfileRoutes);
  return { app, routes };
};

describe('le profil vocal dit ce qu’il fait', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => { await app?.close(); });

  const consent = async (row: UserRow, payload: object) => {
    app = (await buildApp(row)).app;
    const response = await app.inject({ method: 'POST', url: '/consent', payload });
    expect(response.statusCode).toBe(200);
    return response.json().data;
  };

  it('l’accord donné rend sa date', async () => {
    const dates = await consent({ voiceCloningEnabledAt: null, ageVerifiedAt: GIVEN }, { voiceRecordingConsent: true });

    expect(dates).toEqual({
      voiceRecordingConsentAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      voiceCloningEnabledAt: null,
      ageVerificationConsentAt: GIVEN.toISOString(),
    });
  });

  it('l’accord retiré rend `null`, jamais une chaîne vide', async () => {
    const dates = await consent(
      { voiceProfileConsentAt: GIVEN, voiceCloningEnabledAt: GIVEN, ageVerifiedAt: GIVEN },
      { voiceRecordingConsent: false, voiceCloningConsent: false },
    );

    expect(dates).toEqual({ voiceRecordingConsentAt: null, voiceCloningEnabledAt: null, ageVerificationConsentAt: GIVEN.toISOString() });
  });

  it('l’inscription n’annonce que le JSON', async () => {
    const built = await buildApp({});
    app = built.app;
    await app.ready();
    const register = built.routes.find((route) => route.url === '/register' && route.method === 'POST');
    const schema = register?.schema as { consumes?: string[]; body?: { properties: object } };

    expect(schema.consumes).toEqual(['application/json']);
    expect(schema.body?.properties).not.toHaveProperty('file');
  });
});
