import '@/styles/kit-progress-ring.css';
import { memo, useId, type CSSProperties, type ReactNode } from 'react';

import { useMeeshyGlassHost } from './meeshy-glass-tone';
import type { MeeshyGlassTone } from './meeshy-glass-recipe';
import {
  MEESHY_PROGRESS_RING,
  meeshyProgressRingDigitsText,
  meeshyProgressRingRecipe,
  meeshyProgressRingPercentText,
  type MeeshyProgressRingRecipe,
} from './meeshy-progress-ring-recipe';

export * from './meeshy-progress-ring-recipe';

export type MeeshyProgressRingTint = 'ink' | { readonly solid: string } | { readonly gradient: readonly string[] };

export type MeeshyProgressRingProps = {
  readonly progress?: number | null | undefined;
  readonly label: string | null;
  readonly valueText?: string | undefined;
  readonly busyText?: string | undefined;
  readonly diameter?: number | undefined;
  readonly tint?: MeeshyProgressRingTint | undefined;
  readonly showsPercent?: boolean | undefined;
  readonly sweeps?: boolean | undefined;
  readonly scrim?: boolean | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly locale?: string | undefined;
  readonly children?: ReactNode;
};

const INK: Readonly<Record<'onMedia' | 'themeInk', string>> = {
  onMedia: 'var(--ios-on-media)',
  themeInk: 'var(--color-ios-ink)',
};

const matches = (query: string): boolean => {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  } catch {
    return false;
  }
};

const paintOf = (tint: MeeshyProgressRingTint, ink: string, gradientId: string): { readonly fill: string; readonly track: string } => {
  if (tint === 'ink') return { fill: ink, track: ink };
  if ('solid' in tint) return { fill: tint.solid, track: tint.solid };
  return { fill: `url(#${gradientId})`, track: tint.gradient[0] ?? ink };
};

const gradientStops = (tint: MeeshyProgressRingTint): readonly string[] => (typeof tint === 'object' && 'gradient' in tint ? tint.gradient : []);

const spokenValueOf = (recipe: MeeshyProgressRingRecipe, valueText: string | undefined, busyText: string, locale: string | undefined): string => {
  if (valueText !== undefined && valueText !== '') return valueText;
  if (recipe.percent === null) return busyText;
  return meeshyProgressRingPercentText(recipe.percent, locale);
};

export const MeeshyProgressRing = memo(function MeeshyProgressRing({
  progress,
  label,
  valueText,
  busyText = 'En cours',
  diameter,
  tint = 'ink',
  showsPercent,
  sweeps,
  scrim = false,
  tone,
  locale,
  children,
}: MeeshyProgressRingProps) {
  const host = useMeeshyGlassHost();
  const reduceMotion = matches('(prefers-reduced-motion: reduce)');
  const recipe = meeshyProgressRingRecipe({
    progress,
    diameter,
    sweeps,
    showsPercent,
    hasCenter: children !== undefined && children !== null && children !== false,
    tone: tone ?? host.tone,
    reduceMotion,
    increasedContrast: matches('(prefers-contrast: more)'),
    locale,
  });
  const ink = INK[recipe.ink];
  const gradientId = `kit-progress-ring-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const paint = paintOf(tint, ink, gradientId);
  const stops = gradientStops(tint);
  const hasCenter = children !== undefined && children !== null && children !== false;
  const spoken = spokenValueOf(recipe, valueText, busyText, locale);
  const ariaProps = recipe.isIndeterminate
    ? { 'aria-valuetext': spoken }
    : { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': recipe.percent ?? 0, 'aria-valuetext': spoken };
  const style = {
    '--kit-progress-ring-ink': ink,
    width: recipe.diameter,
    height: recipe.diameter,
  } as CSSProperties;
  const center = {
    width: recipe.innerDiameter,
    height: recipe.innerDiameter,
  } as CSSProperties;
  const arcStyle = { stroke: paint.fill } as CSSProperties;
  const trackStyle = { stroke: paint.track, opacity: recipe.trackOpacity } as CSSProperties;
  const common = { cx: recipe.diameter / 2, cy: recipe.diameter / 2, r: recipe.radius, strokeWidth: recipe.stroke } as const;
  return (
    <div
      className="kit-progress-ring"
      data-kit-progress-ring=""
      data-form={recipe.isIndeterminate ? 'indeterminate' : 'determinate'}
      {...(label === null ? { 'aria-hidden': 'true' } : { role: 'progressbar', 'aria-label': label, ...ariaProps })}
      style={style}
    >
      {scrim ? <span className="kit-progress-ring__scrim" aria-hidden="true" /> : null}
      <svg className="kit-progress-ring__svg" width={recipe.diameter} height={recipe.diameter} viewBox={`0 0 ${recipe.diameter} ${recipe.diameter}`} aria-hidden="true">
        {stops.length > 0 ? (
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              {stops.map((stop, index) => (
                <stop key={`${index}-${stop}`} offset={stops.length === 1 ? 1 : index / (stops.length - 1)} stopColor={stop} />
              ))}
            </linearGradient>
          </defs>
        ) : null}
        <circle className="kit-progress-ring__track" {...common} fill="none" style={trackStyle} />
        {recipe.isIndeterminate ? null : (
          <circle
            className="kit-progress-ring__arc"
            data-kit-progress-ring-arc=""
            {...(reduceMotion ? {} : { 'data-animates': '' })}
            {...common}
            fill="none"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${recipe.arcFraction * 100} 100`}
            style={arcStyle}
          />
        )}
      </svg>
      {recipe.sweeps ? (
        <svg
          className="kit-progress-ring__sweep"
          data-kit-progress-ring-sweep=""
          {...(recipe.spins ? { 'data-spins': '' } : {})}
          width={recipe.diameter}
          height={recipe.diameter}
          viewBox={`0 0 ${recipe.diameter} ${recipe.diameter}`}
          aria-hidden="true"
        >
          <circle {...common} fill="none" strokeLinecap="round" pathLength={100} strokeDasharray={`${MEESHY_PROGRESS_RING.sweepFraction * 100} 100`} style={arcStyle} />
        </svg>
      ) : null}
      {hasCenter ? (
        <span className="kit-progress-ring__center" aria-hidden="true" style={center}>
          {children}
        </span>
      ) : null}
      {!hasCenter && recipe.digits !== null && recipe.digitSize !== null ? (
        <span
          className={`kit-progress-ring__digits kit-progress-ring__digits--${recipe.digitSize}`}
          data-kit-progress-ring-digits=""
          aria-hidden="true"
          style={center}
        >
          {meeshyProgressRingDigitsText(recipe.digits, recipe.showsSign, locale)}
        </span>
      ) : null}
    </div>
  );
});
