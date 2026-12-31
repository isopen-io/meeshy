import type { FastifyReply } from 'fastify';

import { MutationInFlight } from '../services/MutationLogService';
import { sendConflict, sendGone } from '../utils/response';
import { MutationIdReusedError, MutationResultGone } from '../utils/withMutationLog';

/** Levée par {@link answered} : l'op s'arrête, la réponse est déjà partie. */
export class AnsweredByRefusal extends Error {
  constructor() {
    super('The route already answered with a refusal');
    this.name = 'AnsweredByRefusal';
  }
}

/**
 * Un refus servi DEPUIS une op journalisée (#8682).
 *
 * L'op juge et écrit : quand elle refuse, la réponse est partie et rien n'a été
 * écrit. Rendre la main normalement ferait CONCLURE la clé sur un geste qui n'a
 * pas eu lieu ; lever la libère, et l'appelant reconnaît l'exception dans son
 * `catch` par {@link mutationRefusal}.
 */
export function answered(_refusal: void): never {
  throw new AnsweredByRefusal();
}

/**
 * Les issues du JOURNAL qu'une route de création sert telles quelles : `true`
 * quand la réponse est partie, `false` et la route traite l'erreur elle-même.
 */
export function mutationRefusal(reply: FastifyReply, error: unknown, subject: string): boolean {
  if (error instanceof AnsweredByRefusal) return true;
  // Le geste a eu lieu, son résultat n'est plus lisible, et le rejouer
  // recréerait une ligne que son auteur a fait disparaître : rien à refaire.
  if (error instanceof MutationResultGone) {
    sendGone(reply, `${subject} already applied, its result is gone`, { code: 'MUTATION_RESULT_GONE' });
    return true;
  }
  // Une requête jumelle (même clé) l'applique en ce moment : ni resservir ni
  // rejouer. 409, que les files durables retentent.
  if (error instanceof MutationInFlight) {
    sendConflict(reply, `${subject} already in flight`, { code: 'MUTATION_IN_FLIGHT' });
    return true;
  }
  if (error instanceof MutationIdReusedError) {
    sendConflict(reply, error.message, { code: error.code });
    return true;
  }
  return false;
}
