import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PLAYBACK_SPEEDS, speedLabel } from '@/lib/view/playback-speeds';

export const nextPlaybackSpeed = (rate: number, speeds: readonly number[] = PLAYBACK_SPEEDS): number => speeds[(speeds.indexOf(rate) + 1) % speeds.length] ?? 1;

export type AudioSpeedPillProps = {
  readonly rate: number;
  readonly onRate: (rate: number) => void;
  readonly language: InterfaceLanguage;
  readonly speeds?: readonly number[] | undefined;
  readonly speedName?: string | undefined;
  readonly className?: string | undefined;
  readonly data?: Readonly<Record<`data-${string}`, string>> | undefined;
};

export function AudioSpeedPill({ rate, onRate, language, speeds = PLAYBACK_SPEEDS, speedName, className, data }: AudioSpeedPillProps) {
  const label = speedLabel(rate, language);
  const isChanged = rate !== 1;
  return (
    <button
      type="button"
      data-audio-speed={String(rate)}
      onClick={() => onRate(nextPlaybackSpeed(rate, speeds))}
      className={`btn-press tap-target-22 relative shrink-0 rounded-chip px-1.5 py-0.5 text-time font-semibold tabular-nums${className === undefined ? '' : ` ${className}`}`}
      style={{ color: isChanged ? 'var(--ios-on-brand)' : 'inherit' }}
      aria-label={`${speedName ?? translate(language, 'media.audio.speed')}, ${label}`}
      {...data}
    >
      <span aria-hidden="true" className="absolute inset-0 rounded-chip" style={{ backgroundColor: 'currentColor', opacity: isChanged ? 0 : 0.08 }} />
      <span
        aria-hidden="true"
        data-audio-speed-fill=""
        className="absolute inset-0 rounded-chip transition-opacity"
        style={{ backgroundColor: 'var(--accent, var(--color-ios-brand))', opacity: isChanged ? 1 : 0, transitionDuration: 'var(--motion-reduced-duration)', transitionTimingFunction: 'var(--motion-reduced)' }}
      />
      <span className="relative">{label}</span>
    </button>
  );
}
