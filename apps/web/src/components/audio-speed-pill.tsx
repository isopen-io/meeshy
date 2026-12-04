import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PLAYBACK_SPEEDS, speedLabel } from '@/lib/view/media-transport';

export const nextPlaybackSpeed = (rate: number): number => PLAYBACK_SPEEDS[(PLAYBACK_SPEEDS.indexOf(rate as 1) + 1) % PLAYBACK_SPEEDS.length] ?? 1;

export function AudioSpeedPill({
  rate,
  onRate,
  language,
  className,
  data,
}: {
  readonly rate: number;
  readonly onRate: (rate: number) => void;
  readonly language: InterfaceLanguage;
  readonly className?: string;
  readonly data?: Readonly<Record<`data-${string}`, string>>;
}) {
  const label = speedLabel(rate, language);
  const isChanged = rate !== 1;
  return (
    <button
      type="button"
      data-audio-speed={String(rate)}
      onClick={() => onRate(nextPlaybackSpeed(rate))}
      className={`btn-press tap-target-22 relative shrink-0 rounded-chip px-1.5 py-0.5 text-time font-semibold tabular-nums${className === undefined ? '' : ` ${className}`}`}
      style={{ color: isChanged ? 'var(--ios-on-brand)' : 'inherit' }}
      aria-label={`${translate(language, 'media.audio.speed')}, ${label}`}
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
