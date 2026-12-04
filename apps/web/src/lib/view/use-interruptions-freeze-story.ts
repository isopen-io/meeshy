import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** (#8727 jumelle de
 * `PlaybackInterruption` iOS #8725 ; #21129 jumelle de `TalkieListeningHold`
 * iOS #18820) — tant qu'un appel vit ou qu'une voix reçue parle
 * (`coordinator.interrupted()`), la minuterie de la story s'arrête : on revient
 * à une story qu'on n'a pas vue défiler. Elle reprend EN PLACE quand la
 * DERNIÈRE de ces interruptions se termine. On ne reprend qu'une pause qu'on a
 * soi-même posée : une pause voulue par l'utilisateur leur survit. Même forme
 * que `useStoryHiddenTabPause`.
 */
export function useInterruptionsFreezeStory(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly coordinator?: MediaCoordinator;
}): void {
  const { paused, pause, resume, coordinator = mediaCoordinator } = params;
  const callLive = useStore(callStore, (state) => isCallLive(state.call));
  const talkieSpeaking = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted);
  const frozen = callLive || talkieSpeaking;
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
