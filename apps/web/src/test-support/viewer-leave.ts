import { act } from 'react';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';

/** La visionneuse sort en fondu (#21530) : son hôte n'est prévenu qu'à la fin. Ce témoin attend cette fin. */
export const viewerLeaves = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40));
  });
