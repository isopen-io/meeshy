import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { conversationListMemory } from './conversation-list-memory';

/**
 * LA MÉMOIRE DU REPLI, PAR CONVERSATION (#16341, demande porteur 2026-11-05).
 * Une conversation dont on a replié la barre la retrouve repliée en y
 * revenant, y compris après un rechargement ; une conversation jamais touchée
 * garde le défaut (dépliée). Seules les conversations REPLIÉES sont inscrites,
 * les plus récentes en dernier, et la liste est bornée : un appareil qui a
 * replié mille conversations ne grossit pas son stockage sans fin.
 */
const KEY = 'meeshy.conversation.composerFolded';
const CAP = 300;

export type ComposerFoldMemory = {
  readonly isFolded: (conversationId: string) => boolean;
  readonly remember: (conversationId: string, folded: boolean) => void;
};

export function composerFoldMemory(storage: SafeStorage = safeLocalStorage()): ComposerFoldMemory {
  const folded = conversationListMemory({ storage, key: KEY, cap: CAP });
  return { isFolded: folded.has, remember: folded.remember };
}

let shared: ComposerFoldMemory | null = null;

/** La mémoire de l'appareil, créée au premier usage (jamais à l'import). */
export function deviceComposerFoldMemory(): ComposerFoldMemory {
  shared ??= composerFoldMemory();
  return shared;
}
