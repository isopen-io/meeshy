import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { meeshyGlassPillEasing, meeshyGlassPillMorph, type MeeshyGlassPillBox } from './meeshy-glass-pill-recipe';

export type MeeshyGlassPillMorphHandle = { readonly dispose: () => void };

const boxOf = (element: HTMLElement): MeeshyGlassPillBox => ({ width: element.offsetWidth, height: element.offsetHeight });

const seenBox = (skin: HTMLElement): MeeshyGlassPillBox => {
  const rect = skin.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
};

export function createMeeshyGlassPillMorph(box: HTMLElement, skin: HTMLElement): MeeshyGlassPillMorphHandle {
  let last: MeeshyGlassPillBox | null = null;
  let running: Animation | null = null;

  const play = (target: HTMLElement, frames: readonly Keyframe[], ms: number): void => {
    running?.cancel();
    const animation = target.animate([...frames], { duration: ms, easing: meeshyGlassPillEasing() });
    animation.finished?.catch(() => undefined);
    animation.onfinish = () => {
      if (running === animation) running = null;
    };
    running = animation;
  };

  const measure = (): void => {
    const to = boxOf(box);
    const from = last;
    last = to;
    if (from === null || typeof skin.animate !== 'function') return;
    const seen = running === null ? from : seenBox(skin);
    const plan = meeshyGlassPillMorph({ from: seen, to, reduceMotion: prefersReducedMotion() });
    if (plan === null) return;
    if (plan.kind === 'fade') play(box, [{ opacity: 0 }, { opacity: 1 }], plan.ms);
    else play(skin, [{ transform: plan.from }, { transform: 'none' }], plan.ms);
  };

  last = boxOf(box);
  const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  watch?.observe(box);

  return {
    dispose: () => {
      watch?.disconnect();
      running?.cancel();
      running = null;
    },
  };
}
