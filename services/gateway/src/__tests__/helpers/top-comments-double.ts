import { jest } from '@jest/globals';

type Row = { readonly id: string; readonly comments?: unknown };
type Oid = { readonly $oid: string };
type TopCommentsPipeline = { readonly pipeline: readonly [{ readonly $match: { readonly _id: { readonly $in: readonly Oid[] } } }, ...unknown[]] };

const PREVIEW_SIZE = 3;

const commentsOf = (post: Row): readonly { readonly id: string }[] => (Array.isArray(post.comments) ? post.comments : []);

/**
 * Les deux lectures de l'aperçu de commentaires d'une liste (`withTopComments`),
 * servies depuis les `comments` que porte chaque publication de la fixture. Le
 * CHOIX des trois est celui de la base : `top-comments-mongo.test.ts` le prouve.
 */
export function topCommentsDouble(posts: () => readonly Row[]) {
  return {
    aggregateRaw: jest.fn(async ({ pipeline: [{ $match }] }: TopCommentsPipeline) => {
      const wanted = new Set($match._id.$in.map((oid) => oid.$oid));
      return posts()
        .filter((post) => wanted.has(post.id))
        .map((post) => ({ _id: { $oid: post.id }, top: commentsOf(post).slice(0, PREVIEW_SIZE).map((comment) => ({ $oid: comment.id })) }));
    }),
    postComment: {
      findMany: jest.fn(async ({ where }: { readonly where: { readonly id: { readonly in: readonly string[] } } }) =>
        posts().flatMap(commentsOf).filter((comment) => where.id.in.includes(comment.id))),
    },
  };
}
