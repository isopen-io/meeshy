import { useSyncExternalStore } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/** Une opération tient-elle la lecture en suspens (« Imager » ouvert, une séance vocale) ? */
export const useInterrupted = (coordinator: MediaCoordinator = mediaCoordinator): boolean =>
  useSyncExternalStore(coordinator.subscribeInterruption, coordinator.interrupted, () => false);
