import { TRANSCRIPT_TEXT_OPACITY } from '@/lib/reading-mode/metrics';

import type { KaraokeTone } from './transcript-karaoke';

/**
 * LE PASSAGE PRONONCÉ, GRAS ET À L'ENCRE PRIMAIRE (#7911) — miroir de
 * `inlineSegmentColor` (`AudioPlayerView+Transcription.swift:562`) : l'actif
 * ressort en gras et en couleur de marque sur un voile léger, les passés
 * restent pleins, les suivants gardent l'opacité de la transcription.
 *
 * L'encre SUIT LE FOND : `--color-karaoke-ink` vaut indigo-600 en clair,
 * indigo-300 en sombre (`app.css`), et BLANC dans la bulle envoyée, peinte en
 * indigo-500 (`bubble.tsx`) — l'indigo y disparaîtrait sur lui-même. Le voile
 * se dérive de l'encre, jamais d'une seconde couleur.
 *
 * Site UNIQUE : le vocal d'un message et celui d'un commentaire (#24125) le
 * lisent tous deux.
 */
export const KARAOKE_STYLE: Readonly<Record<KaraokeTone, Readonly<Record<string, string | number>>>> = {
  idle: { opacity: TRANSCRIPT_TEXT_OPACITY },
  upcoming: { opacity: TRANSCRIPT_TEXT_OPACITY },
  past: { opacity: 1 },
  active: {
    opacity: 1,
    fontWeight: 700,
    color: 'var(--color-karaoke-ink)',
    backgroundColor: 'color-mix(in srgb, var(--color-karaoke-ink) 14%, transparent)',
    boxDecorationBreak: 'clone',
    WebkitBoxDecorationBreak: 'clone',
  },
};
