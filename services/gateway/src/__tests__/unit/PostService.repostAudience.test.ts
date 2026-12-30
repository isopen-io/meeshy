/**
 * @jest-environment node
 *
 * Loi d'audience de la republication sur le chemin de CRÉATION.
 *
 * `POST /posts` accepte `repostOfId` — le commentaire du schéma le dit
 * explicitement : « for StoryComposer publishing a repost via POST /posts ».
 * Ce chemin ne validait AUCUNE audience : il chargeait la source en ne
 * sélectionnant que `id`, `repostOfId`, `originalRepostOfId`. Un client pouvait
 * donc publier `{ repostOfId: <story PRIVATE>, visibility: 'PUBLIC' }` et
 * contourner intégralement la barrière de `repostPost`.
 *
 * La faille précède le lot « republication de story » (2026-08-19) : le chemin
 * n'avait simplement aucun appelant côté app. Brancher le composeur de repost
 * le rend vivant, donc la loi doit s'y appliquer aussi — la sécurité ne peut
 * pas dépendre de l'endpoint choisi par le client.
 *
 * La loi elle-même vit dans `@meeshy/shared/utils/repost-audience` et porte
 * ses propres témoins (dont la démonstration que les six audiences ne forment
 * pas un ordre total).
 *
 * Prisma est entièrement mocké — même harnais que `PostService.test.ts`.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PostService } from '../../services/PostService';
import { MediaService } from '../../services/MediaService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostVisibility } from '@meeshy/shared/prisma/client';

jest.mock('../../services/posts/PostAudioService', () => ({
  PostAudioService: {
    shared: { processPostAudio: jest.fn().mockReturnValue(Promise.resolve()) },
    init: jest.fn(),
  },
}));

function createMockPrisma() {
  const prisma = {
    post: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    postMedia: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    postView: { deleteMany: jest.fn() },
    postReaction: { deleteMany: jest.fn() },
    postImpression: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => Promise<unknown>)(prisma)
      : Promise.all(arg as ReadonlyArray<Promise<unknown>>),
  );
  return prisma;
}

function makeSource(overrides: Record<string, unknown> = {}) {
  return {
    id: 'source-1',
    authorId: 'user-1',
    type: 'STORY',
    visibility: 'PUBLIC',
    visibilityUserIds: [],
    content: null,
    metadata: null,
    repostOfId: null,
    originalRepostOfId: null,
    originalLanguage: 'fr',
    deletedAt: null,
    media: [],
    ...overrides,
  };
}

describe('createPost — loi d\'audience de la republication', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: PostService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = createMockPrisma();
    prisma.postMedia.findMany.mockResolvedValue([]);
    prisma.post.create.mockResolvedValue(makeSource({ id: 'repost-1' }));
    service = new PostService(prisma as unknown as PrismaClient, new MediaService());
  });

  it('refuses publishing a PRIVATE source as PUBLIC — la faille que ce lot ferme', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'PRIVATE' }));

    const err: any = await service
      .createPost(
        { visibility: PostVisibility.PUBLIC, repostOfId: 'source-1', content: 'hop' },
        'user-2',
      )
      .catch((e) => e);

    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('REPOST_AUDIENCE_WIDENING');
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('refuses a lateral move between incomparable audiences — FRIENDS source published COMMUNITY', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'FRIENDS' }));

    const err: any = await service
      .createPost(
        { visibility: PostVisibility.COMMUNITY, repostOfId: 'source-1', content: 'hop' },
        'user-2',
      )
      .catch((e) => e);

    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('REPOST_AUDIENCE_WIDENING');
  });

  it('accepts republishing a FRIENDS source as FRIENDS — le cas nominal', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'FRIENDS' }));

    await service.createPost(
      { visibility: PostVisibility.FRIENDS, repostOfId: 'source-1', content: 'hop' },
      'user-2',
    );

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ visibility: 'FRIENDS', repostOfId: 'source-1' }),
      }),
    );
  });

  it('accepts a narrowing — FRIENDS source published PRIVATE', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'FRIENDS' }));

    await service.createPost(
      { visibility: PostVisibility.PRIVATE, repostOfId: 'source-1', content: 'hop' },
      'user-2',
    );

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ visibility: 'PRIVATE' }) }),
    );
  });

  it('leaves a PUBLIC source free to publish at any audience', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'PUBLIC' }));

    await service.createPost(
      { visibility: PostVisibility.FRIENDS, repostOfId: 'source-1', content: 'hop' },
      'user-2',
    );

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ visibility: 'FRIENDS' }) }),
    );
  });

  it.each(['ACQUAINTANCES', 'CLOSE', 'BLOOD', 'PRIVATE'])(
    'RG-18 — un contenu Connaissances se repartage en %s, jamais plus large',
    async (requested) => {
      prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'ACQUAINTANCES' }));

      await service.createPost({ visibility: requested as never, repostOfId: 'source-1', content: 'hop' }, 'user-2');

      expect(prisma.post.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ visibility: requested }) }),
      );
    },
  );

  it('RG-18 — un contenu Connaissances ne se repartage pas en Amis, qui admet les contacts de message direct', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'ACQUAINTANCES' }));

    const err: any = await service
      .createPost({ visibility: 'FRIENDS', repostOfId: 'source-1', content: 'hop' }, 'user-2')
      .catch((e) => e);

    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('REPOST_AUDIENCE_WIDENING');
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it.each(['PUBLIC', 'COMMUNITY', 'EXCEPT'])('RG-18 — un contenu Proches ne se repartage pas en %s', async (requested) => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'CLOSE' }));

    const err: any = await service
      .createPost({ visibility: requested as never, visibilityUserIds: ['507f1f77bcf86cd799439011'], repostOfId: 'source-1', content: 'hop' }, 'user-2')
      .catch((e) => e);

    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('REPOST_AUDIENCE_WIDENING');
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it.each(['BLOOD', 'CLOSE', 'PRIVATE', 'PUBLIC'])(
    'RG-18 — un contenu Sang n\'est jamais repartageable, pas même en %s',
    async (requested) => {
      prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'BLOOD' }));

      const err: any = await service
        .createPost({ visibility: requested as never, repostOfId: 'source-1', content: 'hop' }, 'user-2')
        .catch((e) => e);

      expect(err.statusCode).toBe(403);
      expect(err.code).toBe('REPOST_AUDIENCE_WIDENING');
      expect(prisma.post.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['PUBLIC', ['stale'], 'EXCEPT', ['mine'], ['mine']],
    ['PUBLIC', ['stale'], 'ONLY', ['mine'], ['mine']],
    ['PUBLIC', ['stale'], 'ONLY', undefined, []],
    ['EXCEPT', ['theirs'], 'EXCEPT', ['mine'], ['theirs', 'mine']],
    ['EXCEPT', ['theirs'], 'EXCEPT', undefined, ['theirs']],
    ['ONLY', ['theirs'], 'ONLY', ['mine'], ['theirs']],
  ])('#7422 — source %s (%j) republiée en %s avec %j : la liste écrite est %j', async (source, sourceList, requested, mine, written) => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: source, visibilityUserIds: sourceList }));

    await service.createPost({ visibility: requested as never, visibilityUserIds: mine, repostOfId: 'source-1', content: 'hop' }, 'user-2');

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ visibility: requested, visibilityUserIds: written }) }),
    );
  });

  it('#7422 — SA propre source ONLY republiée à moins de monde : la liste demandée est écrite', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ authorId: 'user-2', visibility: 'ONLY', visibilityUserIds: ['x', 'y'] }));

    await service.createPost({ visibility: 'ONLY', visibilityUserIds: ['x'], repostOfId: 'source-1', content: 'hop' }, 'user-2');

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ visibilityUserIds: ['x'] }) }),
    );
  });

  // Republier SA republication : la source est « à soi », ses choisis sont ceux
  // d'un autre. Chaque marque d'une republication, seule, doit le dire.
  it.each([
    ['repostOfId', { repostOfId: 'alice-1' }],
    ['originalRepostOfId', { originalRepostOfId: 'alice-1' }],
    ['snapshotAuthorId', { snapshotAuthorId: 'alice' }],
  ])('#7422 — republier SA republication ONLY (%s) ne dit pas qui l’autre a choisi', async (_marque, mark) => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ authorId: 'user-2', snapshotAuthorId: null, visibility: 'ONLY', visibilityUserIds: ['carole', 'david'], ...mark }));

    for (const named of ['carole', 'zoe']) {
      await service.createPost({ visibility: 'ONLY', visibilityUserIds: [named], repostOfId: 'source-1', content: 'hop' }, 'user-2');
    }

    const lists = prisma.post.create.mock.calls.map(([args]) => (args as { data: { visibilityUserIds: string[] } }).data.visibilityUserIds);
    expect(lists).toEqual([['carole', 'david'], ['carole', 'david']]);
  });

  it.each([
    ['par le composeur', (s: PostService) => s.createPost({ visibility: 'FRIENDS', repostOfId: 'source-1', content: 'hop' }, 'user-2')],
    ['par le geste', (s: PostService) => s.repostPost('source-1', 'user-2', {})],
  ])('#7422 — republier %s SA republication encore sans trace remonte à l’auteur d’origine', async (_porte, republish) => {
    prisma.post.findFirst.mockImplementation(async (args: { where: { id: string } }) => args.where.id === 'alice-1'
      ? { authorId: 'alice', snapshotAuthorId: null }
      : makeSource({ authorId: 'user-2', snapshotAuthorId: null, visibility: 'FRIENDS', repostOfId: 'alice-1', originalRepostOfId: 'alice-1' }));

    await republish(service);

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ snapshotAuthorId: 'alice' }) }),
    );
  });

  it.each([
    ['STORY', { authorId: 'user-1', snapshotAuthorId: null }, 'user-1'],
    ['STATUS', { authorId: 'user-1', snapshotAuthorId: null }, 'user-1'],
    ['STORY', { authorId: 'user-1', snapshotAuthorId: 'user-0' }, 'user-0'],
  ])('#7422 — republier une source %s %j par le composeur garde l’auteur d’origine', async (type, source, origin) => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ type, visibility: 'FRIENDS', ...source }));

    await service.createPost({ visibility: 'FRIENDS', repostOfId: 'source-1', content: 'hop' }, 'user-2');

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ snapshotAuthorId: origin }) }),
    );
  });

  it('#7422 — citer une source durable n’est pas une copie : aucun auteur d’origine écrit', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ type: 'POST', visibility: 'PUBLIC' }));

    await service.createPost({ visibility: 'PUBLIC', repostOfId: 'source-1', content: 'hop' }, 'user-2');

    expect((prisma.post.create.mock.calls[0]?.[0] as { data: object }).data).not.toHaveProperty('snapshotAuthorId');
  });

  it('#7422 — source PUBLIC republiée en EXCEPT sans exclusion : refusée, par les deux portes', async () => {
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'PUBLIC', visibilityUserIds: ['stale'] }));

    await expect(service.createPost({ visibility: 'EXCEPT', repostOfId: 'source-1', content: 'hop' }, 'user-2'))
      .rejects.toMatchObject({ statusCode: 403, code: 'REPOST_AUDIENCE_WIDENING' });
    await expect(service.repostPost('source-1', 'user-2', { visibility: 'EXCEPT' }))
      .rejects.toMatchObject({ statusCode: 403, code: 'REPOST_AUDIENCE_WIDENING' });
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('leaves an ordinary creation (no repostOfId) untouched by the law', async () => {
    await service.createPost(
      { visibility: PostVisibility.PUBLIC, content: 'un post normal' },
      'user-2',
    );

    // Aucune lecture de source : la loi ne s'invite pas sur le chemin nominal.
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
    expect(prisma.post.create).toHaveBeenCalled();
  });
});

describe('createPost — une republication reste dans la communauté de sa source (#16892)', () => {
  const X = '64b000000000000000000001';
  const Y = '64b000000000000000000002';

  const setup = () => {
    const prisma = createMockPrisma();
    prisma.postMedia.findMany.mockResolvedValue([]);
    prisma.post.create.mockResolvedValue(makeSource({ id: 'repost-1' }));
    prisma.post.findFirst.mockResolvedValue(makeSource({ visibility: 'COMMUNITY', communityId: X }));
    return { prisma, service: new PostService(prisma as unknown as PrismaClient, new MediaService()) };
  };

  it('hérite de la communauté de la source quand le client n’en nomme aucune', async () => {
    const { prisma, service } = setup();
    await service.createPost({ visibility: PostVisibility.COMMUNITY, repostOfId: 'source-1', content: 'hop' }, 'user-2');
    const created = (prisma.post.create.mock.calls[0] as unknown as [{ data: { communityId?: string } }])[0];
    expect(created.data.communityId).toBe(X);
  });

  it('refuse de la poser dans une autre communauté', async () => {
    const { prisma, service } = setup();
    const err: any = await service
      .createPost({ visibility: PostVisibility.COMMUNITY, repostOfId: 'source-1', content: 'hop', communityId: Y }, 'user-2')
      .catch((e) => e);
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('REPOST_COMMUNITY_MISMATCH');
    expect(prisma.post.create).not.toHaveBeenCalled();
  });
});

