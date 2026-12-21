import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { isStoryViewerClaim } from './story-media-claim';

/**
 * **UN APPEL OU LA VOIX D'UN TALKIE GÈLE LA STORY** (#8727 et #21129, jumelles
 * de `PlaybackInterruption` iOS, #8725 et #18820) — tant qu'un appel vit ou
 * qu'un talkie reçu parle (`mediaCoordinator.interrupted()`, posé par #18822),
 * la minuterie de la story s'arrête : on ne perd pas la diapo qu'on regardait.
 * Elle reprend EN PLACE quand la DERNIÈRE des deux causes se termine. On ne
 * reprend qu'une pause qu'on a soi-même posée : une pause voulue par
 * l'utilisateur survit à l'interruption. Même forme que `useStoryHiddenTabPause`.
 *
 * **ET UN MÉDIA LANCÉ PAR-DESSUS LA STORY LA FIGE AUSSI** (#24148) — le vocal
 * ou la vidéo d'un commentaire prend le coordinateur : tant qu'un actif AUTRE
 * que la réclamation du lecteur (`isStoryViewerClaim`) le tient, la story se
 * tait et sa minuterie s'arrête ; quand ce média rend la main (pause, fin), elle
 * repart en place. Sans cela, la scène jouait avec son son sous le vocal.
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
  const foreignMedia = useSyncExternalStore(coordinator.subscribe, () => {
    const active = coordinator.active();
    return active !== null && !isStoryViewerClaim(active);
  });
  const frozen = callLive || talkieSpeaking || foreignMedia;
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
