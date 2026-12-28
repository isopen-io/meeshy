import { useEffect, useRef, useState } from 'react';
import { CAPTURE_COUNTDOWN_MS } from '@meeshy/shared/types/capture-limits';

import { impact } from './haptics';

export function captureCountdownSeconds(elapsedMs: number, limitMs: number | null | undefined): number | null {
  if (limitMs == null || elapsedMs < limitMs - CAPTURE_COUNTDOWN_MS) return null;
  return Math.max(0, Math.ceil((limitMs - elapsedMs) / 1000));
}

/** La part du plafond déjà prise, de 0 à 1 (jumelle de `CaptureCountdown.fraction`, iOS) ; sans plafond, rien à dessiner. */
export function captureFraction(elapsedMs: number, limitMs: number | null | undefined): number | null {
  if (limitMs == null || limitMs <= 0) return null;
  return Math.min(1, Math.max(0, elapsedMs / limitMs));
}

export type CaptureClock = {
  readonly now: () => number;
  readonly interval: (callback: () => void, ms: number) => () => void;
};

const TICK_MS = 250;

export const browserCaptureClock: CaptureClock = {
  now: () => Date.now(),
  interval: (callback, ms) => {
    const id = window.setInterval(callback, ms);
    return () => window.clearInterval(id);
  },
};

export function useElapsedWhile(active: boolean, clock: CaptureClock = browserCaptureClock): number {
  const [elapsedMs, setElapsedMs] = useState(0);
  const clockRef = useRef(clock);
  clockRef.current = clock;

  useEffect(() => {
    if (!active) {
      setElapsedMs(0);
      return;
    }
    const { now, interval } = clockRef.current;
    const startedAt = now();
    return interval(() => setElapsedMs(now() - startedAt), TICK_MS);
  }, [active]);

  return active ? elapsedMs : 0;
}

export function useCaptureLimitWatch({
  active,
  elapsedMs,
  limitMs,
  onReached,
}: {
  readonly active: boolean;
  readonly elapsedMs: number;
  readonly limitMs: number | null | undefined;
  readonly onReached: () => void;
}): number | null {
  const onReachedRef = useRef(onReached);
  onReachedRef.current = onReached;
  const reachedRef = useRef(false);
  const warnedRef = useRef(false);
  const remaining = active ? captureCountdownSeconds(elapsedMs, limitMs) : null;

  useEffect(() => {
    if (active) return;
    reachedRef.current = false;
    warnedRef.current = false;
  }, [active]);

  useEffect(() => {
    if (!active || limitMs == null) return;
    if (!warnedRef.current && remaining !== null) {
      warnedRef.current = true;
      impact('light');
    }
    if (reachedRef.current || elapsedMs < limitMs) return;
    reachedRef.current = true;
    onReachedRef.current();
  }, [active, elapsedMs, limitMs, remaining]);

  return remaining;
}
