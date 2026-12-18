import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { comboIsEmpty, recordedRecents, type WandCombo } from './composer-wand';

/**
 * LES COMBINAISONS RÉCENTES DE LA BAGUETTE, GARDÉES SUR L'APPAREIL, PAR CONVERSATION (#24424, § E6) — jumelle de
 * `ComposerWandRecentsStore` (iOS, `UserDefaults`, clé `composer.wand.recents.<scope>`). Trois au plus par
 * conversation : rien ne grossit sans fin. Une valeur illisible rend une liste vide, jamais une erreur.
 */
export type WandRecentsStore = {
  readonly recents: (scope: string) => readonly WandCombo[];
  readonly record: (combo: WandCombo, scope: string) => void;
};

const keyOf = (scope: string): string => `composer.wand.recents.${scope}`;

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
