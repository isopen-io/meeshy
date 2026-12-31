import type { FastifyReply } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendError } from '../../utils/response';
import { contactReplacementText } from './contact-replacement-texts';
import { PhoneNumberLockUnavailable } from './phone-number-lock';

/**
 * Le numéro n'a pas pu être contrôlé (#26845) : rien n'est écrit, et le même
 * geste se rejoue tel quel. Même statut et même code qu'à l'inscription.
 */
export const PHONE_CHECK_UNAVAILABLE = 'PHONE_CHECK_UNAVAILABLE';

export const phoneCheckUnavailableSchema = {
  ...errorResponseSchema,
  description: 'The phone number could not be checked right now; nothing was changed (`PHONE_CHECK_UNAVAILABLE`). Retry the same request.',
} as const;

export function sendPhoneCheckUnavailable(reply: FastifyReply, language = 'fr'): void {
  sendError(reply, 503, contactReplacementText(language, 'phone').checkUnavailable, { code: PHONE_CHECK_UNAVAILABLE });
}

export function replyPhoneCheckUnavailable(reply: FastifyReply, error: unknown): boolean {
  if (!(error instanceof PhoneNumberLockUnavailable)) return false;
  sendPhoneCheckUnavailable(reply);
  return true;
}
