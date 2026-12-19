import { useMemo } from 'react';

import type { StoryActionRailHandlers } from '@/components/story-action-rail';
import type { StoryPlaybackStory } from '@/lib/stories/playback';

import { openStorySendSheet } from './open-story-send';
import { useSendSheetOpen } from './use-send-sheet-open';

/**
 * **« ENVOYER » DU RAIL D'UNE STORY** (#8884) — la loi du rail déclarait
 * `showsForward` pour toute story et aucun hôte ne remettait de gestionnaire :
 * le bouton n'existait donc pas (loi 4). Il ouvre la feuille d'envoi COMMUNE —
 * une personne, plusieurs, un groupe, ou une publication — avec la story
 * regardée ; le lecteur ne monte jamais sa propre feuille.
 *
 * `sheetOpen` est l'état de la feuille, pour que le lecteur fasse boucler la
 * story dessous (`resolveStoryPlaybackHold`, #9821) : elle n'avance pas
 * pendant qu'on choisit à qui l'envoyer.
 *
 * « Partager » n'est plus un bouton du rail ni du menu (#21307) : sur MA
 * story, le geste qui remet le fichier composé (`shareOut`) devient le
 * « Partager » de la feuille d'envoi.
 */
export type StorySend = {
  readonly handlers: Pick<StoryActionRailHandlers, 'forward'>;
  readonly sheetOpen: boolean;
};

export function useStorySend(story: StoryPlaybackStory | undefined, extras: { readonly shareOut?: (() => void) | undefined } = {}): StorySend {
  const sheetOpen = useSendSheetOpen();
  const { shareOut } = extras;
  const handlers = useMemo<StorySend['handlers']>(
    () => (story === undefined ? {} : { forward: () => void openStorySendSheet(story, shareOut === undefined ? {} : { shareOut }) }),
    [story, shareOut],
  );
  return { handlers, sheetOpen };
}
