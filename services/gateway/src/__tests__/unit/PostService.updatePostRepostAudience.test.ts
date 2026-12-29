/**
 * @jest-environment node
 *
 * #7422 — la porte d'ÉDITION applique la loi d'audience des republications,
 * comme les deux portes de création (`createPost`, `repostPost`) : même
 * audience ou plus restreinte, jamais plus large, et la liste `EXCEPT`/`ONLY`
 * ne dépasse jamais celle de la SOURCE immédiate : le client peut resserrer, pas élargir.
 *
 * `findFirst` est dispatché par id : la première lecture charge la
 * republication éditée, la seconde (quand elle a lieu) sa source.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { PostService } from '../../services/PostService';
import { MediaService } from '../../services/MediaService';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { createMockPrisma, makePost, createMockPostReactionService } from './post-service-mocks';

jest.mock('../../services/posts/PostAudioService', () => ({
  PostAudioService: {
    shared: { processPostAudio: jest.fn().mockReturnValue(Promise.resolve()) },
    init: jest.fn(),
  },
}));

const AUTHOR = 'user-reposter';
const REPST_ID = 'repost-1';
const SOURCE_ID = 'source-1';

const repostRow = (overrides: Record<string, unknown> = {}) => makePost({
  id: REPST_ID, authorId: AUTHOR, type: 'POST', visibility: 'FRIENDS',
  visibilityUserIds: [], repostOfId: SOURCE_ID, originalRepostOfId: null,
  snapshotAuthorId: null, media: [], content: 'repost', metadata: null,
  originalLanguage: 'fr', storyEffects: null, deletedAt: null,
  ...overrides,
});

const sourceRow = (overrides: Record<string, unknown> = {}) => makePost({
  id: SOURCE_ID, authorId: 'user-source', type: 'POST', visibility: 'FRIENDS',
  visibilityUserIds: [], repostOfId: null, originalRepostOfId: null,
  snapshotAuthorId: null, media: [], content: 'source', metadata: null,
  originalLanguage: 'fr', storyEffects: null, deletedAt: null,
  ...overrides,
});

describe('updatePost — loi d’audience d’une republication (#7422)', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let service: PostService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = createMockPrisma();
    service = new PostService(prisma, new MediaService(), undefined, createMockPostReactionService());
  });

  /** Republication et source en base ; `source: null` = source absente. */
  function arrange(opts: { repost?: Record<string, unknown>; source?: Record<string, unknown> | null } = {}) {
    const repost = repostRow(opts.repost ?? {});
    const source = opts.source === null ? null : sourceRow(opts.source ?? {});
    prisma.post.findFirst.mockImplementation(async (args: { where?: { id?: string } }) => {
      if (args?.where?.id === REPST_ID) return repost;
      if (args?.where?.id === SOURCE_ID) return source;
      return null;
    });
    prisma.post.update.mockImplementation(async (args: { data: Record<string, unknown> }) => ({ ...repost, ...args.data }));
    return { repost, source };
  }

  async function expectWidening(request: Parameters<PostService['updatePost']>[2]) {
    await expect(service.updatePost(REPST_ID, AUTHOR, request))
      .rejects.toMatchObject({ statusCode: 403, code: 'REPOST_AUDIENCE_WIDENING' });
    expect(prisma.post.update).not.toHaveBeenCalled();
  }

  function writtenData() {
    const calls = prisma.post.update.mock.calls as unknown as Array<[{ data: Record<string, unknown> }]>;
    return calls.at(-1)?.[0].data;
  }

  it('refuse FRIENDS → PUBLIC, la ligne inchangée', async () => {
    arrange();
    await expectWidening({ visibility: PostVisibility.PUBLIC });
  });

  it('refuse le latéral FRIENDS → COMMUNITY (audiences incomparables)', async () => {
    arrange();
    await expectWidening({ visibility: PostVisibility.COMMUNITY });
  });

  it('refuse le latéral COMMUNITY → FRIENDS', async () => {
    arrange({ repost: { visibility: 'COMMUNITY' }, source: { visibility: 'COMMUNITY' } });
    await expectWidening({ visibility: PostVisibility.FRIENDS });
  });

  it('refuse un cercle plus large : FRIENDS → ACQUAINTANCES', async () => {
    arrange();
    await expectWidening({ visibility: PostVisibility.ACQUAINTANCES });
  });

  it('accepte un cercle plus étroit : FRIENDS → CLOSE', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.CLOSE });
    expect(writtenData()).toMatchObject({ visibility: 'CLOSE' });
  });

  it('accepte le rétrécissement FRIENDS → PRIVATE', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PRIVATE });
    expect(writtenData()).toMatchObject({ visibility: 'PRIVATE' });
  });

  it('accepte la même audience : FRIENDS → FRIENDS', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.FRIENDS });
    expect(writtenData()).toMatchObject({ visibility: 'FRIENDS' });
  });

  it('laisse une source PUBLIC libre : PUBLIC → FRIENDS', async () => {
    arrange({ repost: { visibility: 'PUBLIC' }, source: { visibility: 'PUBLIC' } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.FRIENDS });
    expect(writtenData()).toMatchObject({ visibility: 'FRIENDS' });
  });

  it('ONLY demandée : la liste écrite est celle de la source, pas celle du client', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['repost-own'] },
      source: { visibility: 'ONLY', visibilityUserIds: ['source-only-1', 'source-only-2'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.ONLY, visibilityUserIds: ['client-1'] });
    expect(writtenData()).toMatchObject({
      visibility: 'ONLY',
      visibilityUserIds: ['source-only-1', 'source-only-2'],
    });
  });

  it('ONLY demandée sans liste : la liste de la source est écrite quand même', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['repost-own'] },
      source: { visibility: 'ONLY', visibilityUserIds: ['source-only-1'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.ONLY });
    expect(writtenData()).toMatchObject({ visibility: 'ONLY', visibilityUserIds: ['source-only-1'] });
  });

  it('ONLY conservée, seule la liste envoyée : la liste reste celle de la source', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['repost-own'] },
      source: { visibility: 'ONLY', visibilityUserIds: ['source-only-1', 'source-only-2'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: ['client-1'] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['source-only-1', 'source-only-2'] });
  });

  it('EXCEPT demandée : les exclusions de la source ET celles du client', async () => {
    arrange({
      repost: { visibility: 'EXCEPT', visibilityUserIds: ['repost-own'] },
      source: { visibility: 'EXCEPT', visibilityUserIds: ['except-source'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.EXCEPT, visibilityUserIds: ['client-1', 'client-2'] });
    expect(writtenData()).toMatchObject({ visibility: 'EXCEPT', visibilityUserIds: ['except-source', 'client-1', 'client-2'] });
  });

  it('EXCEPT conservée, seule la liste envoyée : elle s’ajoute à celle de la source', async () => {
    arrange({
      repost: { visibility: 'EXCEPT', visibilityUserIds: ['repost-own'] },
      source: { visibility: 'EXCEPT', visibilityUserIds: ['except-source'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: ['client-1'] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['except-source', 'client-1'] });
  });

  it.each(['ONLY', 'EXCEPT'] as const)('source PUBLIC en %s : la liste du client est un resserrement, l’ancienne liste de la source ne compte pas', async (visibility) => {
    arrange({
      repost: { visibility: 'PUBLIC', visibilityUserIds: [] },
      source: { visibility: 'PUBLIC', visibilityUserIds: ['stale-source'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility, visibilityUserIds: ['client-1'] });
    expect(writtenData()).toMatchObject({ visibility, visibilityUserIds: ['client-1'] });
  });

  it('source PUBLIC, passage en EXCEPT sans aucune exclusion : refusé, jamais « tout le monde » en silence', async () => {
    arrange({ repost: { visibility: 'PUBLIC' }, source: { visibility: 'PUBLIC', visibilityUserIds: ['stale-source'] } });
    await expectWidening({ visibility: PostVisibility.EXCEPT });
  });

  it('source PUBLIC, EXCEPT vidé par une liste vide : refusé', async () => {
    arrange({ repost: { visibility: 'EXCEPT', visibilityUserIds: ['excluded-1'] }, source: { visibility: 'PUBLIC' } });
    await expectWidening({ visibilityUserIds: [] });
  });

  it('source EXCEPT sans exclusion, exclusions du republieur vidées : refusé', async () => {
    arrange({ repost: { visibility: 'EXCEPT', visibilityUserIds: ['excluded-1'] }, source: { visibility: 'EXCEPT', visibilityUserIds: [] } });
    await expectWidening({ visibilityUserIds: [] });
  });

  it('source EXCEPT, audience renvoyée sans liste : les exclusions du republieur restent', async () => {
    arrange({ repost: { visibility: 'EXCEPT', visibilityUserIds: ['mine'] }, source: { visibility: 'EXCEPT', visibilityUserIds: ['except-source'] } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.EXCEPT });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['except-source', 'mine'] });
  });

  it('source supprimée : FRIENDS est refusé', async () => {
    arrange({ source: { deletedAt: new Date('2026-12-01T00:00:00Z') } });
    await expectWidening({ visibility: PostVisibility.FRIENDS });
  });

  it('source supprimée : PRIVATE reste accepté', async () => {
    arrange({ source: { deletedAt: new Date('2026-12-01T00:00:00Z') } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PRIVATE });
    expect(writtenData()).toMatchObject({ visibility: 'PRIVATE' });
  });

  it('source absente : aucun élargissement au-delà de l’audience actuelle', async () => {
    arrange({ source: null });
    await expectWidening({ visibility: PostVisibility.PUBLIC });
  });

  it('source absente : renvoyer la même audience reste une édition ordinaire', async () => {
    arrange({ source: null });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.FRIENDS, content: 'corrigé' });
    expect(writtenData()).toMatchObject({ visibility: 'FRIENDS' });
  });

  it('source absente : PRIVATE reste accepté', async () => {
    arrange({ source: null });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PRIVATE });
    expect(writtenData()).toMatchObject({ visibility: 'PRIVATE' });
  });

  it('non-republication : PUBLIC accepté, aucune lecture de source', async () => {
    arrange({ repost: { repostOfId: null, originalRepostOfId: null, visibility: 'FRIENDS' } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PUBLIC });
    expect(writtenData()).toMatchObject({ visibility: 'PUBLIC' });
    expect(prisma.post.findFirst).toHaveBeenCalledTimes(1);
  });

  it('copie d’un autre, source balayée (détachée) : l’audience actuelle est le plafond', async () => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: 'user-source' } });
    await expectWidening({ visibility: PostVisibility.PUBLIC });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.CLOSE });
    expect(writtenData()).toMatchObject({ visibility: 'CLOSE' });
  });

  it('copie détachée ONLY : la liste du client ne remplace pas celle héritée', async () => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: 'user-source', visibility: 'ONLY', visibilityUserIds: ['source-only-1'] } });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: ['client-1'] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['source-only-1'] });
  });

  it('copie de SON propre contenu, détachée : l’auteur garde la main', async () => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: AUTHOR } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PUBLIC });
    expect(writtenData()).toMatchObject({ visibility: 'PUBLIC' });
  });

  it('EXCEPT, source passée à une autre audience, liste seule : la liste héritée ne se vide pas', async () => {
    arrange({
      repost: { visibility: 'EXCEPT', visibilityUserIds: ['excluded-1'] },
      source: { visibility: 'FRIENDS', visibilityUserIds: [] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: [] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['excluded-1'] });
  });

  it('édition sans visibility ni liste : inchangée, aucune lecture de source', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { content: 'nouveau texte' });
    expect(prisma.post.update).toHaveBeenCalledTimes(1);
    expect(prisma.post.findFirst).toHaveBeenCalledTimes(1);
  });

  it('non-auteur : FORBIDDEN avant toute lecture de source', async () => {
    arrange();
    await expect(service.updatePost(REPST_ID, 'user-intrus', { visibility: PostVisibility.PUBLIC }))
      .rejects.toThrow('FORBIDDEN');
    expect(prisma.post.update).not.toHaveBeenCalled();
    expect(prisma.post.findFirst).toHaveBeenCalledTimes(1);
  });
});
