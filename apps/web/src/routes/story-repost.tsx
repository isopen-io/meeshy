import { useMemo, useState, type ReactNode } from 'react';

import type { StoryActionRailHandlers } from '@/components/story-action-rail';
import type { RepostResult } from '@/lib/api/publication-repost';

import { PublicationActSheetLazy } from './publication-act-sheet-lazy';

export function useStoryRepost(params: {
  readonly storyId: string | undefined;
  readonly isMine: boolean;
  readonly announce: (message: string) => void;
  readonly repost?: (postId: string) => Promise<RepostResult>;
}): { readonly handlers: Pick<StoryActionRailHandlers, 'repost'>; readonly open: boolean; readonly sheet: ReactNode } {
  const { storyId, isMine, announce, repost } = params;
  const [pending, setPending] = useState<string | null>(null);

  const handlers = useMemo<Pick<StoryActionRailHandlers, 'repost'>>(
    () => (storyId === undefined || isMine ? {} : { repost: () => setPending(storyId) }),
    [storyId, isMine],
  );

  return {
    handlers,
    open: pending !== null,
    sheet:
      pending === null ? null : (
        <PublicationActSheetLazy kind="repost" postId={pending} announce={announce} repost={repost} onClose={() => setPending(null)} />
      ),
  };
}
