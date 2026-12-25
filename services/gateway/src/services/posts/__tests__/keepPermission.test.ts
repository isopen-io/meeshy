/** @jest-environment node */
import { PostType, PostVisibility, type PrismaClient } from '@meeshy/shared/prisma/client';
import { CreatePostSchema, UpdatePostSchema } from '../../../routes/posts/types';
import { MediaService } from '../../MediaService';
import { PostService } from '../../PostService';
import { keepingWritten } from '../keepPermission';
import { postInclude } from '../postIncludes';

jest.mock('../PostAudioService', () => ({
  PostAudioService: { shared: { processPostAudio: jest.fn().mockResolvedValue(undefined) }, init: jest.fn() },
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: 'post-1', authorId: 'awa', type: 'STORY', visibility: 'PUBLIC', repostOfId: null, originalRepostOfId: null, snapshotAuthorId: null,
  content: null, metadata: null, originalLanguage: null, detectedLanguage: null, deletedAt: null, storyEffects: null, media: [], ...over,
});

/** Une publication en base, et ce que le service y écrit. */
const world = (stored = row()) => {
  const written: Array<Record<string, unknown>> = [];
  const write = async ({ data }: { data: Record<string, unknown> }) => { written.push(data); return stored; };
  const prisma = {
    post: { findFirst: async () => stored, findUnique: async () => stored, create: write, update: write },
    postMedia: { findMany: async () => [], findFirst: async () => null, updateMany: async () => ({ count: 0 }), deleteMany: async () => ({ count: 0 }) },
    sound: { findMany: async () => [] },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(prisma),
  };
  return { service: new PostService(prisma as unknown as PrismaClient, new MediaService()), written };
};

describe('la permission de sortie de l’auteur (#22821)', () => {
  it('se donne à la publication, et rien ne l’écrit quand elle n’est pas dite', async () => {
    const w = world();
    await w.service.createPost({ type: PostType.STORY, visibility: PostVisibility.PUBLIC, allowKeeping: true }, 'awa');
    expect(w.written[0]).toMatchObject({ allowKeeping: true });
    const silent = world();
    await silent.service.createPost({ type: PostType.STORY, visibility: PostVisibility.PUBLIC }, 'awa');
    expect(silent.written[0]).not.toHaveProperty('allowKeeping');
  });

  it('se retire à l’édition', async () => {
    const w = world(row({ allowKeeping: true }));
    await w.service.updatePost('post-1', 'awa', { allowKeeping: false });
    expect(w.written[0]).toMatchObject({ allowKeeping: false });
  });

  it('ne dit pas la publication modifiée, sauf si autre chose change avec elle', async () => {
    const alone = world();
    await alone.service.updatePost('post-1', 'awa', { allowKeeping: true, location: undefined });
    expect(alone.written[0]).not.toHaveProperty('isEdited');
    const withText = world();
    await withText.service.updatePost('post-1', 'awa', { allowKeeping: true, content: 'corrigé' });
    expect(withText.written[0]).toMatchObject({ isEdited: true });
  });

  it.each([{ repostOfId: 'a' }, { originalRepostOfId: 'a' }, { snapshotAuthorId: 'lea' }])('ne se donne pas sur l’œuvre d’un autre : %o', async (repost) => {
    const w = world(row(repost));
    await w.service.updatePost('post-1', 'awa', { allowKeeping: true });
    expect(w.written[0]).toMatchObject({ allowKeeping: false });
    expect(keepingWritten(true, 'a')).toEqual({ allowKeeping: false });
  });

  it('traverse les deux routes et se sert, sur la publication comme sur l’original d’une republication', () => {
    expect(CreatePostSchema.parse({ type: 'STORY', content: 'x', allowKeeping: true })).toMatchObject({ allowKeeping: true });
    expect(UpdatePostSchema.parse({ allowKeeping: false })).toMatchObject({ allowKeeping: false });
    expect(postInclude).toMatchObject({ allowKeeping: true, repostOf: { select: { allowKeeping: true } } });
  });
});
