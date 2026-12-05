/**
 * « DISPO POUR UN APPEL » — les fonctions PURES (#18743, TEL-07) : la fin d'une pose (« 1 h », « ce soir »),
 * le statut servi, l'annonce et le plafond des pushs. Aucun délai n'est écrit ici : tout vient de
 * `CallAvailabilityConfig`.
 */
import {
  CALL_AVAILABILITY_CONFIG,
  type CallAvailabilityAnnouncement,
  type CallAvailabilityConfig,
  type CallAvailabilityDuration,
  type CallAvailabilityState,
} from '../types/call-availability.js';
import { localDayOf, midnightAfter } from './activity.js';

/** Le statut d'UN émetteur, rangé côté serveur : la pose et sa fin, instants exacts ; aucun historique. */
export type CallAvailabilityRecord = { readonly since: string; readonly until: string };

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ms = (iso: string): number => Date.parse(iso);
const toIso = (value: number): string => new Date(value).toISOString();
const floorMinute = (value: number): string => toIso(Math.floor(value / MINUTE_MS) * MINUTE_MS);
const ceilMinute = (value: number): string => toIso(Math.ceil(value / MINUTE_MS) * MINUTE_MS);

/** L'instant où une pose faite à `now` s'éteint : une heure, ou minuit local de l'émetteur sans dépasser `eveningMaxMinutes`. */
export const callAvailabilityEndsAt = (
  params: { readonly duration: CallAvailabilityDuration; readonly timeZone: string; readonly now: number },
  config: CallAvailabilityConfig = CALL_AVAILABILITY_CONFIG,
): number => {
  if (params.duration === 'hour') return params.now + config.hourMinutes * MINUTE_MS;
  const midnight = midnightAfter(localDayOf(params.timeZone, params.now), params.timeZone);
  return Math.min(midnight, params.now + config.eveningMaxMinutes * MINUTE_MS);
};

/**
 * « Ce soir » n'est proposé que lorsqu'il finit VRAIMENT à minuit local, donc à au plus `eveningMaxMinutes` de minuit :
 * la nuit et le matin, il finirait avant (au plafond) et son libellé mentirait (#21597). Seul « 1 heure » reste alors.
 */
export const callAvailabilityEveningOffered = (
  params: { readonly timeZone: string; readonly now: number },
  config: CallAvailabilityConfig = CALL_AVAILABILITY_CONFIG,
): boolean => midnightAfter(localDayOf(params.timeZone, params.now), params.timeZone) - params.now <= config.eveningMaxMinutes * MINUTE_MS;

export const isCallAvailabilityLive = (record: CallAvailabilityRecord | null, now: string): record is CallAvailabilityRecord =>
  record !== null && ms(now) < ms(record.until);

/** Le statut servi : le début TRONQUÉ à la minute, la fin arrondie à la minute SUPÉRIEURE ; `null` une fois éteint. */
export const servedCallAvailability = (userId: string, record: CallAvailabilityRecord | null, now: string): CallAvailabilityState | null =>
  isCallAvailabilityLive(record, now) ? { userId, since: floorMinute(ms(record.since)), until: ceilMinute(ms(record.until)) } : null;

export const callAvailabilityAnnouncementOf = (record: CallAvailabilityRecord): CallAvailabilityAnnouncement => ({ kind: 'available', at: floorMinute(ms(record.since)) });

/** Une pose de plus : poussée tant que `maxPushesPerDay` n'est pas atteint sur 24 h glissantes. */
export const callAvailabilityPushStep = (
  openings: readonly string[],
  now: string,
  config: CallAvailabilityConfig = CALL_AVAILABILITY_CONFIG,
): { readonly push: boolean; readonly openings: readonly string[] } => {
  const recent = openings.filter((at) => ms(now) - ms(at) < DAY_MS);
  return { push: recent.length < config.maxPushesPerDay, openings: [...recent, now] };
};
