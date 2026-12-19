/**
 * L'ÉTAT DU LECTEUR sur une publication — ce que `GET /api/v1/posts/:postId`
 * (et les listes de publications, sauf `isViewedByMe`) sert au LECTEUR de sa
 * propre relation à la publication (#21166). La carte d'une publication dans
 * une conversation (#21165) en allume ses compteurs : cœur, œil, favori.
 *
 * - `isLikedByMe` / `currentUserReactions` : ses réactions (table
 *   `PostReaction` ; sur un repost simple, celles de la RACINE) ;
 * - `isBookmarkedByMe` : la publication est dans ses favoris (`PostBookmark`) ;
 * - `isRepostedByMe` : il l'a republiée ;
 * - `isViewedByMe` (ADDITIF, #21166) : une vue de ce lecteur est enregistrée
 *   (`PostView`, la ligne que `POST /posts/:postId/view` écrit). Servi par la
 *   fiche détaillée et le plateau de stories. ABSENT d'une passerelle plus
 *   ancienne, d'une liste qui ne le calcule pas, ou quand sa lecture a échoué :
 *   absent veut dire « je ne sais pas, garde ce que tu sais », jamais « pas
 *   vue ». L'auteur n'enregistre pas de vue sur sa propre publication : il la
 *   lit `false`.
 *
 * Un lecteur SANS compte reçoit les quatre états d'origine à `false`/`[]` et
 * `isViewedByMe: false` ; un lecteur hors audience ne reçoit rien (404).
 * Zod retire les champs inconnus : un client plus ancien lit une passerelle
 * plus récente.
 *
 * @see schema.prisma — PostReaction, PostBookmark, PostView
 */
import { z } from 'zod';

export const postViewerStateSchema = z.object({
  isLikedByMe: z.boolean(),
  currentUserReactions: z.array(z.string()),
  isBookmarkedByMe: z.boolean(),
  isRepostedByMe: z.boolean(),
  isViewedByMe: z.boolean().optional(),
});

export type PostViewerState = z.infer<typeof postViewerStateSchema>;
