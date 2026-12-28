import type { QueryClient } from '@tanstack/react-query';

/**
 * **LES CONVERSATIONS QUI ONT UNE NOTIFICATION À SOLDER** (#26650) — l'accusé
 * de lecture éteint aussi, côté serveur, les notifications de la conversation.
 * Une réaction ou une mention par édition n'avance pas la frontière de lecture :
 * sans cette note, rouvrir le fil n'écrirait plus rien et la cloche garderait
 * son compte. Tenu par client de requêtes, effacé par l'accusé confirmé.
 */
const conversationsByClient = new WeakMap<QueryClient, Set<string>>();

export function noteUnsettledNotification(queryClient: QueryClient, conversationId: string): void {
  const noted = conversationsByClient.get(queryClient) ?? new Set<string>();
  conversationsByClient.set(queryClient, noted.add(conversationId));
}

export const hasUnsettledNotification = (queryClient: QueryClient, conversationId: string): boolean =>
  conversationsByClient.get(queryClient)?.has(conversationId) === true;

export function settleNotifications(queryClient: QueryClient, conversationId: string): void {
  conversationsByClient.get(queryClient)?.delete(conversationId);
}
