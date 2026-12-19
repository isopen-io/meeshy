import { impact } from '@/lib/view/haptics';

import { MEESHY_MOTION_REBOUND } from './kit/meeshy-motion';

const reducedMotion = (): boolean =>
  typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function confirmSendGesture(slot: HTMLElement | null): void {
  impact('light');
  if (slot === null || reducedMotion() || typeof slot.animate !== 'function') return;
  slot.animate(
    MEESHY_MOTION_REBOUND.scales.map((scale) => ({ transform: `scale(${scale})` })),
    { duration: MEESHY_MOTION_REBOUND.durationMs, easing: 'ease-out' },
  );
}
