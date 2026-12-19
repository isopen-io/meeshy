import { useCallback, useEffect, useState } from 'react';

const STEP = 1 / 50;
const PLAY_BROKEN = 'meeshy:play-broken';

const isBrokenPlay = (reason: unknown): boolean => {
  const name = typeof reason === 'object' && reason !== null && 'name' in reason ? String(reason.name) : '';
  return name !== 'AbortError' && name !== 'NotAllowedError';
};

const total = (element: HTMLMediaElement, fallback: number): number => (Number.isFinite(element.duration) && element.duration > 0 ? element.duration : fallback);

export type ElementPlayback = {
  readonly isPlaying: boolean;
  readonly waiting: boolean;
  readonly failed: boolean;
  readonly progress: number;
  readonly position: number;
  readonly duration: number;
  readonly rate: number;
  readonly toggle: () => void;
  readonly seek: (seconds: number) => void;
  readonly setRate: (rate: number) => void;
};

type Snapshot = Pick<ElementPlayback, 'isPlaying' | 'waiting' | 'failed' | 'progress' | 'position' | 'duration' | 'rate'>;

const RESTING: Snapshot = { isPlaying: false, waiting: false, failed: false, progress: 0, position: 0, duration: 0, rate: 1 };

export function useElementPlayback(element: HTMLMediaElement | null, fallbackDuration = 0): ElementPlayback {
  const [state, setState] = useState<Snapshot>(RESTING);

  useEffect(() => {
    if (element === null) {
      setState(RESTING);
      return undefined;
    }
    const read = (waiting: boolean | null, failed: boolean | null = null): void =>
      setState((current) => {
        const duration = total(element, fallbackDuration);
        const raw = duration > 0 ? Math.min(1, element.currentTime / duration) : 0;
        const settled = element.paused || element.ended;
        const next: Snapshot = {
          isPlaying: !element.paused && !element.ended,
          waiting: waiting ?? current.waiting,
          failed: failed ?? current.failed,
          progress: settled || Math.abs(raw - current.progress) >= STEP ? raw : current.progress,
          position: Math.floor(element.currentTime),
          duration,
          rate: element.playbackRate,
        };
        return (Object.keys(next) as readonly (keyof Snapshot)[]).every((key) => next[key] === current[key]) ? current : next;
      });
    const flowing = (): void => read(false);
    const waiting = (): void => read(true);
    const same = (): void => read(null);
    const broken = (): void => read(false, true);
    const mended = (): void => read(false, false);
    const reloading = (): void => read(null, false);
    const events: readonly (readonly [string, () => void])[] = [
      ['play', same],
      ['pause', flowing],
      ['ended', flowing],
      ['error', broken],
      [PLAY_BROKEN, broken],
      ['loadstart', reloading],
      ['playing', mended],
      ['canplay', flowing],
      ['timeupdate', flowing],
      ['seeked', same],
      ['durationchange', same],
      ['loadedmetadata', same],
      ['ratechange', same],
      ['waiting', waiting],
      ['stalled', waiting],
    ];
    events.forEach(([type, listener]) => element.addEventListener(type, listener));
    same();
    return () => events.forEach(([type, listener]) => element.removeEventListener(type, listener));
  }, [element, fallbackDuration]);

  const toggle = useCallback((): void => {
    if (element === null) return;
    if (!element.paused && !element.ended) {
      element.pause();
      return;
    }
    if (state.failed) element.load();
    void element.play().catch((reason: unknown) => {
      if (isBrokenPlay(reason)) element.dispatchEvent(new Event(PLAY_BROKEN));
    });
  }, [element, state.failed]);

  const seek = useCallback(
    (seconds: number): void => {
      if (element === null || !Number.isFinite(seconds)) return;
      const duration = total(element, fallbackDuration);
      element.currentTime = duration > 0 ? Math.min(duration, Math.max(0, seconds)) : Math.max(0, seconds);
      element.dispatchEvent(new Event('timeupdate'));
    },
    [element, fallbackDuration],
  );

  const setRate = useCallback(
    (rate: number): void => {
      if (element !== null) element.playbackRate = rate;
    },
    [element],
  );

  return { ...state, toggle, seek, setRate };
}
