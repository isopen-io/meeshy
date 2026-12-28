/**
 * C20 (#26646) — `GET /me/preferences?include=…` : le retour dans l'application
 * en une lecture. Chaque bloc est confronté à la réponse de SA route unitaire,
 * montée dans le même serveur : une projection qui divergerait tombe ici.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../../../middleware/auth', () => ({ createUnifiedAuthMiddleware: jest.fn() }));

import { createUnifiedAuthMiddleware } from '../../../../../middleware/auth';
import conversationPreferencesRoutes from '../../../../../routes/conversation-preferences';
import { meCategoriesRoutes } from '../../../../../routes/me/categories';
import { meConsentsRoutes } from '../../../../../routes/me/consents';
import { userPreferencesRoutes } from '../../../../../routes/me/preferences/index';
import { translationDisplayRoutes } from '../../../../../routes/translation-display';

const USER_ID = '507f1f77bcf86cd799439011';
const NOW = new Date('2026-12-28T10:00:00.000Z');
const URL = '/me/preferences?include=categories,conversations,consents,translation-display';

const category = { id: 'c1', userId: USER_ID, name: 'Famille', color: '#fff', icon: null, order: 0, isExpanded: true, version: 3, createdAt: NOW, updatedAt: NOW };
const preference = (n: number) => ({
  id: `p${n}`, userId: USER_ID, conversationId: `conv-${n}`, isPinned: true, isMuted: false, isArchived: false, tags: ['a'],
  categoryId: 'c1', version: 7, createdAt: NOW, updatedAt: NOW, category, unserved: 'secret',
});

function makePrisma() {
  return {
    userPreferences: { findUnique: jest.fn<any>().mockResolvedValue({ application: { theme: 'dark' } }) },
    userConversationCategory: { findMany: jest.fn<any>().mockResolvedValue([category]), count: jest.fn<any>().mockResolvedValue(1) },
    userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([preference(1)]), count: jest.fn<any>().mockResolvedValue(1) },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
    signalPreKeyBundle: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    user: {
      findUnique: jest.fn<any>().mockResolvedValue({
        id: USER_ID, dataProcessingConsentAt: NOW, analyticsConsentAt: null, voiceDataConsentAt: null, voiceProfileConsentAt: null,
        voiceCloningEnabledAt: null, publicLeagueConsentAt: null, aiAgentConsentAt: null, aiAgentConsentVersion: null,
      }),
    },
    translationDisplayConfig: {
      findUnique: jest.fn<any>().mockResolvedValue({ rules: [{ source: 'en', target: 'fr', kind: '*', engine: '*' }], updatedAt: NOW }),
    },
  };
}

async function buildApp(prisma = makePrisma()): Promise<{ app: FastifyInstance; prisma: ReturnType<typeof makePrisma> }> {
  const authenticate = async (request: FastifyRequest) => {
    Object.assign(request, {
      auth: { userId: USER_ID, isAuthenticated: true },
      authContext: { userId: USER_ID, isAuthenticated: true, registeredUser: { id: USER_ID } },
    });
  };
  (createUnifiedAuthMiddleware as jest.MockedFunction<any>).mockImplementation(() => authenticate);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', authenticate as never);
  await app.register(userPreferencesRoutes, { prefix: '/me/preferences' });
  await app.register(meCategoriesRoutes, { prefix: '/me' });
  await app.register(meConsentsRoutes, { prefix: '/me' });
  await app.register(conversationPreferencesRoutes);
  await app.register(translationDisplayRoutes);
  await app.ready();
  return { app, prisma };
}

const dataOf = async (app: FastifyInstance, url: string) => (await app.inject({ method: 'GET', url })).json().data;

beforeEach(() => jest.clearAllMocks());

describe('GET /me/preferences?include= (C20)', () => {
  it('chaque bloc est exactement le data de sa route unitaire', async () => {
    const { app } = await buildApp();
    const data = await dataOf(app, URL);

    expect(data.application.theme).toBe('dark');
    expect(data.included).toEqual({
      categories: await dataOf(app, '/me/categories'),
      conversations: await dataOf(app, '/user-preferences/conversations?offset=0&limit=100'),
      consents: await dataOf(app, '/me/consents'),
      'translation-display': await dataOf(app, '/translation-display'),
    });
    expect(data.included.categories).toHaveLength(1);
    expect(data.included.conversations[0]).toMatchObject({ conversationId: 'conv-1', version: 7, isDefault: false });
    expect(data.included.conversations[0]).not.toHaveProperty('unserved');
    expect(data.included.consents.consents).toHaveLength(5);
    expect(data.included['translation-display'].defaultRules).toHaveLength(1);
  });

  it('sans include, la réponse est celle d’avant et aucune lecture jointe ne part', async () => {
    const { app, prisma } = await buildApp();
    const data = await dataOf(app, '/me/preferences');

    expect(data).not.toHaveProperty('included');
    expect(prisma.userConversationCategory.findMany).not.toHaveBeenCalled();
    expect(prisma.userConversationPreferences.findMany).not.toHaveBeenCalled();
  });

  it('un bloc en panne est absent, jamais vide, et les autres restent servis', async () => {
    const prisma = makePrisma();
    prisma.userConversationPreferences.findMany.mockRejectedValue(new Error('down'));
    const { app } = await buildApp(prisma);
    const res = await app.inject({ method: 'GET', url: URL });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.included).not.toHaveProperty('conversations');
    expect(res.json().data.included.categories).toHaveLength(1);
  });

  it('un nom inconnu est ignoré, et categories ne restreint que les réglages', async () => {
    const { app } = await buildApp();
    const data = await dataOf(app, '/me/preferences?categories=audio&include=categories,inconnu');

    expect(Object.keys(data).sort()).toEqual(['audio', 'included']);
    expect(Object.keys(data.included)).toEqual(['categories']);
  });

  it('rend 304 quand rien n’a bougé, et 200 dès qu’un bloc joint a bougé', async () => {
    const { app, prisma } = await buildApp();
    const first = await app.inject({ method: 'GET', url: URL });
    const headers = { 'if-none-match': first.headers.etag as string };

    expect(first.headers['cache-control']).toContain('no-cache');
    expect((await app.inject({ method: 'GET', url: URL, headers })).statusCode).toBe(304);

    prisma.userConversationPreferences.findMany.mockResolvedValue([{ ...preference(1), isMuted: true, version: 8 }]);
    expect((await app.inject({ method: 'GET', url: URL, headers })).statusCode).toBe(200);
  });

  it('chaque liste s’arrête au plafond de sa route', async () => {
    const { app, prisma } = await buildApp();
    await dataOf(app, URL);

    expect(prisma.userConversationPreferences.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100, skip: 0 }));
    expect(prisma.userConversationCategory.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100, skip: 0 }));
  });
});
