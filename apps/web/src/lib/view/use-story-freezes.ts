import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **CE QUI GÈLE LA STORY** — jumelle de `PlaybackInterruption` iOS : tant
 * qu'un appel vit (#8727, #8725) ou que la voix d'un talkie reçu interrompt
 * ce qu'on écoutait (#21129, #18820), la minuterie de la story s'arrête, et
 * elle reprend EN PLACE à la fin de la DERNIÈRE des deux : un gel, une seule
 * reprise. On ne reprend qu'une pause qu'on a soi-même posée : une pause
 * voulue par l'utilisateur survit. Même forme que `useStoryHiddenTabPause`.
 */
export function useStoryFreezes(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const callLive = useStore(callStore, (state) => isCallLive(state.call));
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
  const frozen = callLive || interrupted;
  const frozeRef = useRef(false);
  useEffect(() => {
    if (frozen) {
      if (paused || frozeRef.current) return;
      frozeRef.current = true;
      pause();
      return;
    }
    if (!frozeRef.current) return;
    frozeRef.current = false;
    resume();
  }, [frozen, paused, pause, resume]);
}
