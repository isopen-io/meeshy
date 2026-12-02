import type { MeeshyGlassTone } from './meeshy-glass-recipe';

export type MeeshyProgressRingInk = 'onMedia' | 'themeInk';
export type MeeshyProgressRingDigitSize = 'micro' | 'small';

export type MeeshyProgressRingRecipeInput = {
  readonly progress?: number | null | undefined;
  readonly diameter?: number | undefined;
  readonly sweeps?: boolean | undefined;
  readonly showsPercent?: boolean | undefined;
  readonly hasCenter?: boolean | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly reduceMotion?: boolean | undefined;
  readonly increasedContrast?: boolean | undefined;
  readonly locale?: string | undefined;
};

export type MeeshyProgressRingRecipe = {
  readonly fraction: number | null;
  readonly diameter: number;
  readonly stroke: number;
  readonly radius: number;
  readonly innerDiameter: number;
  readonly arcFraction: number;
  readonly percent: number | null;
  readonly digits: number | null;
  readonly showsSign: boolean;
  readonly digitSize: MeeshyProgressRingDigitSize | null;
  readonly isIndeterminate: boolean;
  readonly sweeps: boolean;
  readonly spins: boolean;
  readonly trackOpacity: number;
  readonly ink: MeeshyProgressRingInk;
};

export const MEESHY_PROGRESS_RING = {
  defaultDiameter: 44,
  diameterMin: 10,
  diameterMax: 120,
  digitsMinDiameter: 22,
  signMinDiameter: 40,
  sweepFraction: 0.18,
  sweepSeconds: 1.1,
  transitionSeconds: 0.2,
  arcFloor: 0.001,
  trackOpacity: 0.3,
  trackOpacityHighContrast: 0.6,
  thinStroke: 1.5,
  strokeMin: 3,
  strokeMax: 6,
  strokeDivisor: 11,
} as const;

const bounded = (value: number, lower: number, upper: number): number => Math.min(Math.max(value, lower), upper);

export const meeshyProgressRingFraction = (value: number): number => (Number.isFinite(value) ? bounded(value, 0, 1) : 0);

export const meeshyProgressRingStroke = (diameter: number): number =>
  diameter < MEESHY_PROGRESS_RING.digitsMinDiameter
    ? MEESHY_PROGRESS_RING.thinStroke
    : bounded(Math.round(diameter / MEESHY_PROGRESS_RING.strokeDivisor), MEESHY_PROGRESS_RING.strokeMin, MEESHY_PROGRESS_RING.strokeMax);

export const meeshyProgressRingPercentText = (percent: number, locale?: string): string => {
  try {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(percent / 100);
  } catch {
    return `${percent} %`;
  }
};

export const meeshyProgressRingDigitsText = (digits: number, showsSign: boolean, locale?: string): string => {
  if (showsSign) return meeshyProgressRingPercentText(digits, locale);
  try {
    return new Intl.NumberFormat(locale).format(digits);
  } catch {
    return String(digits);
  }
};

export const meeshyProgressRingRecipe = (input: MeeshyProgressRingRecipeInput): MeeshyProgressRingRecipe => {
  const diameter = Number.isFinite(input.diameter ?? NaN)
    ? bounded(input.diameter ?? MEESHY_PROGRESS_RING.defaultDiameter, MEESHY_PROGRESS_RING.diameterMin, MEESHY_PROGRESS_RING.diameterMax)
    : MEESHY_PROGRESS_RING.diameterMin;
  const fraction = input.progress === undefined || input.progress === null ? null : meeshyProgressRingFraction(input.progress);
  const stroke = meeshyProgressRingStroke(diameter);
  const percent = fraction === null ? null : Math.round(fraction * 100);
  const showsDigits = percent !== null && input.showsPercent !== false && input.hasCenter !== true && diameter >= MEESHY_PROGRESS_RING.digitsMinDiameter;
  const isIndeterminate = fraction === null;
  const isSweeping = isIndeterminate || input.sweeps === true;
  return {
    fraction,
    diameter,
    stroke,
    radius: (diameter - stroke) / 2,
    innerDiameter: diameter - 2 * stroke,
    arcFraction: isIndeterminate ? MEESHY_PROGRESS_RING.sweepFraction : Math.max(fraction ?? 0, MEESHY_PROGRESS_RING.arcFloor),
    percent,
    digits: showsDigits ? percent : null,
    showsSign: showsDigits && diameter >= MEESHY_PROGRESS_RING.signMinDiameter,
    digitSize: showsDigits ? (diameter >= MEESHY_PROGRESS_RING.signMinDiameter ? 'small' : 'micro') : null,
    isIndeterminate,
    sweeps: isSweeping,
    spins: isSweeping && input.reduceMotion !== true,
    trackOpacity: input.increasedContrast === true ? MEESHY_PROGRESS_RING.trackOpacityHighContrast : MEESHY_PROGRESS_RING.trackOpacity,
    ink: input.tone === 'theme' ? 'themeInk' : 'onMedia',
  };
};
