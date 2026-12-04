import { useEffect, useRef } from 'react';

export type StoryFreezeControls = { readonly paused: boolean; readonly pause: () => void; readonly resume: () => void };

/**
 * **CE QUI GÈLE UNE STORY LA REND EN PLACE** (#8727, #21129) — tant que `frozen` est vrai, la minuterie de la story
 * s'arrête ; elle reprend là où elle était quand `frozen` retombe. On ne reprend qu'une pause qu'on a soi-même
 * posée : une pause voulue par l'utilisateur survit. Le site unique de cette règle, pour l'appel comme pour la voix
 * d'un talkie.
 */
export function useStoryFreezeWhile(frozen: boolean, controls: StoryFreezeControls): void {
  const { paused, pause, resume } = controls;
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
