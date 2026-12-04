import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { useFreezeStoryWhile, type StoryFreezeControls } from './use-freeze-story-while';

/**
 * **UN APPEL GÈLE LA STORY** (#8727, jumelle de `PlaybackInterruption` iOS,
 * #8725) — tant qu'un appel vit, la minuterie de la story s'arrête (réduire
 * l'appel ne la relance pas : on revient à une story qu'on n'a pas vue défiler),
 * et elle reprend EN PLACE quand l'appel se termine. La règle du gel est
 * `useFreezeStoryWhile`, partagée avec la voix d'un talkie (#21129).
 */
export function useCallFreezesStory(controls: StoryFreezeControls): void {
  const live = useStore(callStore, (state) => isCallLive(state.call));
  useFreezeStoryWhile(live, controls);
}
