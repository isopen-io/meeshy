import type { FastifyReply } from 'fastify';
import { sendError } from '../../utils/response';

/**
 * Un compte supprimé ne se réactive pas : seule sa RESTAURATION
 * (`POST /admin/users/:userId/restore`) le rend entier.
 *
 * Le code n'est pas `ACCOUNT_DELETED` : un appareil qui reçoit celui-là efface
 * les données locales du compte connecté.
 */
export class AccountRemovedError extends Error {
  constructor() {
    super('This account was deleted: restore it instead');
    this.name = 'AccountRemovedError';
  }
}

/** Rend le refus en 409 typé ; `false` si l'erreur n'en est pas un. */
export function replyAccountRemoved(reply: FastifyReply, error: unknown): boolean {
  if (!(error instanceof AccountRemovedError)) return false;
  sendError(reply, 409, error.message, { code: 'MEMBER_ACCOUNT_DELETED' });
  return true;
}
