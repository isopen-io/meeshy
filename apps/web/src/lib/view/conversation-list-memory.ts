import type { SafeStorage } from '@/lib/storage';

/**
 * UNE LISTE DE CONVERSATIONS RETENUE PAR L'APPAREIL — la barre repliée (#16341), l'offre de traduction déjà montrée
 * (#26427). Seules les conversations concernées sont inscrites, les plus récentes en dernier, et la liste est bornée :
 * le stockage ne grossit pas sans fin. Lire et écrire ne peuvent pas échouer.
 */
export type ConversationListMemory = {
  readonly has: (conversationId: string) => boolean;
  readonly remember: (conversationId: string, kept: boolean) => void;
};

export function conversationListMemory({ storage, key, cap }: { readonly storage: SafeStorage; readonly key: string; readonly cap: number }): ConversationListMemory {
  const read = (): readonly string[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    has: (conversationId) => read().includes(conversationId),
    remember: (conversationId, kept) => {
      const others = read().filter((entry) => entry !== conversationId);
      const next = (kept ? [...others, conversationId] : others).slice(-cap);
      try {
        if (next.length === 0) storage.removeItem(key);
        else storage.setItem(key, JSON.stringify(next));
      } catch {
        return;
      }
    },
  };
}
