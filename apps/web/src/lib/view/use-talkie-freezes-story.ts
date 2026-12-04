import { useEffect, useRef, useSyncExternalStore } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **LA VOIX D'UN TALKIE GÈLE LA STORY** (#21129, jumelle de `PlaybackInterruption` iOS, #18820) — le lecteur de
 * story réclame le coordinateur avec une pause qui ne fait rien (`useStoryMediaClaim`, #9586) : sans ce gel, la
 * story continuait d'avancer pendant la voix reçue et l'on perdait la diapo. Tant que le coordinateur est
 * interrompu, la minuterie s'arrête ; elle reprend EN PLACE à la fin de la dernière voix. On ne reprend qu'une pause
 * qu'on a soi-même posée : une pause voulue par l'utilisateur survit à la voix. Même forme que `useCallFreezesStory`.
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
