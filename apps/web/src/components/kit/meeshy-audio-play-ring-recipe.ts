import type { CSSProperties } from 'react';

export type MeeshyAudioPlayRingSize = 'compact' | 'row' | 'large';
export type MeeshyAudioPlayRingSurface = 'tint' | 'ink' | 'frosted';
export type MeeshyAudioPlayRingPhase = 'ready' | 'buffering' | 'failed';

/**
 * L'ÉTAT DU MÉDIA ÉLIT LE SEUL CONTRÔLE MONTÉ (#25404, jumelle de `MediaPlayControlFace`) : réessayer, l'attente, la
 * lecture. Le web lit un son en flux : ni « à télécharger », ni transfert à compter.
 */
export const meeshyAudioPlayRingPhaseOf = (state: { readonly failed: boolean; readonly waiting: boolean; readonly isPlaying: boolean }): MeeshyAudioPlayRingPhase =>
  state.failed ? 'failed' : state.waiting && state.isPlaying ? 'buffering' : 'ready';

/** En plein écran, le pourcentage se lit ; il ne se touche pas (jumelle d'`AudioProgressRingRecipe.percentIsInteractive`). */
export const percentIsInteractive = (place: { readonly inFullscreen: boolean }): boolean => !place.inFullscreen;

export type AudioFullscreenDoor = 'percent' | 'title' | 'absent';

/** UNE SEULE PORTE VISIBLE VERS LE PLEIN ÉCRAN : le pourcentage dès qu'il parle, sinon le titre qui ouvre. */
export const fullscreenDoor = (host: {
  readonly titleCanOpen: boolean;
  readonly percentIsWritten: boolean;
  readonly hasFullscreen: boolean;
  readonly inFullscreen: boolean;
}): AudioFullscreenDoor => {
  if (!host.hasFullscreen || host.inFullscreen) return 'absent';
  if (host.percentIsWritten) return 'percent';
  return host.titleCanOpen ? 'title' : 'absent';
};

export const MEESHY_AUDIO_PLAY_RING = {
  compact: { disc: 24, ring: 32, stroke: 2.5, glyph: 11, percent: 9 },
  row: { disc: 34, ring: 44, stroke: 3, glyph: 13, percent: 10 },
  large: { disc: 64, ring: 80, stroke: 4, glyph: 24, percent: 13 },
  pathLength: 100,
  tapTarget: 44,
  restingOpacity: 0.55,
  trackOpacity: 0.22,
  sweepFraction: 0.18,
} as const;

export type MeeshyAudioPlayRingRecipe = {
  readonly size: MeeshyAudioPlayRingSize;
  readonly disc: number;
  readonly ring: number;
  readonly stroke: number;
  readonly radius: number;
  readonly glyph: number;
  readonly percentPixels: number;
  readonly target: number;
  readonly fraction: number;
  readonly percent: number;
  readonly dashOffset: number;
};

const unit = (value: number): number => (Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0);

export const meeshyAudioPlayRingDashOffset = (fraction: number): number => MEESHY_AUDIO_PLAY_RING.pathLength * (1 - unit(fraction));

export const meeshyAudioPlayRingRecipe = (input: { readonly size?: MeeshyAudioPlayRingSize | undefined; readonly fraction?: number | undefined } = {}): MeeshyAudioPlayRingRecipe => {
  const size = input.size ?? 'row';
  const measure = MEESHY_AUDIO_PLAY_RING[size];
  const fraction = unit(input.fraction ?? 0);
  return {
    size,
    disc: measure.disc,
    ring: measure.ring,
    stroke: measure.stroke,
    radius: (measure.ring - measure.stroke) / 2,
    glyph: measure.glyph,
    percentPixels: measure.percent,
    target: Math.max(measure.disc, MEESHY_AUDIO_PLAY_RING.tapTarget),
    fraction,
    percent: Math.round(fraction * 100),
    dashOffset: meeshyAudioPlayRingDashOffset(fraction),
  };
};

const rem = (px: number): string => `${px / 16}rem`;

export const meeshyAudioPlayRingStyle = (recipe: MeeshyAudioPlayRingRecipe, tint: string | undefined): CSSProperties =>
  ({
    '--kit-play-ring-disc': rem(recipe.disc),
    '--kit-play-ring-d': rem(recipe.ring),
    '--kit-play-ring-glyph': rem(recipe.glyph),
    '--kit-play-ring-percent': rem(recipe.percentPixels),
    '--kit-play-ring-slack': rem((recipe.target - recipe.disc) / 2),
    ...(tint === undefined ? {} : { '--kit-play-ring-tint': tint }),
  }) as CSSProperties;
