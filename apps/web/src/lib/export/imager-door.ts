import { useLayoutEffect } from 'react';

import { mediaCoordinator, type MediaCoordinator } from '@/lib/view/media-coordinator';

/**
 * **LA PORTE D'IMAGER** (#25965) — les trois hôtes de l'atelier (un message, un
 * commentaire, une publication) passent par elle : ce qui joue se tait au
 * geste, avant même que l'atelier ne soit chargé, et l'atelier se charge dès
 * que le doigt se pose.
 *
 * RIEN NE REPART TOUT SEUL À LA FERMETURE : le média actif est RETIRÉ du
 * coordinateur avant l'interruption, qui oublie donc sa reprise. Une story et un
 * réel que l'atelier recouvrait tiennent leur propre pause — la story suit
 * l'interruption (`useInterruptionsFreezeStory`), le réel la demande en cours
 * (`routes/reels.tsx`) — et la lèvent eux-mêmes. Un flux en direct (un appel)
 * n'est pas une lecture : il continue.
 */
const CLAIM = 'imager';

type Playable = { readonly paused: boolean; readonly srcObject?: unknown; readonly pause: () => void };

const pagePlayers = (): Iterable<Playable> => (typeof document === 'undefined' ? [] : document.querySelectorAll<HTMLMediaElement>('video, audio'));

/** Fait taire ce qui joue ; la fonction rendue termine l'interruption. */
export function silencePlayback(coordinator: MediaCoordinator = mediaCoordinator, players: () => Iterable<Playable> = pagePlayers): () => void {
  coordinator.claim(CLAIM, () => undefined);
  coordinator.release(CLAIM);
  const end = coordinator.interrupt();
  for (const player of players()) {
    if (!player.paused && (player.srcObject === undefined || player.srcObject === null)) player.pause();
  }
  return end;
}

export function useImagerSilence(open: boolean, coordinator: MediaCoordinator = mediaCoordinator): void {
  useLayoutEffect(() => (open ? silencePlayback(coordinator) : undefined), [open, coordinator]);
}

type Loader = () => Promise<unknown>;

/** Ce que l'ouverture attendait : la feuille, son catalogue et son peintre. */
const loadAtelier: Loader = () =>
  Promise.all([
    import('@/routes/thread-export-sheet'),
    import('./message-card-paint'),
    import('@/lib/i18n-export-card-catalog').then(async ({ loadExportCardCatalog }) => loadExportCardCatalog((await import('@/lib/interface-language')).currentInterfaceLanguage())),
  ]);

export function createImagerPreload(load: Loader = loadAtelier): () => void {
  const state: { asked: Promise<unknown> | null } = { asked: null };
  return () => {
    if (state.asked !== null) return;
    state.asked = load().catch(() => {
      state.asked = null;
    });
  };
}

/** Au doigt posé ou au survol : l'atelier est là quand le toucher se termine. */
export const preloadImager = createImagerPreload();
