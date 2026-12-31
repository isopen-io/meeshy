import { useEffect, useRef, type RefObject } from 'react';

import { backgroundEnvelopeVolume } from '@/lib/canvas/background-envelope';
import type { BackgroundTrack } from '@/lib/canvas/background-sound';

import type { SceneClockHandle } from './scene-clock';

export type BackgroundVolumeEnvelopeParams = {
  readonly ref: RefObject<HTMLAudioElement | null>;
  readonly track: BackgroundTrack;
  readonly playing: boolean;
  readonly clock: SceneClockHandle | null;
  readonly slideDurationMs?: number;
};

/**
 * LE VOLUME DE LA PISTE SUIT SON ENVELOPPE (#6923). Le temps vient de l'horloge
 * de la scène quand elle mène (pause et buffer la gèlent, donc le fondu aussi) ;
 * sinon il se compte trame par trame, en lecture seulement, et un seek le
 * repose. L'écriture va droit à l'élément : aucun rendu par trame.
 */
export function useBackgroundVolumeEnvelope(params: BackgroundVolumeEnvelopeParams): { readonly noteClip: (clipMs: number) => void } {
  const { ref, track, playing, clock, slideDurationMs } = params;
  const elapsedMs = useRef(0);
  const clipMs = useRef<number | undefined>(undefined);
  const latest = useRef(params);
  latest.current = params;

  const apply = (): void => {
    const el = ref.current;
    if (el === null) return;
    const { track: live, slideDurationMs: slide } = latest.current;
    const clip = live.fades?.clipMs ?? clipMs.current;
    const volume = backgroundEnvelopeVolume(elapsedMs.current, {
      target: live.volume,
      startOffsetMs: live.startOffsetMs,
      ...(slide === undefined ? {} : { slideDurationMs: slide }),
      ...(live.fades === undefined ? {} : { fades: { ...live.fades, ...(clip === undefined ? {} : { clipMs: clip }) } }),
    });
    if (el.volume !== volume) el.volume = volume;
  };

  useEffect(apply, [track.volume, track.startOffsetMs, track.fades, slideDurationMs]);

  const driven = clock !== null && clock.isDriving();

  useEffect(() => {
    if (clock === null) return;
    const settle = (t: number): void => {
      elapsedMs.current = Math.max(0, t) * 1000;
      apply();
    };
    const offSeek = clock.subscribeSeek(settle);
    const offTick = driven ? clock.subscribe(settle) : undefined;
    return () => {
      offSeek();
      offTick?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, driven]);

  useEffect(() => {
    if (driven || !playing) return;
    let previous = performance.now();
    let frame = 0;
    const tick = (now: number): void => {
      elapsedMs.current += Math.max(0, now - previous);
      previous = now;
      apply();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driven, playing]);

  return {
    noteClip: (ms) => {
      clipMs.current = ms;
      apply();
    },
  };
}
