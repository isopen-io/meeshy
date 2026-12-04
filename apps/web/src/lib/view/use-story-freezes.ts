import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **CE QUI INTERROMPT L'ÉCOUTE GÈLE LA STORY** — jumelle de `PlaybackInterruption`
 * iOS. Deux causes, une seule minuterie :
 * - un APPEL qui vit (#8727, jumelle de #8725) — réduire l'appel ne relance
 *   pas la story : on revient à une story qu'on n'a pas vue défiler ;
 * - la VOIX d'un talkie reçu (#21129, jumelle de #18820), lue sur
 *   `MediaCoordinator.interrupted()` que le bandeau du talkie tient (#18822).
 *
 * La story reprend EN PLACE quand la DERNIÈRE cause se termine : la fin d'un
 * appel ne la relance pas pendant que la voix parle encore. On ne reprend
 * qu'une pause qu'on a soi-même posée : une pause voulue par l'utilisateur
 * survit à l'interruption. Même forme que `useStoryHiddenTabPause`.
 */
export function useStoryFreezes(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const live = useStore(callStore, (state) => isCallLive(state.call));
  const subscribe = useCallback((listener: () => void) => coordinator.subscribeInterruption(listener), [coordinator]);
  const interrupted = useSyncExternalStore(subscribe, coordinator.interrupted, coordinator.interrupted);
  const frozen = live || interrupted;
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
