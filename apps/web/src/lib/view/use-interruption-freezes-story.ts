import { useSyncExternalStore } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';
import { useFreezeStoryWhile, type StoryFreezeControls } from './use-freeze-story-while';

/**
 * **LA VOIX D'UN TALKIE FIGE LA STORY** (#21129, jumelle web de `PlaybackInterruption` iOS, #18820) — la réclamation
 * du lecteur de story (`useStoryMediaClaim`) a une pause qui ne fait rien, car la story suit sa propre minuterie : le
 * coordinateur, interrompu par le bandeau du talkie (#18822), ne pouvait donc pas l'arrêter, et la diapo passait sous
 * la voix. Tant que `interrupted()` est vrai, la story se fige, puis repart à sa place à la fin de la dernière voix.
 */
export function useInterruptionFreezesStory(
  controls: StoryFreezeControls,
  coordinator: MediaCoordinator = mediaCoordinator,
): void {
  const interrupted = useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, coordinator.interrupted);
  useFreezeStoryWhile(interrupted, controls);
}
