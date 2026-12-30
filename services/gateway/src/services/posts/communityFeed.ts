import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostType } from '@meeshy/shared/prisma/client';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';

import { decodeCursor, encodeCursor } from '../../utils/keyset-cursor';
import { separatedIdsOf, snapshotAuthorNotSeparated } from './separatedCompanions';
import { readerSeparatedFrom } from './separatedReader';
import { hoistLocationDeep } from '../location/sharedPlace';
import { isActiveCommunityMember } from './communityVisibility';
import { NOT_DELETED } from './postIncludes';
import { withMentions, type WireReader } from './postReferences';
import { postListSelect, withTopComments } from './topComments';
import { withViewerPostState } from './viewerPostState';
import { openCommunities } from '../community-activity-reads';

/**
 * Ce que le lecteur peut lire des publications d'une communauté (#6379).
 *
 * - `none` : la communauté est désactivée, inconnue, ou PRIVÉE et le lecteur
 *   n'en est ni membre actif ni créateur — la même loi que le détail
 *   (`GET /communities/:id`), qui refuse ces cas. Une publication PUBLIC d'une
 *   communauté privée reste lisible là où son auteur l'a publiée (son profil,
 *   le fil), jamais par la porte de la communauté.
 * - `public` : un non-membre (ou un visiteur sans compte) d'une communauté
 *   publique.
 * - `member` : un membre actif ou le créateur.
 *
 * Une panne de la lecture d'adhésion vaut « pas membre » (`isActiveCommunityMember`),
 * donc `none` sur une communauté privée ; une panne de la lecture de la
 * communauté lève. Un identifiant qui n'est pas un ObjectId vaut `none` sans
 * lecture (le connecteur MongoDB lèverait « Malformed ObjectID », un 500).
 */
export type CommunityFeedAccess = 'none' | 'public' | 'member';

export async function communityFeedAccess(
  prisma: PrismaClient,
  communityId: string,
  viewerUserId: string | undefined,
): Promise<CommunityFeedAccess> {
  if (!isValidObjectId(communityId)) return 'none';
  const community = await prisma.community.findFirst({
    where: { id: communityId, ...openCommunities },
    select: { isPrivate: true, createdBy: true },
  });
  if (community === null) return 'none';
  const isMember =
    viewerUserId !== undefined &&
    (community.createdBy === viewerUserId || (await isActiveCommunityMember(prisma, viewerUserId, communityId)));
  if (isMember) return 'member';
  return community.isPrivate ? 'none' : 'public';
}

/**
 * Publier DANS une communauté (`Post.communityId`) : ses membres actifs et son
 * créateur, dans une communauté vivante — la même loi que la lecture `member`.
 * Sans elle, n'importe quel compte posait une publication dans le fil d'une
 * communauté privée.
 */
export async function mayPublishInCommunity(prisma: PrismaClient, communityId: string, authorId: string): Promise<boolean> {
  return (await communityFeedAccess(prisma, communityId, authorId)) === 'member';
}

export async function loadCommunityFeed(
  prisma: PrismaClient,
  params: {
    readonly communityId: string;
    readonly viewerUserId: string | undefined;
    readonly cursor?: string;
    readonly limit: number;
    readonly reader?: WireReader;
  },
) {
  const access = await communityFeedAccess(prisma, params.communityId, params.viewerUserId);
  if (access === 'none') return { items: [], nextCursor: null, hasMore: false };

  const served = await readerSeparatedFrom(prisma, params.viewerUserId, params.reader);
  const blockedAuthorIds = separatedIdsOf(served);
  const cursorData = params.cursor ? decodeCursor(params.cursor) : null;

  const posts = await prisma.post.findMany({
    where: {
      communityId: params.communityId,
      deletedAt: NOT_DELETED,
      type: { in: [PostType.POST, PostType.REEL] },
      visibility: access === 'member' ? { in: ['PUBLIC', 'COMMUNITY'] } : 'PUBLIC',
      ...(blockedAuthorIds.length > 0 ? { authorId: { notIn: blockedAuthorIds }, AND: [snapshotAuthorNotSeparated(blockedAuthorIds)] } : {}),
      ...(cursorData
        ? {
            OR: [
              { createdAt: { lt: new Date(cursorData.createdAt) } },
              { createdAt: new Date(cursorData.createdAt), id: { lt: cursorData.id } },
            ],
          }
        : {}),
    },
    select: postListSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: params.limit + 1,
  });

  const hasMore = posts.length > params.limit;
  const items = hasMore ? posts.slice(0, params.limit) : posts;
  const last = items[items.length - 1];
  const nextCursor = hasMore && last !== undefined ? encodeCursor(last.createdAt, last.id) : null;

  const withState = await withViewerPostState(prisma, params.viewerUserId, await withTopComments(prisma, items));

  return {
    items: withState.map((post) => withMentions(hoistLocationDeep(post), served)),
    nextCursor,
    hasMore,
  };
}
