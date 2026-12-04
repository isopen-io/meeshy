import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** (#8727 et #21129, jumelles
 * de `PlaybackInterruption` iOS, #8725 et #18820) — tant qu'un appel vit ou
 * qu'un talkie reçu parle (`mediaCoordinator.interrupt`, #18822), la minuterie
 * de la story s'arrête (réduire l'appel ne la relance pas : on revient à une
 * story qu'on n'a pas vue défiler), et elle reprend EN PLACE quand la dernière
 * interruption se termine. Les deux causes forment UN seul gel : la fin de
 * l'une ne relance pas la story pendant que l'autre dure. On ne reprend qu'une
 * pause qu'on a soi-même posée : une pause voulue par l'utilisateur survit.
 * Même forme que `useStoryHiddenTabPause`.
 */
export function useInterruptionsFreezeStory(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const callLive = useStore(callStore, (state) => isCallLive(state.call));
  const subscribe = useCallback((listener: () => void) => coordinator.subscribeInterruption(listener), [coordinator]);
  const voiceSpeaking = useSyncExternalStore(subscribe, coordinator.interrupted, coordinator.interrupted);
  const held = callLive || voiceSpeaking;
  const frozeRef = useRef(false);
  useEffect(() => {
    if (held) {
      if (paused || frozeRef.current) return;
      frozeRef.current = true;
      pause();
      return;
    }
    if (!frozeRef.current) return;
    frozeRef.current = false;
    resume();
  }, [held, paused, pause, resume]);
}
