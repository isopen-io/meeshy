import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

/**
 * **MASQUER SON ADRESSE IP DANS LES APPELS** (#11507) — `CallAddressPrivacySetting`
 * d'iOS (`WebRTCTypes.swift`) : un réglage de l'APPAREIL, jamais du compte. L'adresse à
 * cacher est celle de CET appareil, et le réglage vaut avant même qu'une préférence de
 * compte soit chargée. Coupé par défaut ; une valeur illisible rend « toutes les routes ».
 * Activé, le relais TURN est la seule route (`iceTransportPolicy: 'relay'`, posée par
 * `peerConfiguration`, site unique de l'appel, du maillage et de l'aperçu) : sans TURN,
 * l'appel échoue plutôt que de révéler l'adresse.
 */
export type IceTransport = 'all' | 'relay';

/** Le motif LOCAL d'une fin d'appel masqué sans relais : l'appareil refuse de révéler son adresse, un nouvel essai échouerait à l'identique. */
export const RELAY_REQUIRED = 'RELAY_REQUIRED';

export const HIDE_IP_STORAGE_KEY = 'me.meeshy.calls.hideIPAddress';

const ENABLED = 'true';

const deviceStorage = ((): (() => SafeStorage) => {
  const holder: { storage: SafeStorage | null } = { storage: null };
  return () => (holder.storage ??= safeLocalStorage());
})();

export function readHideIpAddress(storage: Pick<SafeStorage, 'getItem'> = deviceStorage()): boolean {
  try {
    return storage.getItem(HIDE_IP_STORAGE_KEY) === ENABLED;
  } catch {
    return false;
  }
}

export function writeHideIpAddress(enabled: boolean, storage: Pick<SafeStorage, 'setItem' | 'removeItem'> = deviceStorage()): void {
  try {
    if (enabled) storage.setItem(HIDE_IP_STORAGE_KEY, ENABLED);
    else storage.removeItem(HIDE_IP_STORAGE_KEY);
  } catch {
    // Le stockage refuse : le réglage ne tient pas, il ne casse pas l'écran.
  }
}

export const iceTransportOf = (hidden: boolean): IceTransport => (hidden ? 'relay' : 'all');

/** Le transport demandé par CET appareil, relu à chaque lien : un changement vaut dès l'appel suivant. */
export const browserIceTransport = (): IceTransport => iceTransportOf(readHideIpAddress());
