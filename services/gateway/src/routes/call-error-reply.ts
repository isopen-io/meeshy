import type { FastifyReply } from 'fastify';
import { CALL_ERROR_CODES } from '@meeshy/shared/types/video-call';
import { parseCallHandlerError } from '../socketio/utils/call-error-parsing';
import { sendError, sendInternalError } from '../utils/response';

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  [CALL_ERROR_CODES.CALL_NOT_FOUND]: 404,
  [CALL_ERROR_CODES.CALL_NOT_ALLOWED]: 403,
  [CALL_ERROR_CODES.CALL_STATE_CONFLICT]: 409,
};

const DECLARED_REFUSAL = /^[A-Z][A-Z0-9_]*$/;

/**
 * La réponse d'une route d'appel à un échec de `CallService`, qui jette « CODE: message » : le code devient `error`,
 * `code` et le statut (400 quand aucun autre n'est dit).
 *
 * Un message SANS code n'est pas un refus : c'est une panne (base coupée, défaut). Elle rend un 500 et le message de
 * repli, jamais le texte de l'erreur.
 */
export function sendCallError(
  reply: FastifyReply,
  error: unknown,
  fallback: string,
  statusByCode: Readonly<Record<string, number>> = {},
): void {
  const { code, message } = parseCallHandlerError(error, fallback);
  if (!DECLARED_REFUSAL.test(code)) {
    sendInternalError(reply, fallback);
    return;
  }
  sendError(reply, statusByCode[code] ?? STATUS_BY_CODE[code] ?? 400, code, { message, code });
}
