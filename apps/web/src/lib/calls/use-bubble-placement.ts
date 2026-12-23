import { useState } from 'react';

import { readBubblePlacement, writeBubblePlacement, type BubblePlacement } from './call-bubble';
import { browserPreferenceStorage } from './call-devices';

/** La place de la vignette : lue sur l'appareil à l'ouverture, retenue à chaque pose. */
export function useBubblePlacement() {
  const [placement, setPlacement] = useState<BubblePlacement>(() => readBubblePlacement(browserPreferenceStorage()));
  const place = (next: BubblePlacement) => {
    setPlacement(next);
    writeBubblePlacement(browserPreferenceStorage(), next);
  };
  return { placement, place };
}
