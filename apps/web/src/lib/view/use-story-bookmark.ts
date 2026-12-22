import { useMemo } from 'react';

import { postGestureRefusalText } from '@/lib/api/feed-gestures';
import { storyBookmarkAction } from '@/lib/api/query-stories';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import type { StoryActionRailHandlers } from '@/components/story-action-rail';

export type StoryBookmarkHandlers = Pick<StoryActionRailHandlers, 'bookmark'>;

/**
 * **LE MARQUE-PAGE DU LECTEUR DE STORIES, CÔTÉ HÔTE** (#22636) — le geste du
 * fil (`performPostGesture`, `kind: 'bookmark'`) sur l'instance PARTAGÉE du
 * cache : optimiste, refus défait et DIT, panne passagère annoncée. Il part de
 * l'état que le lecteur PEINT (`isBookmarkedByMe` de la story regardée) quand
 * aucune caisse de cartes ne tient la story ; le pont `story-card-sync.ts`
 * porte la bascule jusqu'au corpus et à la fiche, donc le rail se remplit sans
 * état local.
 */
export function useStoryBookmark(params: {
  readonly story: StoryPlaybackStory | undefined;
  readonly language: InterfaceLanguage;
  readonly announce: (text: string) => void;
}): StoryBookmarkHandlers {
  const { story, language, announce } = params;
  const storyId = story?.id;
  const current = story?.isBookmarkedByMe === true;
  return useMemo<StoryBookmarkHandlers>(() => {
    if (storyId === undefined) return {};
    return {
      bookmark: () => {
        void storyBookmarkAction(storyId, current).then((result) => {
          if (!result.ok) announce(postGestureRefusalText(language, result));
          else if (result.notice !== undefined) announce(translate(language, result.notice));
        });
      },
    };
  }, [storyId, current, language, announce]);
}
