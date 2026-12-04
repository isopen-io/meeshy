import type { MeeshyGlassButtonSize } from './meeshy-glass-button-recipe';

export type MeeshyGlassPillPresence = 'shown' | 'withoutRow' | 'stowed';
export type MeeshyGlassPillLayout = 'hug' | { readonly spread: number };
export type MeeshyGlassPillSize = Extract<MeeshyGlassButtonSize, 48 | 44 | 40>;

export const MEESHY_GLASS_PILL_PRESENCES: readonly MeeshyGlassPillPresence[] = ['shown', 'withoutRow', 'stowed'];

export const meeshyGlassPillRecipe = {
  sizes: [48, 44, 40],
  restingHeight: 64,
  radius: 32,
  inset: 8,
  gap: 6,
  spreadVerticalInset: 10,
  spreadMaxWidth: 440,
  expandedMaxWidth: 560,
  overflow: 8,
  edgeFade: 8,
  dividerInset: 16,
  dividerHeight: 0.5,
  dividerOpacity: 0.14,
  sideMargin: 12,
  bottomGap: 12,
  minimumBottom: 28,
  hostMargin: 24,
  stowMs: 250,
  reducedStowMs: 150,
  reducedSizeMs: 200,
  sizeMs: 260,
  easing: [0.2, 0.9, 0.3, 1],
  tapTarget: 44,
} as const satisfies {
  readonly sizes: readonly MeeshyGlassPillSize[];
  readonly easing: readonly [number, number, number, number];
  readonly [key: string]: number | readonly number[];
};

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

export const meeshyGlassPillPlace = (hostWidth: number): number => Math.max(finite(hostWidth) - meeshyGlassPillRecipe.hostMargin, 0);

export type MeeshyGlassPillFitInput = {
  readonly availableWidth: number;
  readonly buttonCount: number;
  readonly primaryWidth?: number | null | undefined;
  readonly scale?: number | undefined;
};

export type MeeshyGlassPillFitResult = {
  readonly size: MeeshyGlassPillSize;
  readonly scrolls: boolean;
  readonly width: number;
};

export const meeshyGlassPillRequiredWidth = (input: {
  readonly buttonCount: number;
  readonly diameter: number;
  readonly primaryWidth?: number | null | undefined;
  readonly scale?: number | undefined;
}): number => {
  const scale = input.scale === undefined || !Number.isFinite(input.scale) || input.scale <= 0 ? 1 : input.scale;
  const buttons = Math.max(Math.trunc(finite(input.buttonCount)), 0);
  const primary = input.primaryWidth === null || input.primaryWidth === undefined ? null : Math.max(finite(input.primaryWidth), 0);
  const items = buttons + (primary === null ? 0 : 1);
  if (items === 0) return 0;
  const content = buttons * input.diameter + (primary ?? 0);
  return content + (items - 1) * meeshyGlassPillRecipe.gap * scale + 2 * meeshyGlassPillRecipe.inset * scale;
};

export const meeshyGlassPillFit = (input: MeeshyGlassPillFitInput): MeeshyGlassPillFitResult => {
  const place = Math.max(finite(input.availableWidth), 0);
  const fitting = meeshyGlassPillRecipe.sizes
    .map((size) => ({ size, width: meeshyGlassPillRequiredWidth({ buttonCount: input.buttonCount, diameter: size, primaryWidth: input.primaryWidth, scale: input.scale }) }))
    .find((candidate) => candidate.width <= place);
  if (fitting !== undefined) return { size: fitting.size, scrolls: false, width: fitting.width };
  return { size: 40, scrolls: input.buttonCount > 0, width: place };
};

export const meeshyGlassPillWidth = (input: {
  readonly layout: MeeshyGlassPillLayout;
  readonly hasAbove: boolean;
  readonly place: number;
  readonly naturalWidth: number;
  readonly expandedMaxWidth: number;
}): number => {
  if (input.hasAbove) return Math.min(input.place, input.expandedMaxWidth);
  if (input.layout === 'hug') return Math.min(input.place, input.naturalWidth);
  return Math.min(input.place, input.layout.spread);
};

export const meeshyGlassPillCarriesGlass = (input: {
  readonly hasButtons: boolean;
  readonly hasPrimary: boolean;
  readonly hasAbove: boolean;
  readonly showsRow: boolean;
  readonly rowMeasuresEmpty: boolean;
}): boolean => input.hasAbove || (input.showsRow && (input.hasPrimary || (input.hasButtons && !input.rowMeasuresEmpty)));

export const meeshyGlassPillBottomMargin = (input: { readonly safeBottom: number; readonly bottomGap: number; readonly minimumBottom: number }): number =>
  Math.max(input.safeBottom + input.bottomGap, input.minimumBottom);

export const meeshyGlassPillRowWidth = (widths: readonly number[], gap: number): number =>
  widths.length === 0 ? 0 : widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1);

const sequentialOffsets = (widths: readonly number[], gap: number): readonly number[] =>
  widths.map((_, index) => widths.slice(0, index).reduce((sum, width) => sum + width + gap, 0));

export const meeshyGlassPillRowOffsets = (input: { readonly widths: readonly number[]; readonly gap: number; readonly available: number; readonly spreads: boolean }): readonly number[] => {
  const { widths, gap, available, spreads } = input;
  if (widths.length === 0) return [];
  const canSpread = spreads && Number.isFinite(available) && meeshyGlassPillRowWidth(widths, 0) <= available;
  if (!canSpread) return sequentialOffsets(widths, gap);
  const slot = available / widths.length;
  return widths.map((width, index) => index * slot + (slot - width) / 2);
};

export const meeshyGlassPillPresenceRule = {
  duration: (reduceMotion: boolean): number => (reduceMotion ? meeshyGlassPillRecipe.reducedStowMs : meeshyGlassPillRecipe.stowMs) / 1000,
  leavesByItsEdge: (input: { readonly presence: MeeshyGlassPillPresence; readonly reduceMotion: boolean }): boolean => input.presence === 'stowed' && !input.reduceMotion,
  travel: (input: { readonly extent: number; readonly margin: number }): number => Math.max(finite(input.extent), 0) + input.margin,
  acceptsTouches: (input: { readonly presence: MeeshyGlassPillPresence; readonly stowedFor: number; readonly reduceMotion: boolean }): boolean => {
    if (input.presence !== 'stowed') return true;
    return input.stowedFor >= 0 && input.stowedFor < meeshyGlassPillPresenceRule.duration(input.reduceMotion);
  },
} as const;

export const meeshyGlassPillStep = (input: { readonly key: string; readonly index: number; readonly count: number; readonly rtl: boolean }): number | null => {
  const { key, index, count, rtl } = input;
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null;
  const forward = (key === 'ArrowRight') !== rtl;
  if (index < 0) return forward ? 0 : count - 1;
  return (index + (forward ? 1 : -1) + count) % count;
};

export type MeeshyGlassPillBox = { readonly width: number; readonly height: number };

export type MeeshyGlassPillMorphPlan =
  | { readonly kind: 'scale'; readonly ms: number; readonly from: string }
  | { readonly kind: 'fade'; readonly ms: number };

const MEASURE_NOISE = 0.5;

const isUsable = (box: MeeshyGlassPillBox): boolean => Number.isFinite(box.width) && Number.isFinite(box.height) && box.width > 0 && box.height > 0;

export const meeshyGlassPillMorph = (input: { readonly from: MeeshyGlassPillBox; readonly to: MeeshyGlassPillBox; readonly reduceMotion: boolean }): MeeshyGlassPillMorphPlan | null => {
  const { from, to, reduceMotion } = input;
  if (!isUsable(from) || !isUsable(to)) return null;
  if (Math.abs(from.width - to.width) < MEASURE_NOISE && Math.abs(from.height - to.height) < MEASURE_NOISE) return null;
  if (reduceMotion) return Math.abs(from.height - to.height) < MEASURE_NOISE ? null : { kind: 'fade', ms: meeshyGlassPillRecipe.reducedSizeMs };
  return { kind: 'scale', ms: meeshyGlassPillRecipe.sizeMs, from: `scale(${from.width / to.width}, ${from.height / to.height})` };
};

export const meeshyGlassPillEasing = (): string => `cubic-bezier(${meeshyGlassPillRecipe.easing.join(', ')})`;
