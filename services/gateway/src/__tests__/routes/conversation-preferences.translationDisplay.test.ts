/**
 * « Ce que cette conversation montre » (#26312) : versionné et diffusé comme les
 * autres préférences, et `inherit` tant que la personne n'a rien choisi.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import conversationPreferencesRoutes from '../../routes/conversation-preferences';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { toPreferencesPayload, type ConversationPrefRow } from '../../services/conversationPreferencesSync';

const USER_ID = '507f1f77bcf86cd799439011';
const CONVERSATION_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const URL = `/user-preferences/conversations/${CONVERSATION_ID}`;

const buildApp = async () => {
  const emitted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const upsert = jest.fn(async ({ create }: { create: Record<string, unknown> }) => ({ id: 'row', category: null, ...create }));
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    participant: { findFirst: jest.fn(async () => ({ id: 'participant' })) },
    userConversationPreferences: { findUnique: jest.fn(async () => null), upsert },
  } as unknown as FastifyInstance['prisma']);
  app.decorate('socketIOHandler', {
    getManager: () => ({ io: { to: () => ({ emit: (event: string, payload: unknown) => emitted.push({ event, payload }) }) } }),
  } as unknown as FastifyInstance['socketIOHandler']);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, {
      authContext: { isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID } },
    });
  });
  await app.register(conversationPreferencesRoutes);
  return { app, emitted, upsert };
};

describe('translationDisplay d’une conversation', () => {
  let env: Awaited<ReturnType<typeof buildApp>>;
  beforeEach(async () => { env = await buildApp(); });
  afterEach(async () => { await env.app.close(); });

  it('vaut « comme le réglage général » sans ligne en base', async () => {
    const response = await env.app.inject({ method: 'GET', url: URL });
    expect(response.json().data.translationDisplay).toBe('inherit');
  });

  it.each(['inherit', 'original', 'translated'])('range, sert et diffuse %s', async (translationDisplay) => {
    const response = await env.app.inject({ method: 'PUT', url: URL, payload: { translationDisplay } });
    expect(response.json().data.translationDisplay).toBe(translationDisplay);
    expect(env.emitted).toEqual([{
      event: SERVER_EVENTS.USER_PREFERENCES_UPDATED,
      payload: expect.objectContaining({ preferences: expect.objectContaining({ translationDisplay }) }),
    }]);
  });

  it('refuse une valeur inconnue avant toute écriture', async () => {
    const response = await env.app.inject({ method: 'PUT', url: URL, payload: { translationDisplay: 'auto' } });
    expect(response.statusCode).toBe(400);
    expect(env.upsert).not.toHaveBeenCalled();
  });

  it('un autre réglage écrit par une app d’avant ne nomme jamais celui-ci', async () => {
    await env.app.inject({ method: 'PUT', url: URL, payload: { isMuted: true } });
    expect(env.upsert.mock.calls[0]?.[0].create).not.toHaveProperty('translationDisplay');
  });

  it('une ligne d’avant se diffuse sans la clé', () => {
    const row = {
      isPinned: false, isMuted: false, mentionsOnly: false, isArchived: false, tags: [], categoryId: null,
      orderInCategory: null, customName: null, reaction: null, readingMode: 'auto', clearHistoryBefore: null, version: 1,
    } satisfies ConversationPrefRow;
    expect(toPreferencesPayload(row)).not.toHaveProperty('translationDisplay');
  });
});
