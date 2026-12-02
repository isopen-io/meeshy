export type MeeshySegmentedKey = 'left' | 'right' | 'home' | 'end' | 'space';

export type MeeshySegmentedRow = readonly number[];

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

const widthAt = (widths: readonly number[], index: number): number => widths[index] ?? 0;

const wrapped = (index: number, count: number, delta: number): number => (((index + delta) % count) + count) % count;

export const renderableOptions = <T>(options: readonly T[]): readonly T[] =>
  options.length >= MIN_OPTIONS && options.length <= MAX_OPTIONS ? options : [];

export const tapChangesSelection = (input: {
  readonly current: number | null;
  readonly target: number;
  readonly isEnabled: boolean;
}): boolean => input.isEnabled && input.current !== input.target;

export const nextSegmentIndex = (input: {
  readonly key: string;
  readonly index: number;
  readonly count: number;
  readonly rtl: boolean;
}): number | null => {
  if (input.count <= 0) return null;
  const forward = input.rtl ? -1 : 1;
  if (input.key === 'right') return wrapped(input.index, input.count, forward);
  if (input.key === 'left') return wrapped(input.index, input.count, -forward);
  if (input.key === 'home') return 0;
  if (input.key === 'end') return input.count - 1;
  return null;
};

const rowIndices = (widths: readonly number[], available: number): readonly (readonly number[])[] =>
  widths.reduce<readonly (readonly number[])[]>((rows, width, index) => {
    const last = rows[rows.length - 1];
    const fits = last !== undefined && sum(last.map((member) => widthAt(widths, member))) + width <= available;
    return fits ? [...rows.slice(0, -1), [...last, index]] : [...rows, [index]];
  }, []);

const share = (widths: readonly number[], available: number, fixed: ReadonlySet<number>): readonly number[] => {
  const free = widths.flatMap((_, index) => (fixed.has(index) ? [] : [index]));
  const fixedSum = sum([...fixed].map((index) => widthAt(widths, index)));
  const each = free.length === 0 ? 0 : (available - fixedSum) / free.length;
  const overflowing = free.filter((index) => widthAt(widths, index) > each);
  if (overflowing.length > 0) return share(widths, available, new Set([...fixed, ...overflowing]));
  return widths.map((width, index) => (fixed.has(index) ? width : each));
};

export const partitionSegments = (input: {
  readonly widths: readonly number[];
  readonly available: number;
}): readonly MeeshySegmentedRow[] =>
  rowIndices(input.widths, input.available).map((row) =>
    share(
      row.map((index) => widthAt(input.widths, index)),
      input.available,
      new Set(),
    ),
  );

export type MeeshySegmentedTravel = 'forward' | 'backward' | 'none';

export type MeeshySegmentedSpan = { readonly minX: number; readonly maxX: number };

export const SEGMENTED_DROP_LEAD = 0.6;

const unit = (value: number): number => Math.min(Math.max(value, 0), 1);

export const segmentTravel = (from: number | null, to: number | null): MeeshySegmentedTravel => {
  if (from === null || to === null || from === to) return 'none';
  return to > from ? 'forward' : 'backward';
};

export const isSingleSegmentRow = (tops: readonly number[]): boolean => {
  const first = tops[0];
  return first !== undefined && tops.every((top) => Math.abs(top - first) < 0.5);
};

const distanceTo = (x: number, span: MeeshySegmentedSpan): number => {
  if (x < span.minX) return span.minX - x;
  if (x > span.maxX) return x - span.maxX;
  return 0;
};

export const dragTargetIndex = (input: { readonly x: number; readonly spans: readonly MeeshySegmentedSpan[] }): number | null => {
  if (!Number.isFinite(input.x)) return null;
  return input.spans.reduce<number | null>((best, span, index) => {
    const bestSpan = best === null ? undefined : input.spans[best];
    return bestSpan === undefined || distanceTo(input.x, span) < distanceTo(input.x, bestSpan) ? index : best;
  }, null);
};

export const dropSpan = (input: {
  readonly from: MeeshySegmentedSpan;
  readonly to: MeeshySegmentedSpan;
  readonly progress: number;
}): MeeshySegmentedSpan => {
  const progress = Number.isFinite(input.progress) ? input.progress : 1;
  const lead = unit(progress / SEGMENTED_DROP_LEAD);
  const trail = unit((progress - (1 - SEGMENTED_DROP_LEAD)) / SEGMENTED_DROP_LEAD);
  const forward = input.to.minX >= input.from.minX;
  return {
    minX: input.from.minX + (input.to.minX - input.from.minX) * (forward ? trail : lead),
    maxX: input.from.maxX + (input.to.maxX - input.from.maxX) * (forward ? lead : trail),
  };
};
