import { useSyncExternalStore } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { type StoryFreezeControls, useStoryFreezeWhile } from './use-story-freeze-while';

/**
 * **LA VOIX D'UN TALKIE GÈLE LA STORY** (#21129, jumelle web de `PlaybackInterruption` iOS, #18820) — le lecteur de
 * story réclame le coordinateur avec une pause qui ne fait rien (`story-media-claim.ts`) : sans ce gel, la story
 * continuait d'avancer pendant la voix et l'on perdait la diapo. Tant que le coordinateur est interrompu, la
 * minuterie s'arrête ; elle repart en place à la fin de la dernière voix.
 */
export function useTalkieFreezesStory(
  controls: StoryFreezeControls & { readonly coordinator?: MediaCoordinator },
): void {
  const coordinator = controls.coordinator ?? mediaCoordinator;
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
  useStoryFreezeWhile(interrupted, controls);
}
