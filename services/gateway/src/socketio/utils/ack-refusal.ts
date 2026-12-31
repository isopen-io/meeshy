/**
 * LE VERDICT D'UN ACCUSÉ D'ÉCHEC (C22, #26658).
 *
 * Un client qui édite, supprime ou réagit par la socket déjà ouverte doit pouvoir
 * rendre le même verdict qu'en HTTP : garder le geste et attendre (limite),
 * l'abandonner (introuvable, interdit), le rejouer (panne). Une phrase ne le dit
 * pas ; ces codes, si. Quand la route REST jumelle a un code, c'est le sien.
 */
import type { SocketIOResponse } from '@meeshy/shared/types/socketio-events';
import { CLOSED_CONVERSATION_REACTION_ERROR } from '../../services/ReactionService';
import { GLOBAL_ADULTS_ONLY_CODE } from '../../services/messaging/conversationWriteAdmission';
import { editRefusalCode, type MessageEditRefusal } from '../../services/messaging/messageEditAdmission';

export const ACK_CODES = {
  invalid: 'VALIDATION_ERROR',
  unauthenticated: 'UNAUTHORIZED',
  limited: 'RATE_LIMITED',
  notFound: 'MESSAGE_NOT_FOUND',
  forbidden: 'FORBIDDEN',
  closed: 'CONVERSATION_CLOSED',
  /** Panne passagère : le même geste, rejoué, peut aboutir. */
  internal: 'INTERNAL_ERROR',
} as const;

type RefusedAck = Pick<SocketIOResponse<never>, 'error' | 'code' | 'retryAfter'> & { readonly success: false; readonly error: string };

export const refusedAck = (error: string, code: string): RefusedAck => ({ success: false, error, code });

/** Les secondes avant la fenêtre suivante, jamais zéro : un client qui n'attend pas se refait refuser. */
export const secondsUntil = (resetInMs: number): number => Math.max(1, Math.ceil(resetInMs / 1000));

export const limitedAck = (error: string, resetInMs: number): RefusedAck => ({
  ...refusedAck(error, ACK_CODES.limited),
  retryAfter: secondsUntil(resetInMs),
});

export function editRefusalAckCode(reason: MessageEditRefusal): string {
  if (reason === 'hidden-by-history') return ACK_CODES.notFound;
  if (reason === 'conversation-closed') return ACK_CODES.closed;
  if (reason === 'minor-global') return GLOBAL_ADULTS_ONLY_CODE;
  return editRefusalCode(reason) ?? ACK_CODES.forbidden;
}

const REACTION_FAILURES: Readonly<Record<string, string>> = {
  'Invalid emoji format': ACK_CODES.invalid,
  'Cannot react to a system message': ACK_CODES.invalid,
  'Message not found': ACK_CODES.notFound,
  'Cannot react to a deleted message': ACK_CODES.notFound,
  'User is not a participant of this conversation': ACK_CODES.forbidden,
  [CLOSED_CONVERSATION_REACTION_ERROR]: ACK_CODES.closed,
};

/** Ce que `ReactionService` a levé, dit par son code : le sien quand l'erreur en porte un. */
export function reactionFailureAck(error: unknown, fallback: string): RefusedAck {
  if (!(error instanceof Error)) return refusedAck(fallback, ACK_CODES.internal);
  const own = (error as { readonly code?: unknown }).code;
  const code = REACTION_FAILURES[error.message] ?? (typeof own === 'string' && !/^P\d{4}$/.test(own) ? own : ACK_CODES.internal);
  return refusedAck(error.message, code);
}
