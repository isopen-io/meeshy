import { useCallback, useEffect, useMemo, useState } from 'react';

import type { CanvasDocument } from '@/lib/canvas/document';
import { chosenLanguages, hasOtherLanguages, type TranslatableContent } from '@/lib/feed/content-translation';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import { translatableStory } from '@/lib/stories/translatable-story';
import { useStandingLanguage } from '@/lib/translation/standing-choice';

export type StoryTranslation = {
  readonly content: TranslatableContent | undefined;
  /** La descente de TOUS les textes de la story ; vide ⇒ l'original. */
  readonly languages: readonly string[];
  readonly isSheetOpen: boolean;
  readonly setSheetOpen: (isOpen: boolean) => void;
  /** Ouvre la feuille ; absent ⇒ rien d'autre à montrer ni à demander. */
  readonly open: (() => void) | undefined;
};

/** LA TRADUCTION DE LA STORY LUE (#26316) — la version choisie sur elle, sinon ce que les réglages montrent. */
export function useStoryTranslation({
  story,
  scene,
  displayLanguages,
  hasAccount,
}: {
  readonly story: StoryPlaybackStory | undefined;
  readonly scene: { readonly document: CanvasDocument; readonly carrierStory: Pick<StoryPlaybackStory, 'id'> } | null;
  readonly displayLanguages: readonly string[];
  readonly hasAccount: boolean;
}): StoryTranslation {
  const [isSheetOpen, setSheetOpen] = useState(false);
  const storyId = story?.id;
  const content = useMemo(
    () => (story === undefined ? undefined : translatableStory(story, scene === null ? null : { document: scene.document, carrierId: scene.carrierStory.id })),
    [story, scene],
  );
  const chosen = useStandingLanguage(content);
  const languages = useMemo(() => chosenLanguages(chosen, content?.originalLanguage, displayLanguages), [chosen, content?.originalLanguage, displayLanguages]);
  const explore = useCallback(() => {
    if (storyId !== undefined) void import('@/lib/translation/sheet-opener').then(({ openTranslationSheet }) => openTranslationSheet(storyId));
  }, [storyId]);
  useEffect(() => setSheetOpen(false), [storyId]);
  return { content, languages, isSheetOpen, setSheetOpen, open: hasOtherLanguages(content, hasAccount) ? explore : undefined };
}
