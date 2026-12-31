/**
 * #14247 — la copie permanente d'un contenu éphémère garde la trace de son
 * auteur d'origine (`Post.snapshotAuthorId`), même après que le balayage des
 * stories expirées a détaché `repostOfId` ; la garde de blocage (#14242) la lit.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { PostType } from '@meeshy/shared/prisma/client';

jest.mock('../PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn().mockReturnValue(Promise.resolve()) }, init: jest.fn() },
}));

import { PostService } from '../../PostService';
import { MediaService } from '../../MediaService';
import type { PostReactionService } from '../../PostReactionService';
import { isBlockedWithContentAuthors } from '../contentAuthorBlock';

const ACTOR = '507f1f77bcf86cd799439001';
const ORIGIN = '507f1f77bcf86cd799439002';
const REPOSTER = '507f1f77bcf86cd799439003';
const COPY = '507f1f77bcf86cd799439022';
// #14279 : S1 est de O, S2 (de R1) le cite, C copie S2.
const R1 = '507f1f77bcf86cd799439004';
const EXTRA = '507f1f77bcf86cd799439005';
const S1_ID = '507f1f77bcf86cd799439011';
const S2_ID = '507f1f77bcf86cd799439012';

const story = (over: Record<string, unknown> = {}) => ({
  id: 'story-1', authorId: ORIGIN, type: PostType.STORY, visibility: 'PUBLIC', content: 'coucou',
  deletedAt: null, expiresAt: null, media: [], repostOfId: null, originalRepostOfId: null, ...over,
});

const written = async (
  source: Record<string, unknown>,
  options: { readonly root?: Record<string, unknown>; readonly content?: string } = {},
) => {
  const prisma: any = {
    post: {
      findFirst: jest.fn(async (args: { where: { id: string } }) =>
        options.root !== undefined && args.where.id === options.root.id ? options.root : source),
      create: jest.fn(async () => ({ id: 'repost-1', media: [] })),
      update: jest.fn(async () => ({})),
    },
    postMedia: { findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 0 })) },
  };
  prisma.$transaction = jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg)));
  const service = new PostService(prisma, new MediaService(), undefined, { addReaction: jest.fn(), removeReaction: jest.fn() } as unknown as PostReactionService);
  await service.repostPost(source.id as string, REPOSTER, { targetType: PostType.POST, ...(options.content !== undefined ? { content: options.content } : {}) });
  return (prisma.post.create.mock.calls[0]?.[0] as { data: Record<string, unknown> } | undefined)?.data;
};

describe('la copie d’un contenu éphémère garde son auteur d’origine (#14247)', () => {
  it('republier une story en post permanent écrit l’auteur de la story', async () => {
    expect((await written(story()))?.snapshotAuthorId).toBe(ORIGIN);
  });

  it('copier une copie garde l’auteur d’ORIGINE, pas celui de la copie intermédiaire', async () => {
    expect((await written(story({ authorId: REPOSTER, snapshotAuthorId: ORIGIN })))?.snapshotAuthorId).toBe(ORIGIN);
  });
});

/**
 * #14279 — S1 (de O), S2 (de R1) cite S1 avec un texte de R1, C copie S2 sans
 * `content` : la copie hérite du texte de R1 ET de la racine O. Le scalaire ne
 * peut porter qu’un seul auteur ; la liste porte tous ceux dont le contenu est
 * copié, dédupliqués.
 */
describe('copie de copie : la liste des auteurs portés (#14279)', () => {
  const s1 = () => ({ id: S1_ID, authorId: ORIGIN, type: PostType.STATUS, visibility: 'PUBLIC', content: 'texte de O', deletedAt: null, expiresAt: null, media: [], repostOfId: null, originalRepostOfId: null });
  const s2 = (over: Record<string, unknown> = {}) => ({
    id: S2_ID, authorId: R1, type: PostType.STATUS, visibility: 'PUBLIC', content: 'texte de R1',
    deletedAt: null, expiresAt: null, media: [], repostOfId: S1_ID, originalRepostOfId: S1_ID, snapshotAuthorId: ORIGIN, ...over,
  });

  it('C de S2 écrit snapshotAuthorIds contenant O et R1, scalaire inchangé', async () => {
    const data = await written(s2());
    expect(data?.snapshotAuthorId).toBe(ORIGIN);
    expect(data?.snapshotAuthorIds).toEqual(expect.arrayContaining([ORIGIN, R1]));
    expect((data?.snapshotAuthorIds as string[]).length).toBe(2);
  });

  it('sans scalaire sur S2, la racine encore reliée fournit O, S2 fournit R1', async () => {
    const data = await written(s2({ snapshotAuthorId: null }), { root: s1() });
    expect(data?.snapshotAuthorId).toBe(ORIGIN);
    expect(data?.snapshotAuthorIds).toEqual(expect.arrayContaining([ORIGIN, R1]));
    expect((data?.snapshotAuthorIds as string[]).length).toBe(2);
  });

  it('une source éphémère avec content explicite écrit la liste quand même', async () => {
    const data = await written(s2(), { content: 'ma citation' });
    expect(data?.snapshotAuthorIds).toEqual(expect.arrayContaining([ORIGIN, R1]));
  });

  it('une source NON éphémère n’écrit aucune liste : les pointeurs vivent', async () => {
    const data = await written(s2({ type: PostType.POST }));
    expect(data).not.toHaveProperty('snapshotAuthorIds');
  });
});

type Row = { readonly id: string; readonly authorId: string; readonly repostOfId: string | null; readonly originalRepostOfId: string | null; readonly snapshotAuthorId?: string | null; readonly snapshotAuthorIds?: readonly string[] | null };

const guard = (rows: readonly Row[], blocks: ReadonlyArray<readonly [string, string]>) => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    post: {
      findFirst: jest.fn<any>(async (args: { where: { id: string } }) => byId.get(args.where.id) ?? null),
      findMany: jest.fn<any>(async (args: { where: { id: { in: string[] } } }) => args.where.id.in.flatMap((id) => byId.get(id) ?? [])),
    },
    user: {
      findFirst: jest.fn<any>(async (args: { where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> } }) =>
        args.where.OR.some((c) => blocks.some(([a, b]) => a === c.id && b === c.blockedUserIds.has)) ? { id: 'x' } : null),
    },
  } as any;
};

const detached = (snapshotAuthorId: string | null): Row => ({ id: COPY, authorId: REPOSTER, repostOfId: null, originalRepostOfId: null, snapshotAuthorId });

/** Copie détachée de S2 : scalaire miroir O, liste complète {O, R1}. */
const detachedCopyOfCopy = (): Row => ({
  id: COPY, authorId: REPOSTER, repostOfId: null, originalRepostOfId: null, snapshotAuthorId: ORIGIN, snapshotAuthorIds: [R1, ORIGIN],
});

describe('la garde de blocage lit l’auteur d’origine d’une copie détachée (#14247)', () => {
  it('témoin : copie détachée, aucun blocage ⇒ permis', async () => {
    expect(await isBlockedWithContentAuthors(guard([detached(ORIGIN)], []), { actorId: ACTOR, postId: COPY })).toBe(false);
  });

  it.each([
    ['l’auteur d’origine a bloqué l’acteur', [ORIGIN, ACTOR] as const],
    ['l’acteur a bloqué l’auteur d’origine', [ACTOR, ORIGIN] as const],
  ])('%s ⇒ bloqué, alors que plus rien ne relie la copie à sa source', async (_label, pair) => {
    expect(await isBlockedWithContentAuthors(guard([detached(ORIGIN)], [pair]), { actorId: ACTOR, postId: COPY })).toBe(true);
  });

  it('republier une copie détachée : l’auteur d’origine de la SOURCE est mesuré aussi', async () => {
    const SECOND = '507f1f77bcf86cd799439033';
    const rows: Row[] = [detached(ORIGIN), { id: SECOND, authorId: '507f1f77bcf86cd799439004', repostOfId: COPY, originalRepostOfId: COPY }];
    expect(await isBlockedWithContentAuthors(guard(rows, [[ORIGIN, ACTOR]]), { actorId: ACTOR, postId: SECOND })).toBe(true);
  });

  it('une ancienne copie sans la clé reste jugée sur son seul auteur (rétrocompatible)', async () => {
    expect(await isBlockedWithContentAuthors(guard([detached(null)], [[ORIGIN, ACTOR]]), { actorId: ACTOR, postId: COPY })).toBe(false);
  });
});

describe('copie détachée de copie : la garde lit la liste, pas le scalaire seul (#14279)', () => {
  it.each([
    ['R1 a bloqué l’acteur', [R1, ACTOR] as const],
    ['l’acteur a bloqué R1', [ACTOR, R1] as const],
  ])('%s ⇒ bloqué, alors que R1 n’apparaît que dans la liste', async (_label, pair) => {
    expect(await isBlockedWithContentAuthors(guard([detachedCopyOfCopy()], [pair]), { actorId: ACTOR, postId: COPY })).toBe(true);
  });

  it('sans blocage ⇒ permis', async () => {
    expect(await isBlockedWithContentAuthors(guard([detachedCopyOfCopy()], []), { actorId: ACTOR, postId: COPY })).toBe(false);
  });

  it('blocage avec O seul (le scalaire) ⇒ bloqué', async () => {
    expect(await isBlockedWithContentAuthors(guard([detachedCopyOfCopy()], [[ORIGIN, ACTOR]]), { actorId: ACTOR, postId: COPY })).toBe(true);
  });

  it('blocage seulement avec un tiers hors liste et scalaire ⇒ permis', async () => {
    expect(await isBlockedWithContentAuthors(guard([detachedCopyOfCopy()], [[EXTRA, ACTOR]]), { actorId: ACTOR, postId: COPY })).toBe(false);
  });

  it('liste absente, scalaire présent ⇒ jugée sur le scalaire, comme #14247', async () => {
    const row: Row = { ...detached(ORIGIN), snapshotAuthorIds: [] };
    expect(await isBlockedWithContentAuthors(guard([row], [[ORIGIN, ACTOR]]), { actorId: ACTOR, postId: COPY })).toBe(true);
    expect(await isBlockedWithContentAuthors(guard([row], [[R1, ACTOR]]), { actorId: ACTOR, postId: COPY })).toBe(false);
  });

  it('son propre contenu ne se bloque jamais : acteur = auteur de la copie', async () => {
    expect(await isBlockedWithContentAuthors(guard([detachedCopyOfCopy()], [[REPOSTER, REPOSTER]]), { actorId: REPOSTER, postId: COPY })).toBe(false);
  });
});
