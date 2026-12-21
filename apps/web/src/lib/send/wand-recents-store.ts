import { readingModeScopeOf } from '@/lib/reading-mode/scope';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { comboIsEmpty, recordedRecents, type WandCombo } from './composer-wand';

/**
 * LES COMBINAISONS RÉCENTES DE LA BAGUETTE, GARDÉES SUR L'APPAREIL, PAR COMPTE ET PAR CONVERSATION (#24424, § E6) —
 * jumelle de `ComposerWandRecentsStore` (iOS). Trois au plus par conversation : rien ne grossit sans fin. Une valeur
 * illisible rend une liste vide, jamais une erreur.
 *
 * LA CLÉ PORTE LE COMPTE (`meeshy.composer-wand.u_<id>.<conversation>`) : le `localStorage` est partagé par toute
 * l'origine, pas par une application comme les `UserDefaults` d'iOS. Un autre compte du même navigateur ne lit donc
 * pas ces combinaisons, et la déconnexion les efface (`purgeAccountLocalData`, `lib/api/accounts.ts`), comme la
 * préférence de protection voisine.
 */
export type WandRecentsStore = {
  readonly recents: (scope: string) => readonly WandCombo[];
  readonly record: (combo: WandCombo, scope: string) => void;
};

export const WAND_RECENTS_PREFIX = 'meeshy.composer-wand.';

/** La portée d'une conversation pour un lecteur : `u_<id>.<conversation>`, `local.<conversation>` sans compte. */
export function wandRecentsScopeOf({ viewerId, conversationId }: { readonly viewerId: string | null; readonly conversationId: string }): string {
  return `${readingModeScopeOf({ id: viewerId })}.${conversationId}`;
}

const keyOf = (scope: string): string => `${WAND_RECENTS_PREFIX}${scope}`;

const isCombo = (value: unknown): value is WandCombo => {
  if (typeof value !== 'object' || value === null) return false;
  const { flags, ephemeralSeconds } = value as { readonly flags?: unknown; readonly ephemeralSeconds?: unknown };
  return Number.isInteger(flags) && (ephemeralSeconds === null || Number.isInteger(ephemeralSeconds));
};

function read(storage: Pick<SafeStorage, 'getItem'>, scope: string): readonly WandCombo[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(keyOf(scope)) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter(isCombo).map(({ flags, ephemeralSeconds }) => ({ flags, ephemeralSeconds })).filter((combo) => !comboIsEmpty(combo))
      : [];
  } catch {
    return [];
  }
}

export function createWandRecentsStore(storage: Pick<SafeStorage, 'getItem' | 'setItem'> = safeLocalStorage()): WandRecentsStore {
  return {
    recents: (scope) => read(storage, scope),
    record: (combo, scope) => {
      const next = recordedRecents(combo, read(storage, scope));
      try {
        storage.setItem(keyOf(scope), JSON.stringify(next));
      } catch {
        return;
      }
    },
  };
}

let shared: WandRecentsStore | null = null;

/** Le magasin de l'appareil, créé au premier usage (jamais à l'import). */
export function deviceWandRecents(): WandRecentsStore {
  shared ??= createWandRecentsStore();
  return shared;
}
