import type { Message } from '@/lib/api/types';
import { isSystemMessage } from '@/lib/view/message-badges';

/**
 * Que des avis (« X vient d'arriver ») : personne n'a rien écrit, il n'y a rien à
 * résumer (#26569, miroir de `LivingSummaryAssembly.hasNothingToSummarize`).
 * Une fenêtre encore vide n'en est pas une : ses messages arrivent.
 */
export function hasNothingToSummarize(messages: readonly Pick<Message, 'messageType' | 'messageSource'>[]): boolean {
  return messages.length > 0 && messages.every(isSystemMessage);
}
