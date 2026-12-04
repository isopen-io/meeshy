import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

export type StoryFreezeControls = { readonly paused: boolean; readonly pause: () => void; readonly resume: () => void };

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** (#8727, #21129, jumelles de `PlaybackInterruption` iOS) — tant
 * qu'un appel vit (le réduire ne relance rien) ou que le coordinateur de média est interrompu par le bandeau du talkie
 * (#18822), la minuterie de la story s'arrête, et elle reprend EN PLACE quand la DERNIÈRE cause se termine. La
 * réclamation du lecteur (`useStoryMediaClaim`) a une pause qui ne fait rien, d'où cet abonnement direct.
 *
 * Les causes se cumulent en UN gel, avec un seul souvenir de « c'est moi qui ai figé » : deux gels séparés se
 * passaient le relais par une reprise d'un instant (un appel qui finit pendant la voix relançait la story). On ne
 * reprend qu'une pause qu'on a soi-même posée : une pause voulue par l'utilisateur survit au gel.
 */
export function useStoryFreezes(controls: StoryFreezeControls, coordinator: MediaCoordinator = mediaCoordinator): void {
  const { paused, pause, resume } = controls;
  const callLive = useStore(callStore, (state) => isCallLive(state.call));
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
  const held = callLive || interrupted;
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
