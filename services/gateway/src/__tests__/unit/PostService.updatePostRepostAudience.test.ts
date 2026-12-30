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

// #14272 — le retrait des notifications des partants, espionné à la frontière
// du module (encore absent : `virtual`, l'échec attendu est l'appel manquant).
const mockRetractLostAudienceNotifications = jest.fn(async () => 0);
jest.mock('../../services/posts/retractLostAudienceNotifications', () => ({
  retractLostAudienceNotifications: (...args: unknown[]) => mockRetractLostAudienceNotifications(...args),
}), { virtual: true });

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

  it.each([
    ['avec l’audience', { visibility: PostVisibility.ONLY, visibilityUserIds: ['source-only-1'] }],
    ['seule', { visibilityUserIds: ['source-only-1'] }],
    ['hors de la liste', { visibilityUserIds: ['client-1'] }],
  ])('ONLY choisie par un AUTRE, liste du client %s : refusée d’une seule voix, elle ne dit pas qui y figure', async (_forme, request) => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['source-only-1', 'source-only-2'] },
      source: { visibility: 'ONLY', visibilityUserIds: ['source-only-1', 'source-only-2'] },
    });
    await expectWidening(request);
  });

  it.each([
    ['sans liste', { visibility: PostVisibility.ONLY }],
    ['avec une liste vide, la seule qu’un republieur puisse renvoyer', { visibility: PostVisibility.ONLY, visibilityUserIds: [] }],
  ])('PRIVATE → ONLY %s : les choisis de la source', async (_forme, request) => {
    arrange({
      repost: { visibility: 'PRIVATE', visibilityUserIds: [] },
      source: { visibility: 'ONLY', visibilityUserIds: ['source-only-1'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, request);
    expect(writtenData()).toMatchObject({ visibility: 'ONLY', visibilityUserIds: ['source-only-1'] });
  });

  it('ONLY de SA source : retirer une personne la retire', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
      source: { authorId: AUTHOR, visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.ONLY, visibilityUserIds: ['x'] });
    expect(writtenData()).toMatchObject({ visibility: 'ONLY', visibilityUserIds: ['x'] });
  });

  it('ONLY de SA source, resserrée puis renvoyée sans liste : la personne retirée ne revient pas', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['x'] },
      source: { authorId: AUTHOR, visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.ONLY });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['x'] });
  });

  it('ONLY de SA source : une personne de plus n’entre pas, et aucune de la liste est un refus', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
      source: { authorId: AUTHOR, visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
    });
    await expectWidening({ visibilityUserIds: ['z'] });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: ['x', 'z'] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['x'] });
  });

  // La source a pu être ONLY quand la liste en a été héritée : son audience
  // d'aujourd'hui ne prouve pas qui a choisi. Refus, jamais un succès muet.
  it('source PUBLIC d’un autre, supprimée : resserrer la liste ONLY est refusé, pas ignoré', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
      source: { visibility: 'PUBLIC', deletedAt: new Date('2026-12-01T00:00:00Z') },
    });
    await expectWidening({ visibilityUserIds: ['x'] });
  });

  it.each([
    ['repostOfId', { repostOfId: 'alice-1' }, false],
    ['originalRepostOfId', { originalRepostOfId: 'alice-1' }, false],
    ['snapshotAuthorId', { snapshotAuthorId: 'alice' }, false],
    ['repostOfId, source supprimée', { repostOfId: 'alice-1' }, true],
  ])('source ONLY qui est SA republication (%s) : le même refus, que la personne y figure ou non', async (_marque, mark, deleted) => {
    const refusals = [];
    for (const named of ['carole', 'zoe', 'david']) {
      jest.clearAllMocks();
      arrange({
        repost: { visibility: 'ONLY', visibilityUserIds: ['carole', 'david'] },
        source: { authorId: AUTHOR, visibility: 'ONLY', visibilityUserIds: ['carole', 'david'], ...mark, ...(deleted ? { deletedAt: new Date('2026-12-01T00:00:00Z') } : {}) },
      });
      const error = await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: [named] }).catch((e: unknown) => e);
      const { name, message, code, statusCode } = error as Error & { code?: string; statusCode?: number };
      refusals.push({ name, message, code, statusCode, reads: prisma.post.findFirst.mock.calls.length, writes: prisma.post.update.mock.calls.length });
    }
    expect(refusals[0]).toMatchObject({ statusCode: 403, code: 'REPOST_AUDIENCE_WIDENING', writes: 0 });
    expect(new Set(refusals.map((refusal) => JSON.stringify(refusal))).size).toBe(1);
  });

  it('racine seule encore reliée : la republication reste bornée à elle-même', async () => {
    arrange({ repost: { repostOfId: null, originalRepostOfId: 'alice-1', visibility: 'FRIENDS' } });
    await expectWidening({ visibility: PostVisibility.PUBLIC });
  });

  it('source PUBLIC, ONLY renvoyée avec une liste vide : les choisis du republieur restent', async () => {
    arrange({ repost: { visibility: 'ONLY', visibilityUserIds: ['mine'] }, source: { visibility: 'PUBLIC' } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.ONLY, visibilityUserIds: [] });
    expect(writtenData()).toMatchObject({ visibilityUserIds: ['mine'] });
  });

  it.each([
    ['republication d’une source PUBLIC', {}, 'ONLY'],
    ['publication ordinaire', { repostOfId: null }, 'ONLY'],
    ['publication ordinaire', { repostOfId: null }, 'EXCEPT'],
  ] as const)('%s passée en audience nominative sans nommer personne : liste exigée', async (_titre, repost, visibility) => {
    arrange({ repost: { visibility: 'PUBLIC', ...repost }, source: { visibility: 'PUBLIC' } });
    await expect(service.updatePost(REPST_ID, AUTHOR, { visibility, visibilityUserIds: [] }))
      .rejects.toMatchObject({ statusCode: 400, code: 'AUDIENCE_LIST_REQUIRED' });
    expect(prisma.post.update).not.toHaveBeenCalled();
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

  it('copie détachée ONLY : la liste du client ne remplace pas celle héritée, et le refus se dit', async () => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: 'user-source', visibility: 'ONLY', visibilityUserIds: ['source-only-1'] } });
    await expectWidening({ visibilityUserIds: ['client-1'] });
  });

  it('copie de SON propre contenu, détachée : l’auteur garde la main', async () => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: AUTHOR, audienceAuthorId: AUTHOR } });
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.PUBLIC });
    expect(writtenData()).toMatchObject({ visibility: 'PUBLIC' });
  });

  // L'œuvre est revenue à son auteur, l'audience non (#7422) ; sans trace de qui l'a choisie, c'est un autre.
  it.each(['user-relais', null])('copie de son œuvre sous l’audience d’un autre (%s), détachée : plafonnée', async (audienceAuthorId) => {
    arrange({ repost: { repostOfId: null, snapshotAuthorId: AUTHOR, audienceAuthorId } });
    await expectWidening({ visibility: PostVisibility.PUBLIC });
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

  // #14272 — le retrait par destinataire suit tout changement d'audience
  // (visibility OU liste), jamais une édition de texte seul.
  it('changement de visibility : le retrait par destinataire est déclenché après l’écriture', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.CLOSE });
    expect(mockRetractLostAudienceNotifications).toHaveBeenCalledTimes(1);
    const [calledPrisma, calledPostId] = mockRetractLostAudienceNotifications.mock.calls[0] ?? [];
    expect(calledPrisma).toBe(prisma);
    expect(calledPostId).toBe(REPST_ID);
  });

  it('changement de liste seule (ONLY resserrée) : le retrait par destinataire est déclenché', async () => {
    arrange({
      repost: { visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
      source: { authorId: AUTHOR, visibility: 'ONLY', visibilityUserIds: ['x', 'y'] },
    });
    await service.updatePost(REPST_ID, AUTHOR, { visibilityUserIds: ['x'] });
    expect(mockRetractLostAudienceNotifications).toHaveBeenCalledTimes(1);
    expect(mockRetractLostAudienceNotifications.mock.calls[0]?.[1]).toBe(REPST_ID);
  });

  it('même visibility renvoyée : aucun retrait', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { visibility: PostVisibility.FRIENDS });
    expect(mockRetractLostAudienceNotifications).not.toHaveBeenCalled();
  });

  it('édition de texte seul : aucun retrait', async () => {
    arrange();
    await service.updatePost(REPST_ID, AUTHOR, { content: 'nouveau texte' });
    expect(mockRetractLostAudienceNotifications).not.toHaveBeenCalled();
  });
});
