import type { MessageRequest } from '@meeshy/shared/types/messaging';

/** #10987 — ce que le client renvoie lui-même d'une source que la passerelle ne recopie pas. */
export function bringsOwnPieces(request: MessageRequest): boolean {
  const hasOwnAttachments =
    (request.attachments?.length ?? 0) > 0 || (request.attachmentIds?.length ?? 0) > 0;
  return hasOwnAttachments || Boolean(request.encryptedPayload);
}

/**
 * RÈGLE JUMELLE de l'exemption de `MessageValidator.validateRequest` : les
 * mêmes trois porteurs de corps (texte, pièces jointes propres, payload
 * chiffré) — mais lus à l'endroit où l'on peut encore refuser. Le validateur
 * accepte un envoi qui n'a que `forwardedFromId` ; ce prédicat dit à
 * `admitMessageForward` que la source est alors le SEUL corps possible, donc
 * qu'une source muette ne doit rien faire naître.
 */
export function bodyOnlyFromSource(request: MessageRequest): boolean {
  if (!request.forwardedFromId) return false;
  return !request.content?.trim() && !bringsOwnPieces(request);
}
