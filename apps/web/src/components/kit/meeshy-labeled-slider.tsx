import '@/styles/kit-labeled-slider.css';
import { memo, useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type KeyboardEvent } from 'react';

import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { useMeeshyGlassHost } from './meeshy-glass-tone';
import { labeledSliderRecipe } from './meeshy-labeled-slider-recipe';
import {
  labeledSliderInteraction,
  labeledSliderKeyCommand,
  labeledSliderRule,
  type MeeshyLabeledSliderEffect,
  type MeeshyLabeledSliderHaptic,
} from './meeshy-labeled-slider-rule';

export type MeeshyLabeledSliderProps = {
  readonly label: string;
  readonly valueText: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
  readonly step?: number | undefined;
  readonly neutral?: number | undefined;
  readonly resetLabel?: string | undefined;
  readonly showsValue?: boolean | undefined;
  readonly tint?: string | undefined;
  readonly haptic?: MeeshyLabeledSliderHaptic | undefined;
  readonly disabled?: boolean | undefined;
  readonly onEditingChanged?: ((editing: boolean) => void) | undefined;
  readonly pressed?: boolean | undefined;
};

export type MeeshySliderTrackProps = Omit<MeeshyLabeledSliderProps, 'showsValue'>;

const isRtl = (element: HTMLElement): boolean => {
  const declared = element.closest('[dir]')?.getAttribute('dir');
  return declared === undefined || declared === null ? getComputedStyle(element).direction === 'rtl' : declared === 'rtl';
};

const customProperties = (entries: readonly (readonly [string, string | undefined])[]): CSSProperties =>
  Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry[1] !== undefined)) as CSSProperties;

const nativeStep = (min: number, max: number, step: number | undefined): string => {
  if (step !== undefined && step > 0) return String(step);
  const span = max - min;
  return span > 0 ? String(span / 1000) : 'any';
};

function MeeshySliderTrackView({
  label,
  valueText,
  value,
  min,
  max,
  onChange,
  step,
  neutral,
  resetLabel,
  tint,
  haptic = 'light',
  disabled = false,
  pressed = false,
  onEditingChanged,
}: MeeshySliderTrackProps) {
  const rule = labeledSliderRule({ min, max, step });
  const interaction = labeledSliderInteraction({ rule, neutral, haptic, isEnabled: !disabled });
  const host = useMeeshyGlassHost();
  const tone = host.tone === 'theme' ? 'theme' : 'media';
  const editingRef = useRef(false);
  const [isHeld, setHeld] = useState(false);
  const [isHovered, setHovered] = useState(false);

  useEffect(
    () => () => {
      if (editingRef.current) onEditingChanged?.(false);
      editingRef.current = false;
    },
    [onEditingChanged],
  );

  const apply = (effects: readonly MeeshyLabeledSliderEffect[]): void => {
    effects.forEach((effect) => {
      if (effect.type === 'editing') {
        editingRef.current = effect.on;
        onEditingChanged?.(effect.on);
        return;
      }
      if (effect.type === 'value') {
        onChange(effect.value);
        return;
      }
      impact('light');
    });
  };

  const isOffNeutral = neutral !== undefined && rule.snap(value) !== rule.snap(neutral);
  const recipe = labeledSliderRecipe({
    isEnabled: !disabled,
    isPressed: isHeld || pressed,
    isHovered,
    isOffNeutral,
    reduceMotion: prefersReducedMotion(),
  });
  const resetAction = interaction.resetActionName(resetLabel);
  const style = customProperties([
    ['--kit-lsl-fraction', String(rule.fraction(value))],
    ['--kit-lsl-scale', String(recipe.thumbScale)],
    ['--kit-lsl-halo', String(recipe.haloOpacity)],
    ['--kit-lsl-tint', tint],
    ['--kit-lsl-value-opacity', String(recipe.valueOpacity)],
  ]);

  const press = (): void => {
    if (disabled) return;
    if (!editingRef.current) {
      editingRef.current = true;
      onEditingChanged?.(true);
    }
    setHeld(true);
  };

  const release = (): void => {
    setHeld(false);
    apply(interaction.release({ isEditing: editingRef.current }));
  };

  const drag = (event: ChangeEvent<HTMLInputElement>): void => {
    const raw = Number(event.currentTarget.value);
    apply(interaction.drag({ current: value, fraction: rule.fraction(raw), rtl: false, isEditing: editingRef.current }));
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const command = labeledSliderKeyCommand(event.key);
    if (command === null || disabled) return;
    event.preventDefault();
    apply(interaction.perform({ command, current: value, rtl: isRtl(event.currentTarget) }));
  };

  return (
    <div
      className="kit-lsl-track"
      data-tone={tone}
      data-held={isHeld || pressed ? '' : undefined}
      data-hovered={isHovered ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      style={{ ...style, opacity: recipe.contentOpacity, blockSize: `${recipe.hitHeight}px` }}
    >
      <span className="kit-lsl-track__rail" aria-hidden="true">
        <span className="kit-lsl-track__fill" />
      </span>
      <span className="kit-lsl-track__thumb" aria-hidden="true" />
      <input
        className="kit-lsl-track__input"
        type="range"
        min={min}
        max={max}
        step={nativeStep(min, max, step)}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        aria-keyshortcuts={neutral !== undefined && resetAction !== null ? 'Delete' : undefined}
        aria-description={neutral !== undefined && resetAction !== null ? resetAction : undefined}
        onChange={drag}
        onKeyDown={keyDown}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerEnter={(event) => setHovered(event.pointerType === 'mouse')}
        onPointerLeave={() => setHovered(false)}
      />
    </div>
  );
}

export const MeeshySliderTrack = memo(MeeshySliderTrackView);

function MeeshyLabeledSliderView({ showsValue = true, label, valueText, ...track }: MeeshyLabeledSliderProps) {
  return (
    <div className="kit-lsl">
      <div className="kit-lsl__head" aria-hidden="true">
        <span className="kit-lsl__name">{label}</span>
        {showsValue ? <span className="kit-lsl__value">{valueText}</span> : null}
      </div>
      <MeeshySliderTrack label={label} valueText={valueText} {...track} />
    </div>
  );
}

export const MeeshyLabeledSlider = memo(MeeshyLabeledSliderView);
