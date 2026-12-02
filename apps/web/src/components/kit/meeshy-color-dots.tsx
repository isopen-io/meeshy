import '@/styles/kit-color-dots.css';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { focusKitRadio, kitRadioKeyTarget } from './kit-radio-focus';
import {
  meeshyColorDotFillStyle,
  meeshyColorDotsGlyphInk,
  meeshyColorDotsRecipe,
  meeshyColorDotsRing,
  meeshyColorDotsWords,
  type MeeshyColorDotFill,
  type MeeshyColorDotSize,
  type MeeshyColorDotsGlyphInk,
  type MeeshyColorDotsLayout,
  type MeeshyColorDotsTone,
  type MeeshyColorDotsWords,
} from './meeshy-color-dots-recipe';

export type { MeeshyColorDotFill, MeeshyColorDotSize, MeeshyColorDotsLayout, MeeshyColorDotsTone, MeeshyColorDotsWords } from './meeshy-color-dots-recipe';

export type MeeshyColorDot = {
  readonly id: string;
  readonly fill: MeeshyColorDotFill;
  readonly name?: string | null | undefined;
  readonly glyph?: ReactNode;
  readonly data?: Readonly<Record<string, string>> | undefined;
};

export type MeeshyColorDotsProps = {
  readonly dots: readonly MeeshyColorDot[];
  readonly selection?: string | null | undefined;
  readonly label: string;
  readonly onSelect: (id: string) => void;
  readonly size?: MeeshyColorDotSize | undefined;
  readonly layout?: MeeshyColorDotsLayout | undefined;
  readonly tone?: MeeshyColorDotsTone | undefined;
  readonly haptic?: 'light' | 'none' | undefined;
  readonly disabled?: boolean | undefined;
  readonly pressedDot?: string | null | undefined;
  readonly trailing?: ReactNode;
  readonly words?: MeeshyColorDotsWords | undefined;
  readonly locale?: string | undefined;
};

const DEFAULT_WORDS: MeeshyColorDotsWords = { position: (position, total) => `${position} / ${total}` };

const rem = (px: number): string => `${px / 16}rem`;

type DotProps = {
  readonly dot: MeeshyColorDot;
  readonly name: string;
  readonly isSelected: boolean;
  readonly isPressed: boolean;
  readonly isFocusTarget: boolean;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
  readonly onPress: (id: string | null) => void;
};

const Dot = memo(function Dot({ dot, name, isSelected, isPressed, isFocusTarget, disabled, onPick, onPress }: DotProps) {
  const ring = meeshyColorDotsRing({ isSelected, isPressed });
  const glyphInk: MeeshyColorDotsGlyphInk = meeshyColorDotsGlyphInk(dot.fill);
  const release = () => onPress(null);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      aria-label={name}
      title={name}
      tabIndex={isFocusTarget ? 0 : -1}
      disabled={disabled}
      className="kit-color-dots__cell"
      data-kit-color-id={dot.id}
      data-selected={isSelected ? 'true' : undefined}
      data-glyph-ink={glyphInk}
      {...dot.data}
      onClick={() => onPick(dot.id)}
      onPointerDown={() => onPress(dot.id)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
    >
      <span className="kit-color-dots__disc" data-fill={dot.fill === 'hollow' ? 'hollow' : 'filled'} style={meeshyColorDotFillStyle(dot.fill)}>
        {dot.glyph === undefined || dot.glyph === null ? null : (
          <span className="kit-color-dots__glyph" aria-hidden="true">
            {dot.glyph}
          </span>
        )}
        <span className="kit-color-dots__ring" aria-hidden="true" style={{ opacity: ring.opacity, transform: `scale(${ring.scale})` }} />
      </span>
    </button>
  );
});

const isRtlNode = (element: HTMLElement): boolean => element.closest('[dir="rtl"]') !== null || document.documentElement.dir === 'rtl';

export function MeeshyColorDots({
  dots,
  selection = null,
  label,
  onSelect,
  size = 28,
  layout = 'wrap',
  tone = 'media',
  haptic = 'light',
  disabled = false,
  pressedDot,
  trailing,
  words = DEFAULT_WORDS,
  locale,
}: MeeshyColorDotsProps) {
  const [touchedId, setPressedId] = useState<string | null>(null);
  const pressedId = pressedDot === undefined ? touchedId : pressedDot;
  const [overflows, setOverflows] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const recipe = useMemo(() => meeshyColorDotsRecipe({ count: dots.length, available: Number.POSITIVE_INFINITY, size, layout, tone }), [dots.length, size, layout, tone]);
  const cssVars = useMemo(
    (): CSSProperties =>
      ({
        '--kit-color-dots-dot': rem(recipe.diameter),
        '--kit-color-dots-cell': rem(recipe.cell),
        '--kit-color-dots-inset': rem(recipe.inset),
        '--kit-color-dots-ring-offset': rem(recipe.ringGap + recipe.ringWidth),
      }) as CSSProperties,
    [recipe],
  );

  const selectedIndex = dots.findIndex((dot) => dot.id === selection);
  const focusIndex = selectedIndex >= 0 ? selectedIndex : 0;

  const onPick = useCallback(
    (id: string) => {
      if (disabled) return;
      if (haptic === 'light') impact('light');
      onSelect(id);
    },
    [disabled, haptic, onSelect],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const from = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')).indexOf(target);
    const next = kitRadioKeyTarget({ key: event.key, from, lastIndex: dots.length - 1, isRtl: isRtlNode(target) });
    if (next === null || next === from) return;
    const choice = dots[next];
    if (choice === undefined) return;
    event.preventDefault();
    focusKitRadio(target, next);
    onPick(choice.id);
  };

  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setOverflows(scroll.scrollWidth > scroll.clientWidth + 1));
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [layout, dots.length]);

  useEffect(() => {
    if (layout !== 'row' || selectedIndex < 0) return;
    const cell = groupRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    if (cell === null || cell === undefined || typeof cell.scrollIntoView !== 'function') return;
    cell.scrollIntoView({ inline: 'center', block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [selectedIndex, layout]);

  if (dots.length === 0) return null;

  const group = (
    <div ref={scrollRef} className="kit-color-dots__scroll" data-overflows={overflows ? 'true' : undefined}>
      <div ref={groupRef} role="radiogroup" aria-label={label} aria-disabled={disabled ? true : undefined} className="kit-color-dots__group" onKeyDown={onKeyDown}>
        {dots.map((dot, index) => (
          <Dot
            key={dot.id}
            dot={dot}
            name={meeshyColorDotsWords({ name: dot.name, index, total: dots.length, locale, words })}
            isSelected={index === selectedIndex}
            isPressed={pressedId === dot.id}
            isFocusTarget={index === focusIndex}
            disabled={disabled}
            onPick={onPick}
            onPress={setPressedId}
          />
        ))}
      </div>
    </div>
  );

  return (
    <div className="kit-color-dots" data-size={size} data-layout={layout} data-tone={tone} data-disabled={disabled ? 'true' : undefined} style={cssVars}>
      {group}
      {trailing === undefined || trailing === null || trailing === false ? null : <div className="kit-color-dots__trailing">{trailing}</div>}
    </div>
  );
}
