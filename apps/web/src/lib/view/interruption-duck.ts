import type { MediaCoordinator } from './media-coordinator';

/** ≈ −10 dB : le son reste audible sous la sonnerie (`PlaybackDuckLedger.duckedFactor` iOS). */
export const DUCKED_FACTOR = 0.3;

const TOLERANCE = 0.0005;

/**
 * **BAISSER LE VOLUME D'UN LECTEUR TANT QU'UNE BAISSE TIENT, PUIS LE RENDRE** (jumelle de `PlaybackDuckLedger` iOS) :
 * le volume d'avant est retenu, celui qu'on écrit est le tiers du sien, et à la fin on rend EXACTEMENT le volume
 * retenu — sauf si l'utilisateur l'a changé entre-temps (il est alors le sien). Un lecteur silencieux n'est pas baissé.
 * Rend la fonction qui détache (et rend le volume si la baisse dure encore).
 */
export function followDucking(element: HTMLMediaElement, coordinator: MediaCoordinator): () => void {
  let entry: { readonly original: number; readonly applied: number } | null = null;
  const lower = (): void => {
    if (entry !== null || element.volume <= 0) return;
    const applied = element.volume * DUCKED_FACTOR;
    entry = { original: element.volume, applied };
    element.volume = applied;
  };
  const give = (): void => {
    if (entry === null) return;
    const { original, applied } = entry;
    entry = null;
    if (Math.abs(element.volume - applied) <= TOLERANCE) element.volume = original;
  };
  const apply = (): void => (coordinator.ducked() ? lower() : give());
  apply();
  const unsubscribe = coordinator.subscribeDuck(apply);
  return () => {
    unsubscribe();
    give();
  };
}
