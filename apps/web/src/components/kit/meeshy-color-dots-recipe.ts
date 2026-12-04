import type { ReactNode } from 'react';

import { contrastRatio } from './kit-color';
import type { MeeshyGlassTone } from './meeshy-glass-recipe';

export type MeeshyColorDotSize = 28 | 32;
export type MeeshyColorDotsLayout = 'wrap' | 'row';
export type MeeshyColorDotsInk = 'media' | 'theme';
export type MeeshyColorDotFill = { readonly solid: string } | { readonly gradient: readonly string[] } | 'hollow';
export type MeeshyColorDotsWords = { readonly position: (position: string, total: string) => string };
export type MeeshyColorDotsGlyphInk = 'on-media' | 'indigo' | 'group';

export type MeeshyColorDot = {
  readonly id: string;
  readonly fill: MeeshyColorDotFill;
  readonly name?: string | null | undefined;
  readonly glyph?: ReactNode;
  readonly data?: Readonly<Record<string, string>> | undefined;
};

export type MeeshyColorDotsMotion = {
  readonly ringEnterScale: number;
  readonly ringAnimationMs: number;
  readonly pressedRing: number;
  readonly hairline: number;
  readonly hairlineEmphasis: number;
  readonly disabled: number;
  readonly fadeStart: number;
};

export type MeeshyColorDotsRecipe = {
  readonly diameter: number;
  readonly cell: number;
  readonly inset: number;
  readonly ringGap: number;
  readonly ringWidth: number;
  readonly ringDiameter: number;
  readonly perRow: number;
  readonly rows: readonly number[];
  readonly scrolls: boolean;
  readonly ink: MeeshyColorDotsInk;
  readonly size: { readonly width: number; readonly height: number };
  readonly motion: MeeshyColorDotsMotion;
};

const CELL = 44;
const RING_GAP = 2;
const RING_WIDTH = 2;
const RING_ENTER_SCALE = 0.8;
const HAIRLINE_REST = 0.25;
const HAIRLINE_EMPHASIS = 0.6;
const PRESSED_RING = 0.5;

export const MEESHY_COLOR_DOTS_MOTION: MeeshyColorDotsMotion = {
  ringEnterScale: RING_ENTER_SCALE,
  ringAnimationMs: 200,
  pressedRing: PRESSED_RING,
  hairline: HAIRLINE_REST,
  hairlineEmphasis: HAIRLINE_EMPHASIS,
  disabled: 0.4,
  fadeStart: 0.82,
};

// harmony-exempt: les deux encres du glyphe, choisies au contraste WCAG ; elles ne sont pas du chrome
const GLYPH_INK = { 'on-media': '#ffffff', indigo: '#1e1b4b' } as const;

const extent = (cells: number, diameter: number): number => (cells > 0 ? cells * CELL - (CELL - diameter) : 0);

const columns = ({ count, available, diameter, layout }: { readonly count: number; readonly available: number; readonly diameter: number; readonly layout: MeeshyColorDotsLayout }): number => {
  if (count <= 0) return 0;
  if (layout === 'row' || !Number.isFinite(available)) return count;
  const fitting = Math.floor((Math.max(0, available) + CELL - diameter) / CELL);
  return Math.min(count, Math.max(1, fitting));
};

const split = (count: number, perRow: number): readonly number[] => {
  const full = Array.from({ length: Math.floor(count / perRow) }, () => perRow);
  const rest = count % perRow;
  return rest > 0 ? [...full, rest] : full;
};

export const meeshyColorDotsRecipe = ({ count, available, size, layout, tone }: { readonly count: number; readonly available: number; readonly size: MeeshyColorDotSize; readonly layout: MeeshyColorDotsLayout; readonly tone: MeeshyGlassTone }): MeeshyColorDotsRecipe => {
  const perRow = columns({ count, available, diameter: size, layout });
  const rows = count > 0 ? split(count, perRow) : [];
  return {
    diameter: size,
    cell: CELL,
    inset: (CELL - size) / 2,
    ringGap: RING_GAP,
    ringWidth: RING_WIDTH,
    ringDiameter: size + 2 * (RING_GAP + RING_WIDTH),
    perRow,
    rows,
    scrolls: layout === 'row' && count > 0 && extent(count, size) > available,
    ink: tone === 'theme' ? 'theme' : 'media',
    size: { width: extent(rows.length > 0 ? Math.max(...rows) : 0, size), height: extent(rows.length, size) },
    motion: MEESHY_COLOR_DOTS_MOTION,
  };
};

export const meeshyColorDotsRing = ({ isSelected, isPressed }: { readonly isSelected: boolean; readonly isPressed: boolean }): { readonly opacity: number; readonly scale: number } => ({
  opacity: isSelected ? 1 : isPressed ? PRESSED_RING : 0,
  scale: isSelected || isPressed ? 1 : RING_ENTER_SCALE,
});

export const meeshyColorDotsHairline = ({ isHovered, increasedContrast }: { readonly isHovered: boolean; readonly increasedContrast: boolean }): number =>
  isHovered || increasedContrast ? HAIRLINE_EMPHASIS : HAIRLINE_REST;

const sameFill = (a: MeeshyColorDotFill, b: MeeshyColorDotFill): boolean => {
  if (a === 'hollow' || b === 'hollow') return a === b;
  if ('solid' in a) return 'solid' in b && a.solid === b.solid;
  return 'gradient' in b && a.gradient.length === b.gradient.length && a.gradient.every((stop, index) => stop === b.gradient[index]);
};

const sameData = (a: MeeshyColorDot['data'], b: MeeshyColorDot['data']): boolean => {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

export const meeshyColorDotEquals = (a: MeeshyColorDot, b: MeeshyColorDot): boolean =>
  a === b || (a.id === b.id && (a.name ?? null) === (b.name ?? null) && a.glyph === b.glyph && sameFill(a.fill, b.fill) && sameData(a.data, b.data));

const stopsOf = (fill: MeeshyColorDotFill): readonly string[] => {
  if (fill === 'hollow') return [];
  return 'solid' in fill ? [fill.solid] : fill.gradient;
};

const worstContrast = (ink: string, stops: readonly string[]): number => Math.min(...stops.map((stop) => contrastRatio(ink, stop)));

export const meeshyColorDotsGlyphInk = (fill: MeeshyColorDotFill): MeeshyColorDotsGlyphInk => {
  const stops = stopsOf(fill);
  if (stops.length === 0) return 'group';
  return worstContrast(GLYPH_INK['on-media'], stops) >= worstContrast(GLYPH_INK.indigo, stops) ? 'on-media' : 'indigo';
};

export const meeshyColorDotsWords = ({ name, index, total, locale, words }: { readonly name: string | null | undefined; readonly index: number; readonly total: number; readonly locale?: string | undefined; readonly words: MeeshyColorDotsWords }): string => {
  if (typeof name === 'string' && name !== '') return name;
  const format = new Intl.NumberFormat(locale);
  return words.position(format.format(index + 1), format.format(total));
};

export const meeshyColorDotFillStyle = (fill: MeeshyColorDotFill): { readonly background: string } => {
  if (fill === 'hollow') return { background: 'transparent' };
  if ('solid' in fill) return { background: fill.solid };
  return { background: `linear-gradient(90deg, ${fill.gradient.join(', ')})` };
};
