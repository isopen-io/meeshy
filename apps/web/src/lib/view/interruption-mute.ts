import type { MediaCoordinator } from './media-coordinator';

/**
 * **SE TAIRE PENDANT UNE INTERRUPTION, SANS S'ARRÊTER** (#18822, jumelle de
 * `TogetherAVSurface.silenceDuringInterruptions` iOS) — pour un lecteur qu'une pause trahirait : une séance
 * « Ensemble » qui se mettrait en pause enverrait la pause chez l'autre. Il reste à l'heure, muet, et retrouve à la
 * fin le son qu'il avait. Rend la fonction qui détache (et rend le son si l'interruption dure encore).
 */
export function muteDuringInterruptions(element: HTMLMediaElement, coordinator: MediaCoordinator): () => void {
  let restore: boolean | null = null;
  const apply = (): void => {
    if (coordinator.interrupted() && restore === null) {
      restore = element.muted;
      element.muted = true;
      return;
    }
    if (!coordinator.interrupted() && restore !== null) {
      element.muted = restore;
      restore = null;
    }
  };
  apply();
  const unsubscribe = coordinator.subscribeInterruption(apply);
  return () => {
    unsubscribe();
    if (restore !== null) element.muted = restore;
    restore = null;
  };
}
