import { useLayoutEffect } from 'react';

import { PINNED_BAND_INSET_VAR, pinnedBandInset } from '@/lib/lens/pinned-rail';

/**
 * **LA HAUTEUR DE LA BANDE SE PUBLIE À LA RACINE DU DOCUMENT** (#24573).
 *
 * L'écran qui porte un rail (Chats, Feed) appelle ce crochet avec le booléen
 * qui révèle sa bande. Tout ce qui se pose sous l'en-tête la lit par
 * `PINNED_BAND_INSET` : l'en-tête de section collant, le scrollport, la
 * bannière des nouveautés — et la COUCHE DES DISQUES FLOTTANTS, dont le
 * couloir descend d'autant.
 *
 * La racine du document, pas celle de l'écran : la couche des disques est
 * montée par la coque, À CÔTÉ de l'écran (`components/shell.tsx`), et une
 * variable posée sur l'écran ne l'atteint pas. Posée là seulement, le disque
 * restait à 126 pendant que l'en-tête de section descendait à 112–156 : il en
 * couvrait le libellé et le chevron (mesuré à 390 et à 320 px de large).
 *
 * `useLayoutEffect` : la variable change dans la même image que la bande, et
 * l'écran démonté la retire — un écran sans rail retrouve son couloir.
 */
export function usePinnedBandInset(pinned: boolean, decorated = false): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    Object.entries(pinnedBandInset(pinned, decorated)).forEach(([name, value]) => root.style.setProperty(name, value));
    return () => {
      root.style.removeProperty(PINNED_BAND_INSET_VAR);
    };
  }, [pinned, decorated]);
}
