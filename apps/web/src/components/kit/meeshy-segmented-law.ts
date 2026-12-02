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
