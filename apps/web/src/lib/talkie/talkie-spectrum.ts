import { talkieWaveNormalized, type TalkieLevelReading } from './talkie-header-law';

const REST_FLOOR = 0.5;

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

export function spectrumFallbackLevel({ samples, fraction }: { readonly samples: readonly number[]; readonly fraction: number }): number {
  if (samples.length === 0) return 0;
  const low = Math.min(...samples);
  const high = Math.max(...samples);
  const at = clamp01(Number.isFinite(fraction) ? fraction : 0) * (samples.length - 1);
  const before = Math.floor(at);
  const after = Math.min(before + 1, samples.length - 1);
  const sample = (samples[before] ?? 0) + ((samples[after] ?? 0) - (samples[before] ?? 0)) * (at - before);
  return high === low ? REST_FLOOR : clamp01((sample - low) / (high - low));
}

export function spectrumRestLevel(params: { readonly samples: readonly number[]; readonly fraction: number }): number {
  return Math.max(REST_FLOOR, spectrumFallbackLevel(params));
}

type SpectrumClock = { readonly currentTime: number; readonly duration: number };
type SpectrumTap = { readonly rms: () => number; readonly release: () => void };

export type SpectrumReading = TalkieLevelReading & { readonly release: () => void; readonly retry: () => void };

export function createSpectrumReading({ element, samples, acquire }: {
  readonly element: SpectrumClock | null;
  readonly samples: () => readonly number[];
  readonly acquire: () => SpectrumTap | null;
}): SpectrumReading {
  let tap: SpectrumTap | null = null;
  let refused = false;
  return {
    level: () => {
      if (element === null) return 0;
      if (tap === null && !refused) {
        tap = acquire();
        refused = tap === null;
      }
      if (tap !== null) return talkieWaveNormalized(tap.rms());
      const fraction = Number.isFinite(element.duration) && element.duration > 0 ? element.currentTime / element.duration : 0;
      return spectrumFallbackLevel({ samples: samples(), fraction });
    },
    release: () => {
      tap?.release();
      tap = null;
    },
    retry: () => {
      refused = false;
    },
  };
}

type PlayEvents = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export function retrySpectrumOnPlay(element: PlayEvents | null, reading: Pick<SpectrumReading, 'retry'>): () => void {
  if (element === null) return () => undefined;
  const retry = (): void => reading.retry();
  element.addEventListener('play', retry);
  return () => element.removeEventListener('play', retry);
}

export function primeSpectrumReading({ reading, resume }: { readonly reading: Pick<SpectrumReading, 'retry'>; readonly resume: () => Promise<void> }): Promise<void> {
  return resume().then(
    () => reading.retry(),
    () => reading.retry(),
  );
}
