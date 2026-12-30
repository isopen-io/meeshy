/**
 * RETIRER UNE RÉACTION D'UNE PUBLICATION QU'ON N'A JAMAIS POSÉE (#21501).
 *
 * `DELETE /api/v1/posts/:postId/like` se garde par `resolveOwnReactionTarget`
 * (#26885), qui admet qui peut réagir et qui a posé l'emoji retiré, et dont la
 * règle d'interaction **ne lit aucun blocage**. C'est VOULU : la
 * décision du porteur du 2026-12-03 garde permis le retrait d'une réaction
 * réellement posée, et ce chemin était la seule porte que #20717 et #20720
 * avaient laissée ouverte, exprès.
 *
 * Mais `unlikePost` ne rend `null` que pour une publication ABSENTE : quand il
 * n'y a RIEN à retirer, il rend la publication entière (`postInclude`) et la
 * route en sert `reactionSummary` — à un lecteur qui, depuis #20717 et #20720,
 * ne peut plus la lire. La garde ne porte donc que sur `removedEmoji === null`,
 * et le retrait réel reste intact.
 *
 * La loi appelée est celle des auteurs PORTÉS (`isBlockedWithContentAuthors`),
 * pour que la republication du contenu d'un auteur séparé réponde comme son
 * original.
 *
 * La diffusion de ce chemin était DÉJÀ gardée sur `removedEmoji` — « rien
 * retiré ⇒ rien annoncé, un `unreacted` décrit une TRANSITION ». Le site avait
 * compris que « rien retiré » n'est pas un ÉVÉNEMENT ; il n'en avait pas tiré
 * que ce n'est pas non plus une RÉPONSE.
 *
 * **Pourquoi ce gate vit ICI et non dans `commentThreadGate.ts`** (#21500,
 * résolution du 2026-12-04) : le gate unifié de `dev` prend un `commentId` et
 * résout son fil. Il porte le mode `interact-undo`, qui exprime la MÊME règle
 * pour un COMMENTAIRE — refuser un retrait à vide à un lecteur séparé, admettre
 * un retrait réel — par une précondition (`hasOwnReaction`) plus propre que ce
 * qu'on lit ci-dessous. Ce chemin-ci est celui d'une PUBLICATION : il n'a ni
 * `commentId`, ni fil, ni `CommentThreadAcl`. Y étendre le gate des
 * commentaires demanderait de lui donner deux formes d'entrée — ce serait un
 * lot de convergence, pas une garde. Suivi : #21636.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isBlockedWithContentAuthors } from './contentAuthorBlock';

export async function idlePostRemovalSeparated(
  prisma: PrismaClient,
  actorId: string,
  postId: string,
  removedEmoji: string | null | undefined,
): Promise<boolean> {
  if (removedEmoji) return false;
  return isBlockedWithContentAuthors(prisma, { actorId, postId });
}
