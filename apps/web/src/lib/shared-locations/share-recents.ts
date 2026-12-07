import { sessionStore } from '@/lib/api/session';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { decodeShareRecents, shareRecentsNoted } from './share-picker';

/**
 * **CEUX À QUI J'AI PARTAGÉ MA POSITION, LE PLUS RÉCENT D'ABORD** (#22735) — une mémoire de l'appareil, par compte,
 * bornée (`SHARE_RECENTS_LIMIT`), écrite quand un partage est parti. Des identifiants seulement, jamais une
 * position. Un stockage refusé rend une liste vide, jamais une exception.
 */

export type ShareRecentsMemory = {
  read(): readonly string[];
  note(sharedWith: readonly string[]): void;
};

export const shareRecentsKey = (accountId: string): string => `meeshy.shared-location.recents.u_${accountId}`;

export function shareRecentsMemory({ storage, account }: { readonly storage: SafeStorage; readonly account: () => string | null }): ShareRecentsMemory {
  const read = (): readonly string[] => {
    const accountId = account();
    if (accountId === null) return [];
    try {
      return decodeShareRecents(storage.getItem(shareRecentsKey(accountId)));
    } catch {
      return [];
    }
  };
  return {
    read,
    note: (sharedWith) => {
      const accountId = account();
      if (accountId === null || sharedWith.length === 0) return;
      try {
        storage.setItem(shareRecentsKey(accountId), JSON.stringify(shareRecentsNoted(read(), sharedWith)));
      } catch {
        return;
      }
    },
  };
}

const sessionAccount = (): string | null => {
  const state = sessionStore.getState().session;
  return state.status === 'authenticated' ? state.user.id : null;
};

export const liveShareRecents = (): ShareRecentsMemory => shareRecentsMemory({ storage: safeLocalStorage(), account: sessionAccount });
