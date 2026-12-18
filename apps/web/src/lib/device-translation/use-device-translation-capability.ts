import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';
import { useEffect, useState } from 'react';

import { deviceTranslationCapability, type DeviceTranslationHost } from './capability';

/**
 * La capacité de CET appareil, lue une fois : `unavailable` tant que la sonde
 * n'a pas répondu (fermé par défaut — « Traduire » ne s'offre pas avant de
 * savoir). Resondée à chaque montage : un coffre qui naît en cours de page
 * arrête la file (`third-party-runtime-gate.ts`) et doit retirer le geste. `probe`
 * n'existe que pour les témoins.
 */
const hostProbe = (): Promise<DeviceTranslationCapability> => deviceTranslationCapability(globalThis as DeviceTranslationHost);

export function useDeviceTranslationCapability(probe: () => Promise<DeviceTranslationCapability> = hostProbe): DeviceTranslationCapability {
  const [capability, setCapability] = useState<DeviceTranslationCapability>('unavailable');
  useEffect(() => {
    let cancelled = false;
    void probe()
      .then((next) => {
        if (!cancelled) setCapability(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [probe]);
  return capability;
}
