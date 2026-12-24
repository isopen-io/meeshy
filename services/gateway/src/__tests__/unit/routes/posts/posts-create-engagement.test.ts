/**
 * Axes d'engagement « stories » (#5534), « réels » (#5535), « posts »
 * (#5533), « montage in-app » (#5542) et « publication simple directe »
 * (#5543, sous-issues de #3695) — la publication d'une STORY crédite
 * `content.story`, celle d'un REEL crédite `content.reel`, celle d'un POST
 * hors brouillon crédite `content.post`, et TOUTE publication (POST hors
 * brouillon, STORY ou REEL) crédite en plus `tool.in_app_edit` ou
 * `tool.direct_publish`
 * selon le signal `editedInApp` DÉCLARÉ par le client — via
 * `EngagementService.recordActivity`. `content.*` et `tool.*` sont deux
 * paires mutuellement exclusives ORTHOGONALES l'une à l'autre, sur la même
 * ligne écrite (`publication.ts`).
 *
 * Câblé au même site que le corps partagé de publication (#4151,
 * `runPublicationEffects`, `routes/posts/publication.ts`) : `POST /posts` et
 * `POST /posts/from-attachment` sont les deux portes créatrices, et la
 * crédite doit partir des DEUX — `publication-single-core.test.ts` prouve déjà
 * que les deux portes partagent le même noyau, ce fichier garde uniquement le
 * CÂBLAGE des axes.
 *
 * Fichier séparé de `core.test.ts` (`DETTE_HERITEE`, plafonné à 1654 lignes —
 * cf. CLAUDE.md § Budget de taille) et de `publication-single-core.test.ts`
 * (déjà focalisé sur la parité des trois portes, #4151) : celui-ci garde
 * uniquement les axes `content.story` / `content.reel` / `content.post`.
 *
 * **Le type qui décide est le type ÉCRIT, pas le type DEMANDÉ** — même
 * discriminant que l'éventail d'amis (`publication.ts`, commentaire de
 * `runPublicationEffects` : « la diffusion suit l'intention, l'éventail
 * d'amis suit ce qui est en base »). `PostService.createPost` peut dégrader
 * un type non qualifiant (#PostService, 2026-08-02) ; un `type: 'STORY'`
 * (ou `'REEL'`) DEMANDÉ mais ÉCRIT comme `'POST'` ne doit créditer NI l'un
 * ni l'autre.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockCreatePost = jest.fn<any>();
const mockDuplicate = jest.fn<any>();
const mockCanAccessConversation = jest.fn<any>();

jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    createPost: (...args: any[]) => mockCreatePost(...args),
    getPostById: jest.fn<any>().mockResolvedValue(null),
    republishStory: jest.fn<any>().mockResolvedValue(null),
    deletePost: jest.fn<any>().mockResolvedValue(null),
    updatePost: jest.fn<any>().mockResolvedValue(null),
  })),
}));

jest.mock('../../../../services/MediaService', () => ({
  MediaService: jest.fn().mockImplementation(() => ({
    duplicate: (...args: any[]) => mockDuplicate(...args),
  })),
}));

jest.mock('../../../../routes/conversations/utils/access-control', () => ({
  canAccessConversation: (...args: any[]) => mockCanAccessConversation(...args),
}));

jest.mock('../../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn<any>().mockResolvedValue([]),
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: jest.fn<any>().mockReturnValue([]),
    resolveUsernames: jest.fn<any>().mockResolvedValue(new Map()),
    createPostMentions: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../../services/HashtagService', () => ({
  HashtagService: jest.fn().mockImplementation(() => ({
    extractHashtags: jest.fn<any>().mockReturnValue([]),
    createPostHashtags: jest.fn<any>().mockResolvedValue(undefined),
    reconcileRemovedHashtags: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: {
    shared: {
      translatePost: jest.fn<any>().mockResolvedValue(undefined),
      translateOnDemand: jest.fn<any>().mockResolvedValue(undefined),
    },
  },
}));

jest.mock('../../../../services/TrackingLinkService', () => ({
  resolveFrontendBaseUrl: jest.fn<any>().mockReturnValue('https://app.example.com'),
  TrackingLinkService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../../middleware/rate-limiter', () => ({
  createPostRouteRateLimitConfig: jest.fn<any>().mockReturnValue({}),
}));

jest.mock('../../../../utils/sanitize.js', () => ({
  SecuritySanitizer: { sanitizeText: jest.fn((t: string) => t) },
}));

// #4147 — plafond de création, fail-closed sur Redis. `incr` répond toujours
// « premier appel » : sans ce double, chaque écriture serait refusée avant
// d'atteindre le corps de publication que ce fichier vérifie.
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    getNativeClient: () => ({
      incr: async () => 1,
      pexpire: async () => 1,
      pttl: async () => -1,
    }),
  }),
}));

const mockRecordActivity = jest.fn<any>().mockResolvedValue(undefined);
const mockRecordGameSignal = jest.fn<any>().mockResolvedValue(undefined);
jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({
    recordActivity: (...args: any[]) => mockRecordActivity(...args),
    recordGameSignal: (...args: any[]) => mockRecordGameSignal(...args),
  })),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerCoreRoutes } from '../../../../routes/posts/core';
import { openHistoryPrisma } from '../../../helpers/open-history-reader';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';
const ATTACHMENT_ID = '507f1f77bcf86cd799439047';

const PUBLISHED_ROW = {
  id: '507f1f77bcf86cd799439033',
  authorId: USER_ID,
  type: 'POST',
  visibility: 'PUBLIC',
  visibilityUserIds: [],
  content: 'Bonjour tout le monde',
  originalLanguage: 'fr',
  createdAt: '2026-09-07T10:00:00.000Z',
} as const;

const storyRow = () => ({ ...PUBLISHED_ROW, id: `${PUBLISHED_ROW.id}-STORY`, type: 'STORY', visibility: 'FRIENDS' });
const reelRow = () => ({ ...PUBLISHED_ROW, id: `${PUBLISHED_ROW.id}-REEL`, type: 'REEL' });

const ATTACHMENT_ROW = {
  id: ATTACHMENT_ID,
  messageId: '507f1f77bcf86cd799439041',
  mimeType: 'image/jpeg',
  fileUrl: 'https://gate.meeshy.me/api/v1/attachments/file/2026/09/u1/photo.jpg',
  thumbnailUrl: null,
  originalName: 'photo.jpg',
  width: 1200,
  height: 900,
  duration: null,
  codec: null,
  thumbHash: 'abc',
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  message: {
    conversationId: 'conv-1',
    conversation: { identifier: 'conv-1' },
    messageType: 'image',
    isViewOnce: false,
    isBlurred: false,
    isEncrypted: false,
    effectFlags: 0,
    expiresAt: null, ephemeralDuration: null, attachments: [{ isViewOnce: false, isBlurred: false, effectFlags: 0 }],
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
  },
};

const DUPLICATED = {
  fileUrl: 'https://gate.meeshy.me/api/v1/attachments/file/2026/09/u2/copie.jpg',
  filePath: '2026/09/u2/copie.jpg',
  fileName: 'copie.jpg',
  fileSize: 4242,
  mimeType: 'image/jpeg',
};

// ─── Harness ──────────────────────────────────────────────────────────────────

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  const prisma = {
    ...openHistoryPrisma(),
    messageAttachment: { findUnique: jest.fn<any>().mockResolvedValue(ATTACHMENT_ROW) },
    postMedia: { create: jest.fn<any>().mockResolvedValue({ id: 'pm-1' }) },
    postMention: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;

  app.decorate('notificationService', {
    createPostMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
    createFriendContentNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
  } as any);
  app.decorate('socialEvents', {
    broadcastPostCreated: jest.fn<any>().mockResolvedValue(undefined),
    broadcastStoryCreated: jest.fn<any>().mockResolvedValue(undefined),
    broadcastStatusCreated: jest.fn<any>().mockResolvedValue(undefined),
  } as any);

  const requiredAuth = async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      registeredUser: { emailVerifiedAt: new Date(), id: USER_ID, role: 'USER', username: 'bob' },
    };
  };

  registerCoreRoutes(app, prisma, requiredAuth);
  await app.ready();
  return app;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Les opérations créditées à l'auteur, dans l'ordre — les options se vérifient à part. */
const creditedKeys = (): string[] =>
  mockRecordActivity.mock.calls.filter((call) => call[0] === USER_ID).map((call) => call[1] as string);

const creditOptions = (key: string): unknown =>
  mockRecordActivity.mock.calls.find((call) => call[0] === USER_ID && call[1] === key)?.[2];

beforeEach(() => {
  mockCreatePost.mockReset().mockResolvedValue(PUBLISHED_ROW);
  mockDuplicate.mockReset().mockResolvedValue(DUPLICATED);
  mockCanAccessConversation.mockReset().mockResolvedValue(true);
  mockRecordActivity.mockClear();
});

describe('POST /posts — axe d\'engagement « content.story » (#5534)', () => {
  it('crédite content.story quand la ligne ÉCRITE est une STORY', async () => {
    mockCreatePost.mockResolvedValue(storyRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'STORY', content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.story');

    await app.close();
  });

  it('ne crédite PAS content.story pour un POST ordinaire', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.story');

    await app.close();
  });

  it('suit le type ÉCRIT, pas le type DEMANDÉ — une STORY dégradée en POST ne crédite pas', async () => {
    // `PostService.createPost` peut dégrader un REEL non qualifiant en POST ;
    // même discipline testée ici côté STORY, sur la foi du doc-comment de
    // `runPublicationEffects` : « la diffusion suit l'intention, l'éventail
    // d'amis suit ce qui est en base » — l'axe d'engagement suit la base.
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW); // écrit comme POST
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'STORY', content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.story');

    await app.close();
  });
});

describe('POST /posts/from-attachment — axe d\'engagement « content.story » (#5534)', () => {
  it('crédite content.story quand la pièce jointe est publiée en STORY', async () => {
    mockCreatePost.mockResolvedValue(storyRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID, target: 'STORY' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.story');

    await app.close();
  });

  it('ne crédite pas content.story pour une pièce jointe publiée en POST', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.story');

    await app.close();
  });
});

describe('POST /posts — axe d\'engagement « content.reel » (#5535)', () => {
  it('crédite content.reel quand la ligne ÉCRITE est un REEL', async () => {
    mockCreatePost.mockResolvedValue(reelRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'REEL', content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.reel');
    expect(creditedKeys()).not.toContain('content.story');

    await app.close();
  });

  it('ne crédite PAS content.reel pour un POST ordinaire', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.reel');

    await app.close();
  });

  it('suit le type ÉCRIT, pas le type DEMANDÉ — un REEL dégradé en POST ne crédite pas', async () => {
    // `PostService.createPost` dégrade un REEL non qualifiant en POST
    // (2026-08-02) : la ligne ÉCRITE fait foi, pas la requête.
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW); // écrit comme POST
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'REEL', content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.reel');

    await app.close();
  });

  it('un REEL demandé compte pour son défi, même écrit en POST : l’intention « réel » (#9635)', async () => {
    mockRecordGameSignal.mockClear();
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW); // écrit comme POST
    const app = await buildApp();

    await app.inject({ method: 'POST', url: '/posts', payload: { type: 'REEL', content: 'Bonjour tout le monde' } });
    await settle();

    expect(mockRecordGameSignal).toHaveBeenCalledWith(USER_ID, 'reel-published', { key: PUBLISHED_ROW.id });
    await app.close();
  });

  it('un POST demandé ne porte aucune intention « réel » (#9635)', async () => {
    mockRecordGameSignal.mockClear();
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW);
    const app = await buildApp();

    await app.inject({ method: 'POST', url: '/posts', payload: { type: 'POST', content: 'Bonjour tout le monde' } });
    await settle();

    expect(mockRecordGameSignal).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('POST /posts/from-attachment — axe d\'engagement « content.reel » (#5535)', () => {
  it('crédite content.reel quand la pièce jointe est publiée en REEL', async () => {
    mockCreatePost.mockResolvedValue(reelRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID, target: 'REEL' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.reel');

    await app.close();
  });

  it('ne crédite pas content.reel pour une pièce jointe publiée en POST', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.reel');

    await app.close();
  });
});

/**
 * Axes d'engagement « montage in-app » (#5542) et « publication simple
 * directe » (#5543, sous-issues de #3695) — mutuellement exclusifs sur la
 * même publication, décidés par le seul signal DÉCLARÉ par le client
 * (`editedInApp`) : rien côté serveur ne distingue un média retouché d'un
 * média publié tel quel. Orthogonaux au type écrit (POST/STORY/REEL) et à
 * `content.*` ci-dessus, sauf pour l'exclusion du brouillon (visibilité
 * PRIVATE) et de STATUS, absents du modèle § 2.
 */
describe('POST /posts — axes d\'engagement « tool.in_app_edit » / « tool.direct_publish » (#5542, #5543)', () => {
  it('crédite tool.in_app_edit quand editedInApp est true', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde', editedInApp: true },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('tool.in_app_edit');
    expect(creditedKeys()).not.toContain('tool.direct_publish');

    await app.close();
  });

  it('crédite tool.direct_publish quand editedInApp est absent', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('tool.direct_publish');
    expect(creditedKeys()).not.toContain('tool.in_app_edit');

    await app.close();
  });

  it('crédite tool.direct_publish quand editedInApp est explicitement false', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde', editedInApp: false },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('tool.direct_publish');

    await app.close();
  });

  it('crédite le bon axe outil pour une STORY montée (orthogonal à content.story)', async () => {
    mockCreatePost.mockResolvedValue(storyRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'STORY', content: 'Bonjour tout le monde', editedInApp: true },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.story');
    expect(creditedKeys()).toContain('tool.in_app_edit');

    await app.close();
  });

  it('ne crédite ni l\'un ni l\'autre pour un brouillon (visibilité PRIVATE)', async () => {
    mockCreatePost.mockResolvedValue({ ...PUBLISHED_ROW, visibility: 'PRIVATE' });
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Brouillon', visibility: 'PRIVATE', editedInApp: true },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('tool.in_app_edit');
    expect(creditedKeys()).not.toContain('tool.direct_publish');

    await app.close();
  });
});

describe('POST /posts/from-attachment — axes d\'engagement « tool.in_app_edit » / « tool.direct_publish » (#5542, #5543)', () => {
  it('crédite tool.in_app_edit quand editedInApp est true', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID, editedInApp: true },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('tool.in_app_edit');
    expect(creditedKeys()).not.toContain('tool.direct_publish');

    await app.close();
  });

  it('crédite tool.direct_publish quand editedInApp est absent', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('tool.direct_publish');
    expect(creditedKeys()).not.toContain('tool.in_app_edit');

    await app.close();
  });
});

describe('POST /posts — axe d\'engagement « content.post » (#5533)', () => {
  it('crédite content.post pour un POST publié (visibilité non PRIVATE)', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.post');

    await app.close();
  });

  it('ne crédite PAS content.post pour un brouillon (visibilité PRIVATE)', async () => {
    mockCreatePost.mockResolvedValue({ ...PUBLISHED_ROW, visibility: 'PRIVATE' });
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { content: 'Brouillon', visibility: 'PRIVATE' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.post');

    await app.close();
  });

  it('ne crédite PAS content.post pour une STORY', async () => {
    mockCreatePost.mockResolvedValue(storyRow());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts',
      payload: { type: 'STORY', content: 'Bonjour tout le monde' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.post');

    await app.close();
  });
});

describe('POST /posts/from-attachment — axe d\'engagement « content.post » (#5533)', () => {
  it('crédite content.post pour une pièce jointe publiée en POST', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).toContain('content.post');

    await app.close();
  });

  it('ne crédite pas content.post pour un brouillon (visibilité PRIVATE)', async () => {
    mockCreatePost.mockResolvedValue({ ...PUBLISHED_ROW, visibility: 'PRIVATE' });
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST', url: '/posts/from-attachment',
      payload: { attachmentId: ATTACHMENT_ID, visibility: 'PRIVATE' },
    });
    await settle();

    expect(res.statusCode).toBe(201);
    expect(creditedKeys()).not.toContain('content.post');

    await app.close();
  });
});

/**
 * Le barème (#8959) : chaque crédit de publication porte sa CIBLE (le post —
 * unicité d'un contenu lourd, reprise à la suppression) et, pour POST et
 * STORY, la variante de sa visibilité. STATUS crédite `content.status`.
 */
describe('POST /posts — cible et variante du barème (#8959)', () => {
  const publish = async (row: Record<string, unknown>, payload: Record<string, unknown>) => {
    mockCreatePost.mockResolvedValue(row);
    const app = await buildApp();
    const res = await app.inject({ method: 'POST', url: '/posts', payload });
    await settle();
    await app.close();
    return res;
  };

  it.each([
    ['PUBLIC', 'public'],
    ['COMMUNITY', 'community'],
    ['FRIENDS', 'friends'],
    ['EXCEPT', 'other'],
    ['ONLY', 'other'],
  ])('un POST %s crédite content.post avec la variante « %s » et sa cible', async (visibility, variant) => {
    const res = await publish({ ...PUBLISHED_ROW, visibility }, { content: 'Bonjour' });

    expect(res.statusCode).toBe(201);
    expect(creditOptions('content.post')).toEqual({ postId: PUBLISHED_ROW.id, targetId: PUBLISHED_ROW.id, variant, receipt: `post:${PUBLISHED_ROW.id}` });
  });

  it('une STORY crédite content.story avec la variante de sa visibilité et sa cible', async () => {
    const row = storyRow();
    await publish(row, { type: 'STORY', content: 'Bonjour' });

    expect(creditOptions('content.story')).toEqual({ postId: row.id, targetId: row.id, variant: 'friends', receipt: `post:${row.id}` });
  });

  it.each([
    ['PUBLIC', 'public'],
    ['COMMUNITY', 'community'],
    ['FRIENDS', 'friends'],
    ['EXCEPT', 'other'],
    [undefined, 'friends'],
  ])('un REEL %s crédite content.reel avec la variante « %s » de sa visibilité écrite (#9667)', async (visibility, variant) => {
    const row = { ...reelRow(), visibility };
    await publish(row, { type: 'REEL', content: 'Bonjour', visibility: 'PUBLIC' });

    expect(creditOptions('content.reel')).toEqual({ postId: row.id, targetId: row.id, variant, receipt: `post:${row.id}` });
  });

  it('les axes outil portent la cible de la publication', async () => {
    await publish(PUBLISHED_ROW, { content: 'Bonjour', editedInApp: true });

    expect(creditOptions('tool.in_app_edit')).toEqual({ postId: PUBLISHED_ROW.id, targetId: PUBLISHED_ROW.id, receipt: `post:${PUBLISHED_ROW.id}` });
  });

  it.each([
    ['PUBLIC', 'public'],
    ['COMMUNITY', 'community'],
    ['FRIENDS', 'friends'],
    ['ONLY', 'other'],
  ])('un STATUS %s crédite content.status avec la variante « %s », et aucun axe outil (#9667)', async (visibility, variant) => {
    const row = { ...PUBLISHED_ROW, id: `${PUBLISHED_ROW.id}-STATUS`, type: 'STATUS', visibility };
    await publish(row, { type: 'STATUS', content: 'Bonjour', moodEmoji: '😀' });

    expect(creditedKeys()).toEqual(['content.status']);
    expect(creditOptions('content.status')).toEqual({ postId: row.id, targetId: row.id, variant, receipt: `post:${row.id}` });
  });

  /**
   * Les deux crédits d'une publication nomment le MÊME post (#9569). Lancés
   * ensemble, leurs annonces `engagement:post-updated` pouvaient se croiser et
   * laisser au client la valeur d'avant le second. L'un après l'autre, la
   * dernière annonce porte le total.
   */
  it('l’axe outil ne part qu’une fois le contenu crédité — les deux crédits d’un post s’enchaînent', async () => {
    let finishContent: () => void = () => undefined;
    mockRecordActivity.mockImplementation((_userId: string, key: string) =>
      key === 'content.post' ? new Promise<void>((resolve) => { finishContent = resolve; }) : Promise.resolve(),
    );
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW);
    const app = await buildApp();

    const res = await app.inject({ method: 'POST', url: '/posts', payload: { content: 'Bonjour' } });
    await settle();
    const beforeContentSettles = creditedKeys();
    finishContent();
    await settle();
    const afterContentSettles = creditedKeys();
    await app.close();
    mockRecordActivity.mockReset().mockResolvedValue(undefined);

    expect(res.statusCode).toBe(201);
    expect(beforeContentSettles).toEqual(['content.post']);
    expect(afterContentSettles).toEqual(['content.post', 'tool.direct_publish']);
  });

  it('un crédit de contenu en échec n’empêche pas l’axe outil', async () => {
    mockRecordActivity.mockImplementation((_userId: string, key: string) =>
      key === 'content.post' ? Promise.reject(new Error('mongo down')) : Promise.resolve(),
    );
    mockCreatePost.mockResolvedValue(PUBLISHED_ROW);
    const app = await buildApp();

    const res = await app.inject({ method: 'POST', url: '/posts', payload: { content: 'Bonjour' } });
    await settle();
    const keys = creditedKeys();
    await app.close();
    mockRecordActivity.mockReset().mockResolvedValue(undefined);

    expect(res.statusCode).toBe(201);
    expect(keys).toEqual(['content.post', 'tool.direct_publish']);
  });

  it('un STATUS brouillon (PRIVATE) ne crédite rien', async () => {
    const row = { ...PUBLISHED_ROW, type: 'STATUS', visibility: 'PRIVATE' };
    await publish(row, { type: 'STATUS', content: 'Bonjour', moodEmoji: '😀', visibility: 'PRIVATE' });

    expect(creditedKeys()).toEqual([]);
  });
});
