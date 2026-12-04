import { useEffect, useRef } from 'react';

export type StoryFreezeControls = { readonly paused: boolean; readonly pause: () => void; readonly resume: () => void };

/**
 * **FIGER LA STORY TANT QUE…** — la règle commune aux gels venus d'ailleurs (un appel #8727, la voix d'un talkie
 * #21129), jumelle de `PlaybackInterruption` iOS : tant que `live` tient, la minuterie de la story s'arrête, et elle
 * reprend EN PLACE à la fin. On ne reprend qu'une pause qu'on a soi-même posée : une pause voulue par l'utilisateur
 * survit au gel. Deux gels se relaient sans se marcher dessus : celui qui trouve la story déjà en pause ne la prend pas.
 */
export function useFreezeStoryWhile(live: boolean, controls: StoryFreezeControls): void {
  const { paused, pause, resume } = controls;
  const frozeRef = useRef(false);
  useEffect(() => {
    if (live) {
      if (paused || frozeRef.current) return;
      frozeRef.current = true;
      pause();
      return;
    }
    if (!frozeRef.current) return;
    frozeRef.current = false;
    resume();
  }, [live, paused, pause, resume]);
}
