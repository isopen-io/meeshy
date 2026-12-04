import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** — jumelle de
 * `PlaybackInterruption` iOS : l'appel (#8727, #8725) et la voix d'un talkie
 * reçu (#21129, #18820). Tant que l'un des deux vit, la minuterie de la story
 * s'arrête (réduire l'appel ne la relance pas : on revient à une story qu'on
 * n'a pas vue défiler), et elle reprend EN PLACE à la fin du DERNIER des deux.
 * On ne reprend qu'une pause qu'on a soi-même posée : une pause voulue par
 * l'utilisateur survit à l'interruption. Même forme que `useStoryHiddenTabPause`.
 *
 * La voix se lit sur le coordinateur de média (`interrupted()`, posé par le
 * bandeau du talkie, #18822) : la réclamation de la story
 * (`useStoryMediaClaim`) ne peut pas s'en charger, car l'interruption retire
 * l'exclusivité à la story sans rappeler sa pause quand un autre média l'a
 * prise depuis, et la story doit se figer dans les deux cas.
 */
export function useInterruptionFreezesStory(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const callLive = useStore(callStore, (state) => isCallLive(state.call));
  const talkieSpeaking = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted);
  const live = callLive || talkieSpeaking;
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
