import { afterEach } from 'bun:test';

import { typingStore } from '@/lib/api/typing-store';

/**
 * LA FRAPPE NE TRAVERSE PAS LES TÉMOINS (#18596) — jumelle de `presence-isolation.ts` : même singleton de
 * module, même processus pour tous les fichiers, même filet contre un abonné laissé monté. Une frappe laissée
 * arme aussi le portillon de la pastille, que l'abonnement du magasin éteint avec elle.
 */
export function clearLeakedTyping(): void {
  if (Object.keys(typingStore.getState().byConversation).length === 0) return;
  try {
    typingStore.setState({ byConversation: {} });
  } catch {
    return;
  }
}

afterEach(clearLeakedTyping);
