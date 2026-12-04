import { useStore } from 'zustand/react';

import { callStore, isCallLive } from '@/lib/calls/call-store';

import { type StoryFreezeControls, useStoryFreezeWhile } from './use-story-freeze-while';

/**
 * **UN APPEL GÈLE LA STORY** (#8727, jumelle de `PlaybackInterruption` iOS,
 * #8725) — tant qu'un appel vit, la minuterie de la story s'arrête (réduire
 * l'appel ne la relance pas : on revient à une story qu'on n'a pas vue défiler),
 * et elle reprend EN PLACE quand l'appel se termine. On ne reprend qu'une
 * pause qu'on a soi-même posée : une pause voulue par l'utilisateur survit à
 * l'appel. Même forme que `useStoryHiddenTabPause`.
 */
export function useCallFreezesStory(controls: StoryFreezeControls): void {
  const live = useStore(callStore, (state) => isCallLive(state.call));
  useStoryFreezeWhile(live, controls);
}
