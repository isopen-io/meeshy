import { useCallback, useMemo, useState, type ReactNode } from 'react';

import type { StoryActionRailHandlers } from '@/components/story-action-rail';
import type { RepostResult } from '@/lib/api/publication-repost';
import { repostAction } from '@/lib/api/query';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { PublicationActSheetLazy } from './publication-act-sheet-lazy';

export function useStoryRepost(params: {
  readonly storyId: string | undefined;
  readonly isMine: boolean;
  readonly announce: (message: string) => void;
  readonly repost?: (postId: string) => Promise<RepostResult>;
}): { readonly handlers: Pick<StoryActionRailHandlers, 'repost'>; readonly open: boolean; readonly sheet: ReactNode } {
  const { storyId, isMine, announce } = params;
  const repost = params.repost ?? repostAction;
  const [pending, setPending] = useState<string | null>(null);

  const confirm = useCallback(() => {
    if (pending === null) return;
    setPending(null);
    void repost(pending).then((result) => {
      const key = result.ok ? (result.notice ?? 'feed.post.repost.success') : result.message;
      announce(translate(currentInterfaceLanguage(), key));
    });
  }, [pending, repost, announce]);

  const handlers = useMemo<Pick<StoryActionRailHandlers, 'repost'>>(
    () => (storyId === undefined || isMine ? {} : { repost: () => setPending(storyId) }),
    [storyId, isMine],
  );

  return {
    handlers,
    open: pending !== null,
    sheet: pending === null ? null : <PublicationActSheetLazy kind="repost" postId={pending} onConfirm={confirm} onClose={() => setPending(null)} />,
  };
}
