/**
 * **LA PILULE DE BORD** (#24348 ; `CallEdgePill.swift` d'iOS, #24310, #24366, #24371) — la vignette poussée contre un
 * bord gauche ou droit (en forçant au-delà, ou d'un jet franc) devient une pilule collée à ce bord, qui porte le
 * réseau et la durée ; tirée hors du bord, elle redevient la vignette. Loi PURE, mêmes vecteurs qu'iOS : un point
 * vaut un pixel CSS, `leading` se lit `left` et `trailing` `right`, comme les bords de la bulle.
 */

import type { ConnectionQualityLevel } from '@meeshy/shared/types/video-call';

import type { BubbleEdge } from './call-bubble';
import { dockFrame, type Frame } from './call-reduced-form';
import type { CallPhase } from './call-store';

export const EDGE_PILL = {
  width: 104,
  height: 36,
  radius: 18,
  /** La course au-delà du bord qui change la vignette en pilule (#24371 : le doigt s'arrête au bord de l'écran). */
  pushCourse: 28,
  /** La course hors du bord qui rend la vignette. */
  pullOffCourse: 72,
  /** Un jet qui emmènerait la forme aussi loin décide sans forcer. */
  flickCourse: 160,
  /** La part du morphe que le doigt porte ; le ressort du lâcher joue le reste. */
  fingerShare: 0.5,
} as const;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** Le bord le plus proche et de combien la forme le dépasse (0 tant qu'elle est dans l'écran). */
export function edgeOvershoot(frame: Frame, containerWidth: number): { readonly edge: BubbleEdge; readonly amount: number } {
  const pastLeft = -frame.left;
  const pastRight = frame.left + frame.width - containerWidth;
  return pastLeft > pastRight ? { edge: 'left', amount: Math.max(pastLeft, 0) } : { edge: 'right', amount: Math.max(pastRight, 0) };
}

export const pushProgress = (overshoot: number): number => clamp(overshoot / EDGE_PILL.pushCourse) * EDGE_PILL.fingerShare;

export const becomesPill = (overshoot: number, predictedOvershoot: number): boolean =>
  overshoot >= EDGE_PILL.pushCourse || predictedOvershoot >= EDGE_PILL.flickCourse;

/** La pilule collée à son bord, centrée sur `centerY`, sans quitter la zone sûre. */
export function edgePillFrame({ edge, centerY, container, safeTop, safeBottom }: {
  readonly edge: BubbleEdge;
  readonly centerY: number;
  readonly container: { readonly width: number; readonly height: number };
  readonly safeTop: number;
  readonly safeBottom: number;
}): Frame {
  const lowest = container.height - safeBottom - EDGE_PILL.height;
  const top = Math.min(Math.max(centerY - EDGE_PILL.height / 2, safeTop), Math.max(lowest, safeTop));
  return { left: edge === 'left' ? 0 : container.width - EDGE_PILL.width, top, width: EDGE_PILL.width, height: EDGE_PILL.height };
}

/** De combien le doigt écarte la pilule de son bord (0 vers le bord). */
export const awayFromEdge = (translationX: number, edge: BubbleEdge): number => Math.max(edge === 'left' ? translationX : -translationX, 0);

export const pullOffProgress = (away: number): number => clamp(away / EDGE_PILL.pullOffCourse) * EDGE_PILL.fingerShare;

export const leavesEdge = (away: number, predictedAway: number): boolean => away >= EDGE_PILL.pullOffCourse || predictedAway >= EDGE_PILL.flickCourse;

export type EdgeCorners = { readonly topLeft: number; readonly topRight: number; readonly bottomRight: number; readonly bottomLeft: number };

/** Un onglet collé au bord (#24366) : chaque coin passe du rayon de la vignette au sien, 0 côté bord de l'écran. */
export function edgeCorners(edge: BubbleEdge, from: number, progress: number): EdgeCorners {
  const p = clamp(progress);
  const outer = from * (1 - p);
  const inner = from + (EDGE_PILL.radius - from) * p;
  return edge === 'left'
    ? { topLeft: outer, bottomLeft: outer, topRight: inner, bottomRight: inner }
    : { topLeft: inner, bottomLeft: inner, topRight: outer, bottomRight: outer };
}

export const cornersRadius = ({ topLeft, topRight, bottomRight, bottomLeft }: EdgeCorners): string =>
  `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;

/** La forme du moment entre la vignette (0) et la pilule (1) : son cadre, ses coins, sa progression. */
export function edgePose({ vignette, pill, edge, vignetteRadius, progress }: {
  readonly vignette: Frame;
  readonly pill: Frame;
  readonly edge: BubbleEdge;
  readonly vignetteRadius: number;
  readonly progress: number;
}): { readonly frame: Frame; readonly corners: EdgeCorners; readonly progress: number } {
  const p = clamp(progress);
  return { frame: dockFrame(vignette, pill, p), corners: edgeCorners(edge, vignetteRadius, p), progress: p };
}

/** La forme posée par `translate`, comme la bulle (`bubbleTranslate`) : sous l'encart haut, au-dessus de celui du bas. */
export const edgeTranslate = ({ left, top, height }: Frame): string =>
  `${left}px min(calc(${top}px + env(safe-area-inset-top)), calc(100dvh - ${height}px - env(safe-area-inset-bottom)))`;

export type EdgeKeyMove = 'stow' | 'leave' | 'up' | 'down';

/** L'équivalent clavier du geste : vers son bord, la vignette s'y range ; vers l'intérieur, la pilule en sort. */
export function edgeKeyMove({ onEdge, edge, key }: { readonly onEdge: boolean; readonly edge: BubbleEdge; readonly key: string }): EdgeKeyMove | null {
  const outward = edge === 'left' ? 'ArrowLeft' : 'ArrowRight';
  const inward = edge === 'left' ? 'ArrowRight' : 'ArrowLeft';
  if (!onEdge) return key === outward ? 'stow' : null;
  if (key === inward) return 'leave';
  if (key === 'ArrowUp') return 'up';
  return key === 'ArrowDown' ? 'down' : null;
}

export type PillSignal = 'excellent' | 'good' | 'fair' | 'poor' | 'lost' | 'connecting';

/** `CallSignalStrength.from` d'iOS : la mesure d'abord, la phase avant le premier relevé. Une coupure prime : un lien
    mort ne garde pas les barres vertes du dernier relevé. */
export function pillSignalStrength({ level, phase }: { readonly level: ConnectionQualityLevel | null; readonly phase: CallPhase['kind'] }): PillSignal {
  if (phase === 'reconnecting') return 'lost';
  if (level !== null) return level;
  return phase === 'connected' ? 'good' : 'connecting';
}
