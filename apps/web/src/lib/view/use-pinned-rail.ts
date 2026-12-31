import type { RefObject } from 'react';

import { PINNED_RAIL_RELEASE_RATIO, PINNED_RAIL_REVEAL_RATIO, pinnedBandReveals } from '@/lib/lens/pinned-rail';
import { useOutOfView, type OutOfView } from '@/lib/view/use-out-of-view';
import { usePinnedBandInset } from '@/lib/view/use-pinned-band-inset';

/**
 * **LE SEUL CHEMIN D'UN ÉCRAN VERS SA BANDE ÉPINGLÉE** (#24573).
 *
 * Un écran qui porte un grand rail de stories (Chats, Feed) appelle ce
 * crochet, pose `observe` sur le grand rail et lit `pinned`. Il tient ensemble
 * ce que chaque écran refaisait à la main :
 *
 * - l'observation du grand rail avec les deux seuils de la loi
 *   (`useOutOfView`) ;
 * - la loi `pinnedBandReveals` : sorti du scrollport ET au moins un anneau à
 *   peindre. Sans elle, la bande se révélait vide chez qui n'a aucune story à
 *   montrer ;
 * - la publication du retrait du chrome collant (`usePinnedBandInset`), depuis
 *   le MÊME booléen : un en-tête de section ou un disque ne descend jamais pour
 *   une bande qui ne paraît pas.
 *
 * `pinned` est aussi ce qui rend le grand rail `inert` : il ne cède le clavier
 * et le lecteur d'écran que si la bande le relaie vraiment.
 *
 * Garde : `use-pinned-rail.test.tsx` refuse un écran qui monte un grand rail
 * sans passer par ici, comme un second appelant des seuils ou du retrait.
 */
export function usePinnedRail({
  root,
  ringCount,
  decorated = false,
}: {
  readonly root: RefObject<Element | null>;
  readonly ringCount: number;
  /** Un cadre se montre dans la bande : elle est plus haute, et le chrome collant descend d'autant (#20532). */
  readonly decorated?: boolean;
}): OutOfView {
  const { pinned: railOutOfView, observe } = useOutOfView({
    root,
    revealRatio: PINNED_RAIL_REVEAL_RATIO,
    releaseRatio: PINNED_RAIL_RELEASE_RATIO,
  });
  const pinned = pinnedBandReveals({ railOutOfView, ringCount });
  usePinnedBandInset(pinned, decorated);
  return { pinned, observe };
}
