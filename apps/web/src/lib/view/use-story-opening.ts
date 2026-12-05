import { useCallback, useLayoutEffect, useRef } from 'react';

import { readSceneTransition, SCENE_TRANSITION_MS, sceneTransitionKeyframes } from '@/lib/canvas/scene-transition';
import { LAYER_MOTION_CURVE, LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

const REDUCED_OPENING: readonly Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];

export function useStoryOpening(params: { readonly storyId: string | undefined; readonly opening: unknown }): (element: HTMLElement | null) => void {
  const element = useRef<HTMLElement | null>(null);
  const opening = readSceneTransition(params.opening);

  useLayoutEffect(() => {
    const target = element.current;
    if (target === null || opening === null || typeof target.animate !== 'function') return;
    const reduced = prefersReducedMotion();
    const animation = target.animate(reduced ? [...REDUCED_OPENING] : [...sceneTransitionKeyframes(opening, 'opening')], {
      duration: reduced ? LAYER_MOTION_MS : SCENE_TRANSITION_MS,
      easing: LAYER_MOTION_CURVE,
    });
    return () => animation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.storyId]);

  return useCallback((node: HTMLElement | null) => {
    element.current = node;
  }, []);
}
