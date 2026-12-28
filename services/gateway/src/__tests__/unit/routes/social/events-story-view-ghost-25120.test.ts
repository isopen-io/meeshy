/**
 * Mode fantôme (#25120) — une vue de story dont le viewer tait `showStoryViews`
 * ne s'ANNONCE pas en direct (`story:viewed`) : « quelqu'un vient de regarder »,
 * à la seconde, est la trace même. La vue reste enregistrée.
 *
 * Harnais réduit de `events.test.ts` (ce fichier est au plafond de taille) : la
 * loi de trace et le cache des préférences sont ceux de la production.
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
import { noBlockUserDelegate } from '../../../helpers/separation-double';

const USER_ID = '507f1f77bcf86cd799439011';
const AUTHOR_ID = '507f1f77bcf86cd7994390aa';
const STORY_ID = '507f1f77bcf86cd799439022';

function makePrisma(privacy: Record<string, boolean> | null, options: { preferencesFail?: boolean } = {}) {
  const ok = (value: unknown) => jest.fn<any>().mockResolvedValue(value);
  return {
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
    friendRequest: { findFirst: ok(null) },
    postMention: { findFirst: ok(null) },
    user: noBlockUserDelegate(),
    userPreferences: {
      findMany: jest.fn<any>().mockImplementation(async () => {
        if (options.preferencesFail) throw new Error('mongo down');
        return privacy ? [{ userId: USER_ID, privacy }] : [];
      }),
    },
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

describe('story:viewed — le mode fantôme ne s’annonce pas (#25120)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearPrivacyPreferencesCache();
    mockRecordView.mockResolvedValue(true);
    mockViewedPost.mockResolvedValue({ id: STORY_ID, type: 'STORY', authorId: AUTHOR_ID, viewCount: 3 });
  });

  it('par défaut, la vue est annoncée à l’auteur (rétrocompatible)', async () => {
    const app = await viewStory(makePrisma(null));
    expect(announced(app)).toBe(1);
    await app.close();
  });

  it('un viewer qui tait ses vues de story : la vue est ENREGISTRÉE, jamais annoncée', async () => {
    const app = await viewStory(makePrisma({ showStoryViews: false }));
    expect(mockRecordView).toHaveBeenCalledTimes(1);
    expect(announced(app)).toBe(0);
    await app.close();
  });

  it('préférences ILLISIBLES ⇒ rien n’est annoncé (fermé), la vue reste enregistrée', async () => {
    const app = await viewStory(makePrisma(null, { preferencesFail: true }));
    expect(mockRecordView).toHaveBeenCalledTimes(1);
    expect(announced(app)).toBe(0);
    await app.close();
  });
});
