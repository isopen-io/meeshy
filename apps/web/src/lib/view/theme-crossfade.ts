import type { TransitionHost } from '@/components/kit/meeshy-avatar-morph-scope';

import '@/styles/theme-crossfade.css';

import { prefersReducedMotion } from './reduced-motion';

const MARK = 'data-theme-crossfade';

export function crossfadeTheme(update: () => void, host: TransitionHost = document as unknown as TransitionHost): void {
  if (typeof host.startViewTransition !== 'function' || prefersReducedMotion()) {
    update();
    return;
  }
  const root = document.documentElement;
  root.setAttribute(MARK, '');
  const transition = host.startViewTransition(update);
  const clear = () => root.removeAttribute(MARK);
  void transition.finished.then(clear, clear);
}
