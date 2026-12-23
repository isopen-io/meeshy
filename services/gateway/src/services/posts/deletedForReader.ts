import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { buildViewerVisibilityFilter } from './viewerAudience';

/**
 * Ce compte pourrait-il lire la publication si elle n'était pas SUPPRIMÉE ?
 * (#26059, « Publication supprimée » sur un signet du Kernel.)
 *
 * Posée seulement après que `getPostById` a rendu `null`. Le même filtre
 * d'audience tranche, à l'état actuel : un lecteur bloqué ou hors audience
 * obtient `false`, donc la réponse d'une publication inconnue. Une mention
 * n'ouvre rien ici.
 *
 * Le balayage des humeurs échues pose lui aussi `deletedAt`
 * (`ExpiredStoriesCleanupService`) : personne ne les a supprimées, d'où la
 * comparaison avec `expiresAt`.
 */
export async function wasDeletedForReader(prisma: PrismaClient, postId: string, readerId: string): Promise<boolean> {
  const audience = await buildViewerVisibilityFilter(prisma, readerId);
  const post = await prisma.post.findFirst({
    where: { id: postId, deletedAt: { not: null }, ...audience },
    select: { deletedAt: true, expiresAt: true },
  });
  if (!post?.deletedAt) return false;
  return post.expiresAt === null || post.expiresAt > post.deletedAt;
}
