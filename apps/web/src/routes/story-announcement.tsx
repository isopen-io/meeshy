import type { CSSProperties } from 'react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

export const STORY_NOTICE_MS = 3000;

const CAPSULE_SHIFT = { '--layer-shift': '0 -6px' } as CSSProperties;

export function StoryAnnouncement({ text }: { readonly text: string }) {
  const shown = useLayerPresence(text === '' ? null : text);
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {text}
      </p>
      {shown.value === null ? null : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 flex justify-center px-4"
          style={{ top: 'calc(var(--safe-top, 0px) + 64px)', zIndex: 3 }}
        >
          <MeeshyGlass
            as="p"
            data-story-notice-capsule=""
            className="rounded-full px-3 py-1 text-mini text-on-media"
            {...layerMotion(shown.leaving, CAPSULE_SHIFT)}
          >
            {shown.value}
          </MeeshyGlass>
        </div>
      )}
    </>
  );
}
