import { safeLocalStorage, type SafeStorage } from '../storage';
import { conversationListMemory } from '../view/conversation-list-memory';

/**
 * « UNE FOIS PAR CONVERSATION » (#26427) — où l'offre de traduire a déjà paru, par compte. Un stockage qui refuse
 * d'écrire tient pour la séance ; la déconnexion efface la clé (`purgeAccountLocalData`).
 */
export type ConversationOfferMemory = {
  readonly wasShown: (scope: string, conversationId: string) => boolean;
  readonly remember: (scope: string, conversationId: string) => void;
};

const CAP = 1000;

/** `scope` : `u_<compte>` (`readingModeScopeOf`). */
export const conversationOfferStorageKey = (scope: string): string => `meeshy.translation-offer.${scope}`;

export function conversationOfferMemory(storage: SafeStorage = safeLocalStorage()): ConversationOfferMemory {
  const session = new Set<string>();
  const listOf = (scope: string) => conversationListMemory({ storage, key: conversationOfferStorageKey(scope), cap: CAP });
  const entryOf = (scope: string, conversationId: string): string => `${scope}|${conversationId}`;
  return {
    wasShown: (scope, conversationId) => session.has(entryOf(scope, conversationId)) || listOf(scope).has(conversationId),
    remember: (scope, conversationId) => {
      session.add(entryOf(scope, conversationId));
      listOf(scope).remember(conversationId, true);
    },
  };
}

let shared: ConversationOfferMemory | null = null;

/** La mémoire de l'appareil, créée au premier usage (jamais à l'import). */
export function deviceConversationOfferMemory(): ConversationOfferMemory {
  shared ??= conversationOfferMemory();
  return shared;
}
