import type { PostVisibility, PrismaClient } from '@meeshy/shared/prisma/client';
import { isRepostVisibilityAllowed, repostVisibilityInheritsAudienceList } from '@meeshy/shared/utils/repost-audience';
import { copiesAnotherOnesWork } from './copyMarker';

/**
 * **LA LOI D'AUDIENCE DES REPUBLICATIONS, À LA PORTE D'ÉDITION** (#7422).
 *
 * `createPost` et `repostPost` l'appliquent à la création : même audience que
 * la source ou plus restreinte, et la liste d'`EXCEPT`/`ONLY` vient de la
 * source. Une édition ne rend pas ce que la création refuse.
 *
 * Quand la source ne se lit plus (statut balayé, `detachReposts`), son audience
 * n'est plus connue : le plafond est l'audience ACTUELLE de la republication,
 * que la création avait déjà jugée. Une source supprimée ne laisse que PRIVATE.
 */

export type EditedPublication = {
  readonly authorId: string;
  readonly visibility: PostVisibility;
  readonly repostOfId?: string | null;
  readonly snapshotAuthorId?: string | null;
};

type SourceAudience = { readonly visibility: PostVisibility; readonly deletedAt?: Date | null };

/** Republication vivante, ou copie du contenu d'un autre dont la source a disparu. */
export const carriesAnotherAudience = (post: EditedPublication): boolean =>
  Boolean(post.repostOfId) || copiesAnotherOnesWork(post);

export function repostEditWidens(post: EditedPublication, source: SourceAudience | null, requested: PostVisibility): boolean {
  if (requested === 'PRIVATE' || !carriesAnotherAudience(post)) return false;
  if (source === null) return requested !== post.visibility && !isRepostVisibilityAllowed(post.visibility, requested);
  if (source.deletedAt) return true;
  return !isRepostVisibilityAllowed(source.visibility, requested);
}

export class RepostAudienceWideningError extends Error {
  readonly statusCode = 403;
  readonly code = 'REPOST_AUDIENCE_WIDENING';
  constructor(requested: PostVisibility) {
    super(`Repost audience ${requested} is broader than its source`);
  }
}

/**
 * La liste d'audience à ÉCRIRE pour cette édition (`{}` = inchangée). Lève
 * `REPOST_AUDIENCE_WIDENING` quand l'audience demandée dépasse la source.
 */
export async function editedAudienceList(
  prisma: Pick<PrismaClient, 'post'>,
  post: EditedPublication & { readonly visibilityUserIds?: readonly string[] | null },
  edit: { readonly visibility?: PostVisibility; readonly visibilityUserIds?: string[] },
): Promise<{ visibilityUserIds?: string[] }> {
  const asked = edit.visibilityUserIds === undefined ? {} : { visibilityUserIds: edit.visibilityUserIds };
  if (edit.visibility === undefined && edit.visibilityUserIds === undefined) return asked;
  if (!carriesAnotherAudience(post)) return asked;

  const source = post.repostOfId
    ? await prisma.post.findFirst({
        where: { id: post.repostOfId },
        select: { visibility: true, visibilityUserIds: true, deletedAt: true },
      })
    : null;
  if (edit.visibility !== undefined && repostEditWidens(post, source, edit.visibility)) {
    throw new RepostAudienceWideningError(edit.visibility);
  }

  const effective = edit.visibility ?? post.visibility;
  if (!repostVisibilityInheritsAudienceList(effective)) return asked;
  // Liste envoyée seule : celle d'une source passée à une autre audience ne
  // borne plus rien (`EXCEPT` avec une liste vide = tout le monde).
  const sourceBounds = source !== null && !source.deletedAt && (edit.visibility !== undefined || source.visibility === effective);
  return { visibilityUserIds: [...((sourceBounds ? source.visibilityUserIds : post.visibilityUserIds) ?? [])] };
}
