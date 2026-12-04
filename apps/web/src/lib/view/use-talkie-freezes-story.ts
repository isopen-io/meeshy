import { useEffect, useRef, useSyncExternalStore } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **LA VOIX D'UN TALKIE FIGE LA STORY** (#21129, jumelle de `PlaybackInterruption` iOS, #18820) — tant que le bandeau
 * du talkie reçu interrompt le coordinateur de média (`interrupt()`, #18822), la minuterie de la story s'arrête : on ne
 * perd pas la diapo qu'on regardait pendant qu'on écoutait. Elle repart EN PLACE à la fin de la dernière voix. On ne
 * reprend qu'une pause qu'on a soi-même posée : une pause voulue par l'utilisateur survit à la voix. Même forme que
 * `useCallFreezesStory`.
 */
export function useTalkieFreezesStory(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
  const frozeRef = useRef(false);
  useEffect(() => {
    if (interrupted) {
      if (paused || frozeRef.current) return;
      frozeRef.current = true;
      pause();
      return;
    }
    if (!frozeRef.current) return;
    frozeRef.current = false;
    resume();
  }, [interrupted, paused, pause, resume]);
}
