/**
 * #14034 — le partage SUIVI (`generateLink`) compte pour la paire, comme le
 * partage simple : une première frappe (`reused: false`) envers l'auteur, une
 * réutilisation (`reused: true`) jamais. Le témoin lit l'état de l'agrégat
 * après la requête, dans le double partagé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { pairInteractionStore } from './helpers/pair-interaction-store';

jest.mock('../routes/posts/postConsumptionGate', () => ({
  mayConsumePost: jest.fn(async () => true),
}));
jest.mock('../services/posts/contentAuthorBlock', () => ({
  isBlockedWithContentAuthors: jest.fn(async () => false),
}));
jest.mock('../services/notifications/fanout/activity-relay', () => ({
  relayActivityToEntourage: jest.fn(async () => undefined),
}));

import { registerShareRoutes } from '../routes/posts/share';

const SHARER = '5f0000000000000000000001';
const AUTHOR = '5f0000000000000000000002';
const POST_ID = '507f1f77bcf86cd799439011';

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

type TrackedResult = {
  shared: boolean;
  shareCount: number;
  token: string;
  shortUrl: string;
  reused: boolean;
};

async function build(authorId: string, result: TrackedResult | null) {
  const store = pairInteractionStore();
  const shareWithTrackingLink = jest.fn(async () => result);
  const prisma = {
    ...store.prisma,
    post: {
      findFirst: jest.fn(async () => ({ id: POST_ID, authorId, visibility: 'PUBLIC', visibilityUserIds: [], expiresAt: null, repostOfId: null, originalRepostOfId: null })),
      findUnique: jest.fn(async () => ({ authorId })),
      findMany: jest.fn(async () => []),
    },
  };
  const app: FastifyInstance = Fastify({ logger: false });
  const requiredAuth = (request: { authContext?: unknown }, _reply: unknown, done: () => void) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: SHARER, username: 'sharer' } };
    done();
  };
  registerShareRoutes(app, prisma as never, requiredAuth, { sharePost: jest.fn(), shareWithTrackingLink } as never);
  await app.ready();
  return { app, store, shareWithTrackingLink };
}

const tracked = (reused: boolean): TrackedResult => ({
  shared: true, shareCount: 4, token: 'tok123', shortUrl: 'https://meeshy.me/l/tok123', reused,
});

describe('partage suivi — agrégat des paires (#14034)', () => {
  it('première frappe : une share envers l’auteur du post', async () => {
    const { app, store } = await build(AUTHOR, tracked(false));
    const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/share`, payload: { generateLink: true } });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: SHARER, userHighId: AUTHOR, byLowShare: 1 });
    await app.close();
  });

  it('lien réutilisé : rien de nouveau à compter', async () => {
    const { app, store } = await build(AUTHOR, tracked(true));
    const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/share`, payload: { generateLink: true } });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(store.days()).toHaveLength(0);
    await app.close();
  });

  it('partager son propre post ne compte pour personne', async () => {
    const { app, store } = await build(SHARER, tracked(false));
    const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/share`, payload: { generateLink: true } });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(store.days()).toHaveLength(0);
    await app.close();
  });

  it('post introuvable : 404 et aucun comptage', async () => {
    const { app, store } = await build(AUTHOR, null);
    const res = await app.inject({ method: 'POST', url: `/posts/${POST_ID}/share`, payload: { generateLink: true } });
    await settle();

    expect(res.statusCode).toBe(404);
    expect(store.days()).toHaveLength(0);
    await app.close();
  });
});
