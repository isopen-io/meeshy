import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** (#8727, jumelle de
 * `PlaybackInterruption` iOS, #8725 ; la voix du talkie depuis #21129, jumelle
 * de #18820) — tant qu'un appel vit, ou que la voix d'un talkie reçu a
 * interrompu le coordinateur de média (`interrupt`, #18822), la minuterie de la
 * story s'arrête (réduire l'appel ne la relance pas : on revient à une story
 * qu'on n'a pas vue défiler), et elle reprend EN PLACE quand la dernière des deux
 * se termine. On ne reprend qu'une pause qu'on a soi-même posée : une pause
 * voulue par l'utilisateur survit à l'appel comme à la voix. Même forme que
 * `useStoryHiddenTabPause`.
 */
export function useCallFreezesStory(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const live = useStore(callStore, (state) => isCallLive(state.call));
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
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
