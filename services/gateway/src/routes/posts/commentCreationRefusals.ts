import type { FastifyReply } from 'fastify';
import { DailyGestureLimitReached } from '../../services/engagement/DailyGestureGate';
import { MutationInFlight } from '../../services/MutationLogService';
import { refuseDailyGesture } from '../../utils/daily-gesture-refusal';
import { sendBadRequest, sendConflict, sendGone, sendNotFound } from '../../utils/response';
import { MutationResultGone } from '../../utils/withMutationLog';

/**
 * Les refus CONNUS de `POST /posts/:postId/comments`, une fois l'écriture tentée : `true` quand la réponse est
 * partie, `false` et la route rend son 500. Extraits de la route pour qu'elle tienne son budget de taille (#23142).
 */
export function commentCreationRefusal(reply: FastifyReply, error: unknown): boolean {
  // Le cmid a bien été appliqué, mais son résultat n'est plus relisible
  // (contenu supprimé, expiré, ou hors de la tranche ACL du lecteur) et
  // l'op DIVERGE — la rejouer recréerait une ligne que l'auteur a fait
  // disparaître. 410 le dit exactement : le geste a eu lieu, il n'y a
  // rien à refaire.
  if (error instanceof MutationResultGone) {
    sendGone(reply, 'Comment already applied, its result is gone', { code: 'MUTATION_RESULT_GONE' });
    return true;
  }
  if (error instanceof DailyGestureLimitReached) {
    refuseDailyGesture(reply, error);
    return true;
  }
  // Une requête jumelle (même cmid) applique ce commentaire en ce moment :
  // ni resservir ni rejouer. 409, que la file durable iOS retente.
  if (error instanceof MutationInFlight) {
    sendConflict(reply, 'Comment already in flight', { code: 'MUTATION_IN_FLIGHT' });
    return true;
  }
  if (error instanceof Error && error.message === 'PARENT_NOT_FOUND') {
    sendNotFound(reply, 'Parent comment not found', { code: 'COMMENT_NOT_FOUND' });
    return true;
  }
  if (error instanceof Error && error.message === 'MEDIA_NOT_AVAILABLE') {
    sendBadRequest(reply, 'Attached media not found or already linked', { code: 'MEDIA_NOT_AVAILABLE' });
    return true;
  }
  return false;
}
