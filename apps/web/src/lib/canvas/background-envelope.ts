/**
 * L'ENVELOPPE DU SON DE FOND (#6923) — miroir de `ReaderAudioMixer+Background.swift`
 * (`applyDefaultBackgroundEnvelope`, `scheduleExplicitBackgroundFades`) : la loi
 * qui dit le volume dû à un temps de lecture. Sans fondu d'auteur, l'entrée monte
 * de 30 % à 100 % en 1,2 s et la sortie descend à 5 % sur les 0,5 dernières
 * secondes de la diapositive. Un fondu d'auteur remplace les deux.
 */
export const BACKGROUND_ENVELOPE_FLOOR_FRACTION = 0.3;
export const BACKGROUND_ENVELOPE_TAIL_FRACTION = 0.05;
export const BACKGROUND_ENVELOPE_FADE_IN_MS = 1200;
export const BACKGROUND_ENVELOPE_FADE_OUT_MS = 500;

export type BackgroundFades = {
  readonly inMs: number;
  readonly outMs: number;
  /** Durée jouée de la piste : la sortie finit avec elle. Absente ⇒ pas de sortie. */
  readonly clipMs?: number;
};

export type BackgroundEnvelope = {
  readonly target: number;
  readonly startOffsetMs: number;
  readonly slideDurationMs?: number;
  readonly fades?: BackgroundFades;
};

const ramp = (from: number, to: number, progress: number): number => from + (to - from) * Math.min(1, Math.max(0, progress));

function explicitFactor(inTrack: number, { inMs, outMs, clipMs }: BackgroundFades): number {
  if (outMs > 0 && clipMs !== undefined && inTrack >= clipMs - outMs) return ramp(1, 0, (inTrack - clipMs + outMs) / outMs);
  return inMs > 0 ? ramp(0, 1, inTrack / inMs) : 1;
}

function defaultFactor(elapsedMs: number, startOffsetMs: number, slideDurationMs: number | undefined): number {
  const fadeOutStart = slideDurationMs === undefined ? Infinity : Math.max(startOffsetMs, slideDurationMs - BACKGROUND_ENVELOPE_FADE_OUT_MS);
  if (elapsedMs >= fadeOutStart) return ramp(1, BACKGROUND_ENVELOPE_TAIL_FRACTION, (elapsedMs - fadeOutStart) / BACKGROUND_ENVELOPE_FADE_OUT_MS);
  return ramp(BACKGROUND_ENVELOPE_FLOOR_FRACTION, 1, (elapsedMs - startOffsetMs) / BACKGROUND_ENVELOPE_FADE_IN_MS);
}

export function backgroundEnvelopeVolume(elapsedMs: number, { target, startOffsetMs, slideDurationMs, fades }: BackgroundEnvelope): number {
  const factor = fades === undefined ? defaultFactor(elapsedMs, startOffsetMs, slideDurationMs) : explicitFactor(elapsedMs - startOffsetMs, fades);
  return target * factor;
}
