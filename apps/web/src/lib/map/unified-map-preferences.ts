import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import { DEFAULT_PUBLICATION_MODE, PUBLICATION_MODES, type PublicationMode } from './publications';
import { mapStyleOf, WEB_MAP_STYLES, type MapStyle } from './unified-map-rules';

/**
 * **CE QUE LA CARTE RETIENT D'UNE OUVERTURE À L'AUTRE** (#22651, iso `UnifiedMapPreferences` d'iOS) — l'affichage des
 * publications et le fond de carte : deux commodités par appareil (§ stockage navigateur), jamais une donnée. Tout se lit
 * et s'écrit sous `try/catch` ; une valeur illisible, ou un fond que le web ne sait pas peindre, vaut le défaut. Un
 * stockage qui refuse laisse le choix valable pour la séance.
 */
export type MapPreferences = { readonly mode: PublicationMode; readonly style: MapStyle };

export type MapPreferencesStore = {
  readonly read: () => MapPreferences;
  readonly writeMode: (mode: PublicationMode) => void;
  readonly writeStyle: (style: MapStyle) => void;
};

const MODE_KEY = 'meeshy.map.mode';
const STYLE_KEY = 'meeshy.map.style';

const readKey = (storage: SafeStorage, key: string): string | null => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const writeKey = (storage: SafeStorage, key: string, value: string): void => {
  try {
    storage.setItem(key, value);
  } catch {
    /* Stockage refusé : le choix tient pour la séance. */
  }
};

export function createMapPreferences(storage: SafeStorage = safeLocalStorage()): MapPreferencesStore {
  return {
    read: () => ({
      mode: PUBLICATION_MODES.find((mode) => mode === readKey(storage, MODE_KEY)) ?? DEFAULT_PUBLICATION_MODE,
      style: mapStyleOf(readKey(storage, STYLE_KEY), WEB_MAP_STYLES),
    }),
    writeMode: (mode) => writeKey(storage, MODE_KEY, mode),
    writeStyle: (style) => writeKey(storage, STYLE_KEY, style),
  };
}
