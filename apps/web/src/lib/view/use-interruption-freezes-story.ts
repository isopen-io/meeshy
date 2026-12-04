import type { MediaCoordinator } from './media-coordinator';

export function useInterruptionFreezesStory(
  _story: { readonly paused: boolean; readonly pause: () => void; readonly resume: () => void },
  _coordinator: MediaCoordinator,
): void {}
