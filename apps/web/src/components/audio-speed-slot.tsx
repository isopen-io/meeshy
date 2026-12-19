import '@/styles/audio-speed-slot.css';
import '@/styles/kit-motion.css';

import { AudioSpeedPill, type AudioSpeedPillProps } from './audio-speed-pill';

export const audioSpeedShown = (input: { readonly isPlaying: boolean; readonly position: number; readonly rate: number }): boolean => input.isPlaying || input.position > 0 || input.rate !== 1;

/**
 * LA PLACE DE LA VITESSE (#21529) — gardée dès le repos, à largeur fixe : l'onde voisine
 * ne rétrécit pas quand l'écoute commence. La pastille n'y est montée qu'avec l'écoute
 * (ou une vitesse changée) et y entre en `transform` + `opacity`, au rebond du kit.
 */
export function AudioSpeedSlot({ shown, height, ...pill }: AudioSpeedPillProps & { readonly shown: boolean; readonly height: number }) {
  return (
    <span data-speed-slot={shown ? 'shown' : 'resting'} className="audio-speed-slot" style={{ height }} {...(shown ? {} : { 'aria-hidden': 'true' as const })}>
      {shown ? <AudioSpeedPill {...pill} /> : null}
    </span>
  );
}
