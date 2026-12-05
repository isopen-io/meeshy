/**
 * « DÉFAIRE CE QU'ON N'A JAMAIS POSÉ N'EST PAS DÉFAIRE » (#21495, #21501).
 *
 * La décision du porteur du 2026-12-03 (#20721) garde PERMIS le retrait d'une
 * réaction sur le contenu d'un auteur qui vous a bloqué : « le geste ne sert
 * rien du contenu et défait ce que le lecteur avait posé avant le blocage ».
 *
 * **Cette phrase n'est vraie que lorsqu'il y a quelque chose à défaire.** Quand
 * il n'y a RIEN à retirer, les deux chemins de retrait rendaient l'agrégat du
 * contenu — `likeCount`, la carte emoji → compte — à un lecteur que la loi des
 * cercles écarte, plus la confirmation que le contenu existe ; au niveau
 * COMMENTAIRE, ils diffusaient en prime un événement qui NOMME le lecteur et
 * écrivaient une ligne.
 *
 * > La justification d'une décision en porte la condition d'application.
 * > L'implémenter sans sa condition, c'est l'étendre à un geste que le porteur
 * > n'a pas décrit — et la décision devient l'argument qui protège le défaut.
 *
 * ─── POURQUOI LA RÈGLE VIT ICI, ET NON DANS CHACUN DES DEUX NIVEAUX ───────
 *
 * Les deux niveaux ont des LOIS différentes (les auteurs du fil pour un
 * commentaire, les auteurs du contenu PORTÉ pour une publication) et des
 * TABLES différentes (`CommentReaction`, `PostReaction`). Ce qu'ils partagent
 * est la règle elle-même : son ORDRE et sa POLARITÉ. Les laisser chacun la
 * réécrire est ce qui a produit #21501 trois heures après #21495 — le même
 * défaut, un niveau plus haut, dans un fichier dont le commentaire avait DÉJÀ
 * compris que « rien retiré » n'est pas un ÉVÉNEMENT sans en tirer que ce n'est
 * pas non plus une RÉPONSE.
 *
 * **L'ordre n'est pas un détail de performance, c'est la règle.** La séparation
 * se lit d'abord : pas de blocage ⇒ pas de question, donc le cas nominal —
 * l'immense majorité — ne paie RIEN, et un retrait idempotent ordinaire reste
 * idempotent.
 *
 * **Fermé sur l'échec.** Une lecture de réaction qui ne conclut pas répond
 * « rien à défaire », donc REFUSE : un retrait refusé se rejoue, une
 * confirmation d'existence servie ne se reprend pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

export type UndoSeparationQuestions = {
  /** La loi du niveau : ce lecteur est-il séparé des auteurs du contenu touché ? */
  readonly separated: () => Promise<boolean>;
  /** Ce lecteur a-t-il RÉELLEMENT une réaction à défaire sur ce contenu ? */
  readonly hasOwnReaction: () => Promise<boolean>;
};

export async function undoRefusedBySeparation(questions: UndoSeparationQuestions): Promise<boolean> {
  if (!(await questions.separated())) return false;
  return !(await questions.hasOwnReaction());
}

/** Fermé sur l'échec : une lecture qui lève répond « rien à défaire ». */
const own = async (read: () => Promise<{ readonly id: string } | null>): Promise<boolean> => {
  try {
    return (await read()) !== null;
  } catch {
    return false;
  }
};

export const hasOwnCommentReaction = (prisma: Pick<PrismaClient, 'commentReaction'>, commentId: string, viewerId: string): Promise<boolean> =>
  own(() => prisma.commentReaction.findFirst({ where: { commentId, userId: viewerId }, select: { id: true } }));

export const hasOwnPostReaction = (prisma: Pick<PrismaClient, 'postReaction'>, postId: string, viewerId: string): Promise<boolean> =>
  own(() => prisma.postReaction.findFirst({ where: { postId, userId: viewerId }, select: { id: true } }));
