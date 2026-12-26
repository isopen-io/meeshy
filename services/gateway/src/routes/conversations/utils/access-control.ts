import type { FastifyReply } from 'fastify';
import { ErrorCode } from '@meeshy/shared/types/errors';
import { sendNotFound, sendUnauthorized } from '../../../utils/response';
import type { RefusAccesConversation } from '../../../services/access/conversationAccess';

/**
 * La règle d'accès vit dans `services/access/conversationAccess.ts` : les services et le temps réel l'appliquent
 * sans charger de route. Ce module n'en garde que la traduction HTTP, et la ré-exporte pour les routes.
 */
export * from '../../../services/access/conversationAccess';

/**
 * Le CODE machine d'un refus d'appartenance.
 *
 * Il est le seul signal qu'un client peut brancher : la prose anglaise du
 * `message` ne l'est pas, et c'est tout ce qui séparait les deux refus avant ce
 * lot. `UNAUTHORIZED` n'est pas inventé non plus — `ErrorCode.UNAUTHORIZED`
 * (`packages/shared/types/errors.ts`) le déclare, `ErrorStatusMap` le mappe sur
 * 401, et 49 des 84 modules qui appellent `sendUnauthorized` le servent déjà.
 */
export const CODE_SANS_SESSION = 'UNAUTHORIZED';
export const CODE_NON_MEMBRE = 'CONVERSATION_ACCESS_DENIED';

/** Ce que chaque route DIT d'une session absente — la seule prose qui varie. */
export type MessagesDeRefusDAcces = {
  readonly sansSession: string;
};

/**
 * La prose UNIQUE d'une conversation qu'on ne sert pas — qu'elle n'existe pas,
 * ou qu'elle existe et que l'appelant n'en soit pas membre (#8099).
 *
 * Directive porteur 2026-09-26 : un lien DIRECT ne dit rien à un non-membre,
 * pas même que la conversation existe. Les identifiants sont LISIBLES
 * (`mee_meeshy`) : un 403 « pas pour toi » à côté d'un 404 « introuvable »
 * était un oracle d'existence énumérable. Les deux refus partent donc
 * identiques — même statut, même prose, même code.
 */
export const CONVERSATION_INTROUVABLE = 'Conversation not found';

/**
 * #13820 — le code STABLE de ce refus, identique pour une conversation absente et
 * pour un non-membre (#8099) : il dit seulement que c'est la PASSERELLE qui ne sert
 * pas la conversation. Un client y distingue un refus définitif du 404 brut d'un
 * proxy (Traefik pendant un redémarrage), qu'il doit réessayer.
 */
export function refuserCommeIntrouvable(reply: FastifyReply): void {
  return sendNotFound(reply, CONVERSATION_INTROUVABLE, { code: ErrorCode.CONVERSATION_NOT_FOUND });
}

/**
 * La TRADUCTION du refus en réponse — site UNIQUE.
 *
 * Session absente ou morte ⇒ 401 `UNAUTHORIZED` (#4792). Non-membre ⇒ le même
 * 404 qu'un identifiant inexistant (#8099).
 */
export function refuserAccesConversation(
  reply: FastifyReply,
  refus: RefusAccesConversation,
  messages: MessagesDeRefusDAcces
): void {
  if (refus.genre === 'sans-session') {
    return sendUnauthorized(reply, messages.sansSession, { code: CODE_SANS_SESSION });
  }

  return refuserCommeIntrouvable(reply);
}
