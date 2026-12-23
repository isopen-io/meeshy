/**
 * `GET /directory/suggestions` et `POST /directory/suggestions/:userId/dismiss` (#21314).
 *
 * La route sert le contrat partagé et rien d'autre : une charge qui porterait
 * un champ de présence ou voisin n'est pas servie.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

const today = jest.fn<(viewerId: string) => Promise<unknown>>();
const dismiss = jest.fn<(viewerId: string, suggestedUserId: string) => Promise<string>>();
jest.mock('../../../../services/friendSuggestions/FriendSuggestionService', () => ({
  FriendSuggestionService: jest.fn(() => ({ today, dismiss })),
}));

import { directorySuggestionsRoutes } from '../../../../routes/directory/suggestions';

const PREFIX = '/api/v1/directory';
const VIEWER = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';

const suggestion = (overrides: Record<string, unknown> = {}) => ({
  id: OTHER,
  username: 'ada',
  displayName: 'Ada',
  avatarUrl: null,
  reasons: [
    { kind: 'in-your-contacts' },
    { kind: 'has-you-in-contacts' },
    { kind: 'mutual-friends', count: 3 },
    { kind: 'in-a-friends-contacts', count: 2 },
    { kind: 'shared-community', count: 1, communityName: null },
    { kind: 'shared-language', languages: ['fr', 'en'] },
  ],
  languages: ['fr', 'pt'],
  countryCode: 'PT',
  bannerUrl: 'https://cdn/b.jpg',
  accentColor: '#112233',
  profileDecor: {
    avatarRing: { pack: 'p', item: 'ring', origin: 'builtin', contract: null },
    banner: null,
    bannerFrame: null,
  },
  suggestedOn: '2026-12-02',
  ...overrides,
});

const selection = (suggestions: unknown[] = [suggestion()]) => ({
  day: '2026-12-02',
  dailyLimit: 10,
  refreshesAt: '2026-12-03T00:00:00.000Z',
  suggestions,
});

async function mount(auth: 'registered' | 'anonymous' = 'registered'): Promise<FastifyInstance> {
  today.mockReset();
  dismiss.mockReset();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: { authContext?: unknown }) => {
    req.authContext =
      auth === 'registered'
        ? { isAuthenticated: true, userId: VIEWER, registeredUser: { id: VIEWER } }
        : { isAuthenticated: true, userId: 'session', registeredUser: null };
  });
  app.decorate('prisma', {} as never);
  app.decorate('redis', undefined as never);
  await app.register(directorySuggestionsRoutes, { prefix: PREFIX });
  return app;
}

describe('GET /directory/suggestions', () => {
  it('sert la file du lecteur : toutes les raisons, et tout ce qui dessine la carte', async () => {
    const app = await mount();
    today.mockResolvedValue(selection());

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: selection() });
    expect(today).toHaveBeenCalledWith(VIEWER);
  });

  it('sert une journée sans personne à proposer', async () => {
    const app = await mount();
    today.mockResolvedValue(selection([]));

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.json().data.suggestions).toEqual([]);
  });

  it.each([
    ['sur la suggestion', selection([suggestion({ isOnline: true })])],
    ['sur la suggestion, voisin', selection([suggestion({ lastActiveAt: '2026-12-02T09:59:00.000Z' })])],
    ['sur la charge', { ...selection(), onlineCount: 3 }],
  ])('ne sert pas une charge qui porte un champ hors contrat (%s)', async (_label, payload) => {
    const app = await mount();
    today.mockResolvedValue(payload);

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('isOnline');
    expect(response.body).not.toContain('lastActiveAt');
  });

  it('refuse une session anonyme', async () => {
    const app = await mount('anonymous');

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.statusCode).toBe(401);
    expect(today).not.toHaveBeenCalled();
  });

  it('rend 404 quand le compte du lecteur n’existe plus', async () => {
    const app = await mount();
    today.mockResolvedValue(null);

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.statusCode).toBe(404);
  });

  it('rend 500 sans détail quand la lecture échoue', async () => {
    const app = await mount();
    today.mockRejectedValue(new Error('mongo down: secret'));

    const response = await app.inject({ method: 'GET', url: `${PREFIX}/suggestions` });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('secret');
  });
});

describe('POST /directory/suggestions/:userId/dismiss', () => {
  it('écarte la personne pour le lecteur', async () => {
    const app = await mount();
    dismiss.mockResolvedValue('dismissed');

    const response = await app.inject({ method: 'POST', url: `${PREFIX}/suggestions/${OTHER}/dismiss` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { dismissed: true } });
    expect(dismiss).toHaveBeenCalledWith(VIEWER, OTHER);
  });

  it('rend 404 pour une personne qui n’a jamais été proposée', async () => {
    const app = await mount();
    dismiss.mockResolvedValue('not-found');

    const response = await app.inject({ method: 'POST', url: `${PREFIX}/suggestions/${OTHER}/dismiss` });

    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe('SUGGESTION_NOT_FOUND');
  });

  it('refuse un identifiant mal formé sans toucher au journal', async () => {
    const app = await mount();

    const response = await app.inject({ method: 'POST', url: `${PREFIX}/suggestions/not-an-id/dismiss` });

    expect(response.statusCode).toBe(400);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('refuse une session anonyme', async () => {
    const app = await mount('anonymous');

    const response = await app.inject({ method: 'POST', url: `${PREFIX}/suggestions/${OTHER}/dismiss` });

    expect(response.statusCode).toBe(401);
    expect(dismiss).not.toHaveBeenCalled();
  });
});
