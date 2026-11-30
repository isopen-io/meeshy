import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';

const log = enhancedLogger.child({ module: 'viewerViewed' });

/**
 * L'état d'un lecteur SANS compte sur une fiche de publication : rien n'est
 * à lui, tout part à faux — y compris `isViewedByMe` (#21166), qu'aucune
 * ligne `PostView` ne peut porter pour quelqu'un sans `User.id`.
 */
export const anonymousPostViewerState = () => ({
  currentUserReactions: [] as string[],
  isLikedByMe: false,
  isBookmarkedByMe: false,
  isRepostedByMe: false,
  isViewedByMe: false,
});

/**
 * « Je l'ai vue » (#21166) — la ligne `PostView` du LECTEUR sur la publication
 * AFFICHÉE (celle que `POST /posts/:postId/view` écrit sous `postId`), jamais
 * celle d'un autre. L'auteur n'enregistre pas de vue sur la sienne : il lit
 * `false`.
 *
 * Trois états, pas deux : `{ isViewedByMe: true | false }` quand la lecture a
 * conclu, `{}` quand elle a échoué. Une clé absente dit « je ne sais pas, garde
 * ce que tu sais » (`postViewerStateSchema`) ; poser `false` sur la foi d'une
 * panne éteindrait l'œil d'une publication vue. Et l'état n'est qu'un
 * indicateur : il ne fait jamais tomber la fiche qui le porte.
 */
export async function loadViewerViewed(
  prisma: Pick<PrismaClient, 'postView'>,
  viewerUserId: string,
  postId: string,
): Promise<{ readonly isViewedByMe?: boolean }> {
  try {
    const view = await prisma.postView.findFirst({
      where: { postId, userId: viewerUserId },
      select: { postId: true },
    });
    return { isViewedByMe: view !== null };
  } catch (error) {
    log.warn('isViewedByMe not resolved — served as unknown', {
      postId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {};
  }
}

/**
 * « Je l'ai vue » sur une PAGE de publications (#21166) — la jumelle de
 * `loadViewerViewed` pour les listes (fil, réels, auteur, hashtag, recherche,
 * communauté), lue par `withViewerPostState` en UNE requête groupée sur les
 * lignes `PostView` du LECTEUR, jamais une par publication.
 *
 * Rend l'ensemble des publications vues, ou `null` quand la lecture a échoué :
 * la page se sert alors sans la clé (« inconnu »), jamais à faux.
 */
export async function loadViewerViewedForPage(
  prisma: Pick<PrismaClient, 'postView'>,
  viewerUserId: string,
  postIds: readonly string[],
): Promise<ReadonlySet<string> | null> {
  try {
    const views = await prisma.postView.findMany({
      where: { userId: viewerUserId, postId: { in: [...postIds] } },
      select: { postId: true },
    });
    return new Set(views.map((view) => view.postId));
  } catch (error) {
    log.warn('isViewedByMe not resolved for the page — served as unknown', {
      pageSize: postIds.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Le champ tel qu'il part sur une liste : absent quand la lecture n'a pas conclu. */
export const servedViewerViewed = (
  viewed: ReadonlySet<string> | null,
  postId: string,
): { readonly isViewedByMe?: boolean } => (viewed ? { isViewedByMe: viewed.has(postId) } : {});
