import '@/styles/kit-segmented.css';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';

import { impact } from '@/lib/view/haptics';

import { nextSegmentIndex, renderableOptions, tapChangesSelection, type MeeshySegmentedKey } from './meeshy-segmented-law';

export type MeeshySegmentedId = string | number;

export type MeeshySegmentedOption<T extends MeeshySegmentedId = MeeshySegmentedId> = {
  readonly id: T;
  readonly title: string;
  readonly label?: string | undefined;
  readonly controls?: string | undefined;
};

export type MeeshySegmentedRole = 'choice' | 'tabs';
export type MeeshySegmentedTone = 'media' | 'theme';

export type MeeshySegmentedProps<T extends MeeshySegmentedId = MeeshySegmentedId> = {
  readonly label?: string | undefined;
  readonly labelledBy?: string | undefined;
  readonly value: T | null | undefined;
  readonly onChange: (value: T) => void;
  readonly options: readonly MeeshySegmentedOption<T>[];
  readonly role?: MeeshySegmentedRole | undefined;
  readonly tone?: MeeshySegmentedTone | undefined;
  readonly disabled?: boolean | undefined;
  readonly pressed?: T | undefined;
  readonly className?: string | undefined;
};

const KEY_NAMES: ReadonlyMap<string, MeeshySegmentedKey> = new Map<string, MeeshySegmentedKey>([
  ['ArrowRight', 'right'],
  ['ArrowLeft', 'left'],
  ['ArrowDown', 'right'],
  ['ArrowUp', 'left'],
  ['Home', 'home'],
  ['End', 'end'],
]);

const isRtl = (element: HTMLElement): boolean => {
  const declared = element.closest('[dir]')?.getAttribute('dir');
  return declared === undefined || declared === null ? getComputedStyle(element).direction === 'rtl' : declared === 'rtl';
};

const VERTICAL_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp']);

type SegmentProps = {
  readonly option: MeeshySegmentedOption;
  readonly index: number;
  readonly role: MeeshySegmentedRole;
  readonly isCurrent: boolean;
  readonly isPressed: boolean;
  readonly isTabStop: boolean;
  readonly disabled: boolean;
  readonly pick: (index: number) => void;
  readonly register: (index: number, element: HTMLButtonElement | null) => void;
};

function Segment({ option, index, role, isCurrent, isPressed, isTabStop, disabled, pick, register }: SegmentProps) {
  const isTabs = role === 'tabs';
  return (
    <button
      ref={(element: HTMLButtonElement | null) => register(index, element)}
      type="button"
      role={isTabs ? 'tab' : 'radio'}
      {...(isTabs ? { 'aria-selected': isCurrent } : { 'aria-checked': isCurrent })}
      aria-controls={option.controls}
      aria-label={option.label}
      tabIndex={isTabStop ? 0 : -1}
      disabled={disabled}
      data-pressed={isPressed && !isCurrent ? '' : undefined}
      className="kit-seg__face"
      onClick={() => pick(index)}
    >
      {option.title}
    </button>
  );
}

const MemoSegment = memo(Segment);

export function MeeshySegmented<T extends MeeshySegmentedId = MeeshySegmentedId>({
  label,
  labelledBy,
  value,
  onChange,
  options,
  role = 'choice',
  tone = 'media',
  disabled = false,
  pressed,
  className,
}: MeeshySegmentedProps<T>) {
  const rendered = renderableOptions(options);
  const ids = rendered.map((option) => option.id);
  const currentIndex = ids.findIndex((id) => id === value);
  const current = currentIndex < 0 ? null : currentIndex;
  const pressedIndex = ids.findIndex((id) => id === pressed);

  const track = useRef<HTMLDivElement | null>(null);
  const segments = useRef<(HTMLButtonElement | null)[]>([]);
  const latest = useRef({ onChange, ids, current, disabled });
  latest.current = { onChange, ids, current, disabled };

  const register = useCallback((index: number, element: HTMLButtonElement | null) => {
    segments.current[index] = element;
  }, []);

  const pick = useCallback((index: number) => {
    const { onChange: change, ids: all, current: now, disabled: off } = latest.current;
    if (!tapChangesSelection({ current: now, target: index, isEnabled: !off })) return;
    const target = all[index];
    if (target === undefined) return;
    impact('light');
    change(target);
  }, []);

  const place = useCallback(() => {
    const element = track.current;
    const index = latest.current.current;
    const segment = index === null ? undefined : segments.current[index];
    if (element === null || segment === null || segment === undefined) {
      element?.removeAttribute('data-placed');
      return;
    }
    const rtl = isRtl(element);
    const start = rtl ? element.clientWidth - segment.offsetLeft - segment.offsetWidth : segment.offsetLeft;
    element.style.setProperty('--kit-seg-x', `${start}px`);
    element.style.setProperty('--kit-seg-y', `${segment.offsetTop}px`);
    element.style.setProperty('--kit-seg-w', `${segment.offsetWidth}px`);
    element.style.setProperty('--kit-seg-h', `${segment.offsetHeight}px`);
    element.style.setProperty('--kit-seg-dir', rtl ? '-1' : '1');
    element.setAttribute('data-placed', '');
  }, []);

  useLayoutEffect(() => {
    place();
  }, [current, rendered.length, place]);

  useEffect(() => {
    const element = track.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => place());
    observer.observe(element);
    return () => observer.disconnect();
  }, [place]);

  if (rendered.length === 0) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = KEY_NAMES.get(event.key);
    const from = segments.current.findIndex((element) => element !== null && element === event.target);
    if (key === undefined || from < 0) return;
    const rtl = isRtl(event.currentTarget) && !VERTICAL_KEYS.has(event.key);
    const target = nextSegmentIndex({ key, index: from, count: ids.length, rtl });
    if (target === null) return;
    event.preventDefault();
    pick(target);
    segments.current[target]?.focus();
  };

  const isRadio = role === 'choice';
  return (
    <div
      ref={track}
      role={isRadio ? 'radiogroup' : 'tablist'}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-disabled={disabled ? true : undefined}
      data-tone={tone}
      className={className === undefined ? 'kit-seg' : `kit-seg ${className}`}
      onKeyDown={onKeyDown}
    >
      <span className="kit-seg__pill" aria-hidden="true" />
      {rendered.map((option, index) => (
        <MemoSegment
          key={String(option.id)}
          option={option}
          index={index}
          role={role}
          isCurrent={index === current}
          isPressed={index === pressedIndex}
          isTabStop={index === (current ?? 0)}
          disabled={disabled}
          pick={pick}
          register={register}
        />
      ))}
    </div>
  );
}
