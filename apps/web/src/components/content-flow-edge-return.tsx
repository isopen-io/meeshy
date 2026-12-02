import type { RefObject } from 'react';

import { useEdgeBackSwipe } from '@/lib/view/use-edge-back-swipe';

/**
 * **LE GLISSÉ DU BORD QUI RAMÈNE À LA CONVERSATION** (#21339) — monté par la
 * coquille sur un téléphone, et seulement quand le flux affiché a été ouvert
 * depuis la carte d'une conversation (`content-flow-return.ts`). Il fait
 * glisser tout l'écran (`target`, la racine de la coquille) et rend la main au
 * retour de l'historique : le même que le bouton du navigateur et le retour
 * système de la coque Android, qui rouvre le fil sur le message de la carte.
 * Chargé à la demande : aucun octet avant le premier pixel.
 */
export function ContentFlowEdgeReturn({ target }: { readonly target: RefObject<HTMLElement | null> }) {
  useEdgeBackSwipe({ target, enabled: true, onBack: () => window.history.back() });
  return null;
}
