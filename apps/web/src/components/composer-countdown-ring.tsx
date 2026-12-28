import type { VoiceMark } from '@/lib/send/composer-voice-band';
import { VOICE_RING_DIAMETER } from '@/lib/send/composer-voice-band';
import { captureFraction } from '@/lib/view/capture-countdown';

import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

/**
 * L'ANNEAU DU TEMPS QUI RESTE (#26781) — jumeau de `ComposerCountdownRing` (iOS). Posé au centre de la marque de la
 * bande vocale : autour du ■ quand la prise est mains libres, autour du point rouge quand le doigt tient le micro.
 * L'anneau du kit se tait (le minuteur dit déjà le temps) et saute à sa valeur en mouvement réduit.
 */
export function ComposerCountdownRing({
  mark,
  elapsedMs,
  limitMs,
  ink,
}: {
  readonly mark: VoiceMark;
  readonly elapsedMs: number;
  readonly limitMs: number | undefined;
  readonly ink: string;
}) {
  const progress = captureFraction(elapsedMs, limitMs);
  if (progress === null) return null;
  return (
    <span className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
      <MeeshyProgressRing progress={progress} label={null} diameter={VOICE_RING_DIAMETER[mark]} tint={{ solid: ink }} showsPercent={false} />
    </span>
  );
}
