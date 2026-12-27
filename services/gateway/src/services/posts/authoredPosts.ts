import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

/**
 * Les publications d'une personne, pour lire ensuite leurs médias par `postId`. Un média ne connaît que sa publication :
 * filtrer par `post: { authorId }` ferait joindre à MongoDB celles de tout le monde.
 */
export async function authoredPostIds(prisma: Pick<PrismaClient, 'post'>, where: Prisma.PostWhereInput & { readonly authorId: string }): Promise<string[]> {
  const posts = await prisma.post.findMany({ where, select: { id: true } });
  return posts.map((post) => post.id);
}
