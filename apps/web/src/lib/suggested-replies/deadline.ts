import type { Message } from '@/lib/api/types';
import { peekEphemeralDeadline } from '@/lib/view/ephemeral-reception';

/**
 * L'ÉCHÉANCE D'UN ÉPHÉMÈRE POUR CE LECTEUR (#22910) — la loi du fil, en lecture seule
 * (aucune réception posée), réduite à l'instant où le message part.
 *
 * Elle vit HORS du chunk des réponses suggérées et leur est REMISE par l'habillage du
 * composer : l'importer depuis ce chunk sortait la règle des flammes de l'entrée en un
 * chunk à elle, une requête de plus avant le premier pixel (mesuré, 90,11 Ko pour un
 * plafond de 90).
 */
export function suggestedReplyDeadlineOf(message: Message, isMine: boolean, now: number): number | null {
  const deadline = peekEphemeralDeadline({ message, isMine, now });
  return deadline.state === 'scheduled' ? deadline.expiresAtMs : null;
}
