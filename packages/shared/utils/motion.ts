/**
 * LE MODE DE DÉPLACEMENT — les fonctions PURES (#18742) : ranger le mode que l'appareil rapporte et la
 * projection servie à un lecteur. Le serveur ne DÉDUIT rien. Aucun délai n'est écrit ici : tout vient
 * de `MotionConfig`.
 */
import { MOTION_CONFIG, type MotionConfig, type MotionMode, type MotionState } from '../types/motion.js';

/** L'état d'UN émetteur, rangé côté serveur (Redis scellé, aucun historique). */
export type MotionRecord = { readonly mode: MotionMode; readonly since: string; readonly reportedAt: string };

export type MotionInput = { readonly mode: MotionMode; readonly since: string; readonly at: string };

export type MotionVerdict = 'accepted' | 'too-old' | 'in-future';

const MINUTE_MS = 60_000;
const ms = (iso: string): number => Date.parse(iso);
const toIso = (value: number): string => new Date(value).toISOString();
const floorTo = (iso: string, stepMinutes: number): number => Math.floor(ms(iso) / (stepMinutes * MINUTE_MS)) * stepMinutes * MINUTE_MS;
const ceilTo = (iso: string, stepMinutes: number): number => Math.ceil(ms(iso) / (stepMinutes * MINUTE_MS)) * stepMinutes * MINUTE_MS;

/** La durée de vie d'un état : courte en mouvement, longue immobile. */
export const motionTtlMinutes = (mode: MotionMode, config: MotionConfig = MOTION_CONFIG): number =>
  mode === 'stationary' ? config.stationaryTtlMinutes : config.movingTtlMinutes;

/** Le début d'un mode rapporté : ni dans le futur, ni plus vieux que `maxReportAgeMinutes`. */
export const motionReportVerdict = (since: string, now: string, config: MotionConfig = MOTION_CONFIG): MotionVerdict => {
  const age = ms(now) - ms(since);
  if (-age > config.maxFutureSkewMinutes * MINUTE_MS) return 'in-future';
  if (age > config.maxReportAgeMinutes * MINUTE_MS) return 'too-old';
  return 'accepted';
};

const isLive = (record: MotionRecord | null, at: string, config: MotionConfig): record is MotionRecord =>
  record !== null && ms(at) - ms(record.reportedAt) < motionTtlMinutes(record.mode, config) * MINUTE_MS;

/**
 * Un rapport de l'appareil. Un même mode garde son début (le rappel ne fait que repousser l'expiration) ;
 * un autre ouvre un état neuf dont le début est ramené entre le début précédent et l'instant du rapport.
 * Un rapport plus ancien que le dernier rangé ne réécrit rien (rend `previous`, identique).
 */
export const motionStep = (previous: MotionRecord | null, input: MotionInput, config: MotionConfig = MOTION_CONFIG): MotionRecord => {
  if (previous !== null && ms(input.at) < ms(previous.reportedAt)) return previous;
  const live = isLive(previous, input.at, config) ? previous : null;
  if (live && live.mode === input.mode) return { mode: live.mode, since: live.since, reportedAt: input.at };
  const floor = live ? ms(live.since) : Number.NEGATIVE_INFINITY;
  return { mode: input.mode, since: toIso(Math.min(Math.max(ms(input.since), floor), ms(input.at))), reportedAt: input.at };
};

/**
 * Ce qu'un lecteur autorisé lit, ou `null` (absent, passé sa durée). Le début arrondi à la minute vers le
 * bas ; l'expiration à partir du rapport arrondi vers le HAUT (sans quoi `expiresAt − TTL` rendrait
 * l'instant exact du rapport).
 */
export const servedMotion = (userId: string, record: MotionRecord | null, now: string, config: MotionConfig = MOTION_CONFIG): MotionState | null => {
  if (!isLive(record, now, config)) return null;
  const expiresAt = ceilTo(record.reportedAt, config.servedStepMinutes) + motionTtlMinutes(record.mode, config) * MINUTE_MS;
  if (expiresAt <= ms(now)) return null;
  return { userId, mode: record.mode, since: toIso(floorTo(record.since, config.servedStepMinutes)), expiresAt: toIso(expiresAt) };
};
