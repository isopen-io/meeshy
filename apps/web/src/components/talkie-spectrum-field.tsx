import '@/styles/unified-map.css';
import { memo, useEffect, useRef, type CSSProperties } from 'react';

import { talkieLevelMeters, talkieWaveMirroredBarHeights, type TalkieLevelReading } from '@/lib/talkie/talkie-header-law';
import { startTalkieField, talkieFieldBandCount } from '@/lib/talkie/talkie-spectrum-field';

import { canvasInk, drawMeeshySpectrumBars, fitCanvas, MEESHY_SPECTRUM_BAR } from './kit/meeshy-talkie-spectrum';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const prefersReducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;

type FieldStyle = CSSProperties & Partial<Record<'--talkie-field-tint' | '--talkie-field-origin', string>>;

export const TalkieSpectrumField = memo(function TalkieSpectrumField({
  reading = talkieLevelMeters.outgoing,
  tint,
  origin,
}: {
  readonly reading?: TalkieLevelReading;
  readonly tint?: string;
  readonly origin?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const veilRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d') ?? null;
    const reduced = prefersReducedMotion();
    const ink = canvas === null ? 'currentColor' : canvasInk(canvas);
    const bar = MEESHY_SPECTRUM_BAR;
    return startTalkieField({
      reading,
      reduced,
      draw: (level, timeS) => {
        if (canvas === null || context === null) return;
        const { width, height } = fitCanvas(canvas, context);
        const count = talkieFieldBandCount({ width, barWidth: bar.width, gap: bar.gap });
        const span = count * bar.width + Math.max(count - 1, 0) * bar.gap;
        const heights = talkieWaveMirroredBarHeights({ level, barCount: count, timeS, minHeight: bar.width, maxHeight: height });
        drawMeeshySpectrumBars(context, { heights, bar, originX: Math.max((width - span) / 2, 0), height, strength: true, ink });
      },
      veil: (opacity) => {
        if (veilRef.current !== null) veilRef.current.style.opacity = opacity.toFixed(3);
      },
      schedule: (callback) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : 0),
      cancel: (handle) => {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle);
      },
    });
  }, [reading]);

  const style: FieldStyle = { ...(tint === undefined ? {} : { '--talkie-field-tint': tint }), ...(origin === undefined ? {} : { '--talkie-field-origin': origin }) };
  return (
    <span aria-hidden="true" data-talkie-field="" className="talkie-field" style={style}>
      <span ref={veilRef} className="talkie-field__veil" />
      <canvas ref={canvasRef} className="talkie-field__canvas" />
    </span>
  );
});
