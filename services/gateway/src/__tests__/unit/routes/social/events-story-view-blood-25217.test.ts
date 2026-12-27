/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — l'annonce en
 * direct d'une vue de story (`story:viewed`). Un viewer qui tait ses vues de
 * story ne s'annonce pas (#25120)… sauf à l'auteur de son Sang.
 *
 * Harnais réduit de `events-story-view-ghost-25120.test.ts` ; les niveaux se
 * lisent par la vraie loi sur un monde en mémoire.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

const mockRecordView = jest.fn<any>().mockResolvedValue(true);
const mockViewedPost = jest.fn<any>().mockResolvedValue(null);

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    // Le vrai `recordView` dit à l'appelant ce qu'il vient d'admettre ; la diffusion relit le compteur.
    recordView: async (...a: any[]) => { const post = await mockViewedPost(); if (post) a[3]?.onAdmitted?.(post); return mockRecordView(...a); },
    recordMediaDownloads: jest.fn<any>().mockResolvedValue({ recorded: 1 }),
    recordEngagementBatch: jest.fn<any>().mockResolvedValue(1),
  })),
}));
jest.mock('../../../../services/MediaService', () => ({ MediaService: jest.fn().mockImplementation(() => ({})) }));
jest.mock('../../../../middleware/rate-limiter', () => ({ createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}) }));

import { registerSocialEventRoutes } from '../../../../routes/social/events';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, MINOR_BIRTH, messagingWorld } from '../../../helpers/messaging-circle-world';

const USER_ID = '507f1f77bcf86cd799439011';
const AUTHOR_ID = '507f1f77bcf86cd7994390aa';
const STORY_ID = '507f1f77bcf86cd799439022';

function makePrisma(level: 'BLOOD' | 'CLOSE', viewerBirth: Date = ADULT_BIRTH) {
  const ok = (value: unknown) => jest.fn<any>().mockResolvedValue(value);
  const world = messagingWorld({
    links: [[USER_ID, AUTHOR_ID, level]],
    users: [USER_ID, AUTHOR_ID].map((id) => ({ id, birthDate: id === USER_ID ? viewerBirth : ADULT_BIRTH })),
  });
  return {
    ...world.prisma,
    $runCommandRaw: ok({ ok: 1 }),
    post: {
      findMany: jest.fn<any>().mockImplementation(({ where, select }: any) => {
        if (where?.repostOfId !== undefined) return Promise.resolve([]);
        const rows = (where?.id?.in ?? []).filter((id: string) => id === STORY_ID).map((id: string) => ({
          id, authorId: AUTHOR_ID, visibility: 'PUBLIC', visibilityUserIds: [] as string[], expiresAt: null,
        }));
        return Promise.resolve(select?.author
          ? rows.map((row: object) => ({ ...row, deletedAt: null, repostOfId: null, originalRepostOfId: null, repostOf: null, author: { isActive: true, deletedAt: null, deactivatedAt: null } }))
          : rows);
      }),
      findFirst: () => mockViewedPost(),
      update: ok({ repostOfId: null, originalRepostOfId: null }),
      updateMany: ok({ count: 1 }),
    },
    postImpression: { create: ok({}), createMany: ok({ count: 1 }), findFirst: ok(null), findMany: ok([]), deleteMany: ok({ count: 1 }) },
    anonymousPostOpen: { create: ok({}), updateMany: ok({ count: 0 }) },
    postMention: { findFirst: ok(null) },
    userPreferences: { findMany: ok([{ userId: USER_ID, privacy: { showStoryViews: false } }]) },
    userPreference: { findMany: ok([]) },
  };
}

async function viewStory(prisma: ReturnType<typeof makePrisma>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('notificationService', { markPostNotificationsAsRead: jest.fn<any>().mockResolvedValue(undefined) });
  app.decorate('socialEvents', {
    separationAroundActor: jest.fn<any>(async () => []),
    broadcastStoryViewed: jest.fn<any>(),
  });
  const auth = async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER', username: 'alice' } };
  };
  registerSocialEventRoutes(app, prisma as any, auth);
  await app.ready();
  await app.inject({
    method: 'POST',
    url: '/social/events',
    headers: { authorization: 'Bearer jeton' },
    payload: { events: [{ type: 'view', postId: STORY_ID }] },
  });
  return app;
}

const announced = (app: FastifyInstance) => ((app as any).socialEvents.broadcastStoryViewed as jest.Mock).mock.calls.length;

describe('story:viewed — le Sang n’est pas un fantôme (#25217)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearPrivacyPreferencesCache();
    mockRecordView.mockResolvedValue(true);
    mockViewedPost.mockResolvedValue({ id: STORY_ID, type: 'STORY', authorId: AUTHOR_ID, viewCount: 3 });
  });

  it('un viewer fantôme s’annonce à l’auteur de son Sang', async () => {
    const app = await viewStory(makePrisma('BLOOD'));
    expect(announced(app)).toBe(1);
    await app.close();
  });

  it('un viewer mineur fantôme s’annonce à l’auteur de son Sang (#25223)', async () => {
    const app = await viewStory(makePrisma('BLOOD', MINOR_BIRTH));
    expect(announced(app)).toBe(1);
    await app.close();
  });

  it('un viewer fantôme ne s’annonce pas à un Proche', async () => {
    const app = await viewStory(makePrisma('CLOSE'));
    expect(mockRecordView).toHaveBeenCalledTimes(1);
    expect(announced(app)).toBe(0);
    await app.close();
  });
});
