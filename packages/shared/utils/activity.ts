/**
 * MES PAS DU JOUR — les fonctions PURES (#18750, SAN-04) : le jour local, l'arrondi, la fusion d'un
 * rapport avec l'état rangé, l'état servi et l'accord à la version courante. Aucun délai ni seuil n'est
 * écrit ici : tout vient de `ActivityConfig`.
 */
import { ACTIVITY_CONFIG, ACTIVITY_CONSENT_VERSION, type ActivityConfig, type ActivityReport, type ActivityState } from '../types/activity.js';
import { timeZoneOffsetMinutes } from './local-time.js';

/** L'état d'UN émetteur, rangé côté serveur : la valeur ARRONDIE du jour seulement, jamais une heure par heure. */
export type ActivityRecord = {
  readonly day: string;
  readonly steps: number;
  readonly distanceMeters: number | null;
  readonly timeZone: string;
  /** Quand la valeur arrondie a changé pour la dernière fois. */
  readonly changedAt: string;
};

export type ActivityStep = { readonly kind: 'changed'; readonly record: ActivityRecord } | { readonly kind: 'kept' };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const toIso = (value: number): string => new Date(value).toISOString();
const floorMinute = (value: number): string => toIso(Math.floor(value / MINUTE_MS) * MINUTE_MS);

/** Le jour calendaire (`YYYY-MM-DD`) dans ce fuseau, à cet instant. */
export const localDayOf = (timeZone: string, at: number): string => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const part = (type: 'year' | 'month' | 'day'): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

/**
 * Le jour rapporté est-il le jour local COURANT de l'émetteur ? La veille ou le lendemain ne passent
 * qu'autour de minuit (`graceAfterMidnightMinutes` de part et d'autre) : un rapport tardif, une horloge décalée.
 */
export const activityDayVerdict = (
  params: { readonly day: string; readonly timeZone: string; readonly now: number },
  config: ActivityConfig = ACTIVITY_CONFIG,
): 'accepted' | 'wrong-day' => {
  const grace = config.graceAfterMidnightMinutes * MINUTE_MS;
  const days = [params.now - grace, params.now, params.now + grace].map((at) => localDayOf(params.timeZone, at));
  return days.includes(params.day) ? 'accepted' : 'wrong-day';
};

/** L'instant UTC de minuit local qui TERMINE `day` dans ce fuseau (passage d'heure compris). */
const midnightAfter = (day: string, timeZone: string): number => {
  const [year, month, date] = day.split('-').map(Number);
  const guess = Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + 1);
  const first = guess - (timeZoneOffsetMinutes(timeZone, new Date(guess)) ?? 0) * MINUTE_MS;
  return guess - (timeZoneOffsetMinutes(timeZone, new Date(first)) ?? 0) * MINUTE_MS;
};

/** L'instant exact où l'état cesse d'exister : minuit local + la grâce, et jamais plus de `maxStateHours` après son dernier changement. */
export const activityEndsAt = (record: ActivityRecord, config: ActivityConfig = ACTIVITY_CONFIG): number =>
  Math.min(midnightAfter(record.day, record.timeZone) + config.graceAfterMidnightMinutes * MINUTE_MS, Date.parse(record.changedAt) + config.maxStateHours * HOUR_MS);

export const isActivityLive = (record: ActivityRecord | null, now: number, config: ActivityConfig = ACTIVITY_CONFIG): record is ActivityRecord =>
  record !== null && now < activityEndsAt(record, config);

/** L'état servi : le dernier changement TRONQUÉ à la minute, la fin de service à la minute inférieure ; `null` une fois expiré. */
export const servedActivity = (userId: string, record: ActivityRecord | null, now: number, config: ActivityConfig = ACTIVITY_CONFIG): ActivityState | null => {
  if (!isActivityLive(record, now, config)) return null;
  return {
    userId,
    day: record.day,
    steps: record.steps,
    ...(record.distanceMeters === null ? {} : { distanceMeters: record.distanceMeters }),
    updatedAt: floorMinute(Date.parse(record.changedAt)),
    expiresAt: floorMinute(activityEndsAt(record, config)),
  };
};

export const roundActivitySteps = (steps: number, config: ActivityConfig = ACTIVITY_CONFIG): number =>
  Math.floor(steps / config.stepsGranularity) * config.stepsGranularity;

export const roundActivityDistance = (meters: number, config: ActivityConfig = ACTIVITY_CONFIG): number =>
  Math.round(meters / config.distanceGranularityMeters) * config.distanceGranularityMeters;

const larger = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

/**
 * Un rapport de plus, sur l'état VIVANT rangé (ou `null`). Arrondi d'abord : rien de plus précis n'est gardé.
 * Dans la journée, la valeur ne redescend pas (deux appareils, un rapport hors d'ordre) ; une valeur arrondie
 * identique ne change rien (`kept`, rien n'est émis) ; un rapport d'un jour antérieur est ignoré ; un jour
 * suivant remplace.
 */
export const activityStep = (previous: ActivityRecord | null, report: ActivityReport, at: string, config: ActivityConfig = ACTIVITY_CONFIG): ActivityStep => {
  const steps = roundActivitySteps(report.steps, config);
  const distanceMeters = report.distanceMeters === undefined ? null : roundActivityDistance(report.distanceMeters, config);
  if (previous === null || previous.day < report.day) return { kind: 'changed', record: { day: report.day, steps, distanceMeters, timeZone: report.timezone, changedAt: at } };
  if (previous.day > report.day) return { kind: 'kept' };
  const next = { steps: Math.max(previous.steps, steps), distanceMeters: larger(previous.distanceMeters, distanceMeters) };
  if (next.steps === previous.steps && next.distanceMeters === previous.distanceMeters) return { kind: 'kept' };
  return { kind: 'changed', record: { ...previous, ...next, timeZone: report.timezone, changedAt: at } };
};

export const isActivityConsentCurrent = (consent: { readonly consentedAt: Date | string | null | undefined; readonly version: string | null | undefined }): boolean =>
  Boolean(consent.consentedAt) && consent.version === ACTIVITY_CONSENT_VERSION;
