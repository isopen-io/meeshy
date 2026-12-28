import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { commentsPreviewInclude, postInclude, storyPostInclude, type PostPayload } from './postIncludes';

/**
 * L'aperçu de commentaires d'une LISTE de publications (#26460).
 *
 * `take: 3` sous une relation ne borne rien dès qu'il y a plusieurs parents : le
 * connecteur MongoDB de Prisma lit TOUS les commentaires de la page, puis coupe
 * en mémoire. Une liste charge donc ses publications sans l'aperçu
 * (`postListSelect`), puis la base choisit elle-même les trois de chacune.
 * La lecture d'UNE publication garde `postInclude`, où la limite est tenue.
 */
const { comments: _preview, ...listSelect } = postInclude;
const { comments: _storyPreview, ...storySelect } = storyPostInclude;
export const postListSelect = listSelect;
export const storyListSelect = storySelect;

type CommentPreview = PostPayload['comments'][number];
/** Une publication de liste, telle que `postListSelect` la charge. */
export type ListedPost = Omit<PostPayload, 'comments'>;
type Reads = Pick<PrismaClient, 'post' | 'postComment'>;

export async function withTopComments<T extends { readonly id: string }>(prisma: Reads, posts: readonly T[]): Promise<Array<T & { comments: CommentPreview[] }>> {
  if (posts.length === 0) return [];
  const idsByPost = await topCommentIds(prisma, posts.map((post) => post.id));
  const wanted = [...idsByPost.values()].flat();
  const comments = wanted.length === 0 ? [] : await prisma.postComment.findMany({
    where: { ...commentsPreviewInclude.where, id: { in: wanted } },
    select: commentsPreviewInclude.select,
  });
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  return posts.map((post) => ({ ...post, comments: (idsByPost.get(post.id) ?? []).flatMap((id) => byId.get(id) ?? []) }));
}

type Oid = { readonly $oid: string };

/** Le tri est celui de `commentsPreviewInclude`, sans départage : à « j'aime » égaux, la liste et la fiche servent les mêmes. `parentId: null` couvre aussi le champ absent. */
async function topCommentIds(prisma: Reads, postIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  const rows = (await prisma.post.aggregateRaw({
    pipeline: [
      { $match: { _id: { $in: postIds.map((id) => ({ $oid: id })) } } },
      {
        $lookup: {
          from: 'PostComment',
          localField: '_id',
          foreignField: 'postId',
          as: 'top',
          pipeline: [
            { $match: { deletedAt: { $exists: false }, parentId: null } },
            { $sort: { likeCount: -1 } },
            { $limit: commentsPreviewInclude.take },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $project: { top: '$top._id' } },
    ],
  })) as unknown as readonly { readonly _id: Oid; readonly top: readonly Oid[] }[];
  return new Map(rows.map((row) => [row._id.$oid, row.top.map((comment) => comment.$oid)]));
}
