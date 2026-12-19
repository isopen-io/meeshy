/**
 * LE SOMMEIL DÉDUIT — les fonctions PURES (#18740) : ranger l'état que l'appareil rapporte (déduit ou
 * corrigé à la main) et la projection servie à un lecteur. Le serveur ne DÉDUIT rien : il ne lit ni
 * la batterie ni l'activité, seulement le rapport. Aucun délai n'est écrit ici : tout vient de `SleepConfig`.
 */
import { SLEEP_CONFIG, SLEEP_CONSENT_VERSION, type SleepConfig, type SleepSource, type SleepState, type SleepStateValue } from '../types/sleep.js';

/** L'état d'UN émetteur, rangé côté serveur (Redis scellé, 16 h au plus, aucun historique). */
export type SleepRecord = { readonly state: SleepStateValue; readonly since: string; readonly source: SleepSource; readonly reportedAt: string };

export type SleepInput = { readonly state: SleepStateValue; readonly since: string; readonly source: SleepSource; readonly at: string };

/** `changed` : l'état ou sa source ont changé ; `woke` : le passage de « dort » à « réveillé·e » ; `kept` : le rapport n'a rien rangé. */
export type SleepStepResult = { readonly state: SleepRecord; readonly changed: boolean; readonly woke: boolean; readonly kept: boolean };

export type SleepVerdict = 'accepted' | 'too-old' | 'in-future';

const MINUTE_MS = 60_000;
const ms = (iso: string): number => Date.parse(iso);
const toIso = (value: number): string => new Date(value).toISOString();
const floorTo = (iso: string, stepMinutes: number): string => toIso(Math.floor(ms(iso) / (stepMinutes * MINUTE_MS)) * stepMinutes * MINUTE_MS);
const ceilTo = (iso: string, stepMinutes: number): string => toIso(Math.ceil(ms(iso) / (stepMinutes * MINUTE_MS)) * stepMinutes * MINUTE_MS);

/** Le début d'un état rapporté : ni dans le futur, ni plus vieux que `maxReportAgeMinutes`. */
export const sleepReportVerdict = (since: string, now: string, config: SleepConfig = SLEEP_CONFIG): SleepVerdict => {
  const age = ms(now) - ms(since);
  if (-age > config.maxFutureSkewMinutes * MINUTE_MS) return 'in-future';
  if (age > config.maxReportAgeMinutes * MINUTE_MS) return 'too-old';
  return 'accepted';
};

const isLive = (record: SleepRecord | null, at: string, config: SleepConfig): record is SleepRecord =>
  record !== null && ms(at) - ms(record.reportedAt) <= config.stateTtlMinutes * MINUTE_MS;

const manualHolds = (live: SleepRecord, at: string, config: SleepConfig): boolean =>
  live.source === 'manual' && ms(at) - ms(live.reportedAt) < config.manualHoldMinutes * MINUTE_MS;

/**
 * Un rapport de l'appareil. Une correction manuelle l'emporte sur l'inférence pendant `manualHoldMinutes` ;
 * un même état garde son début ; un changement ouvre un état neuf dont le début est ramené entre le début
 * précédent et l'instant du rapport. L'inférence remplacée par une correction n'est gardée nulle part.
 */
export const sleepStep = (previous: SleepRecord | null, input: SleepInput, config: SleepConfig = SLEEP_CONFIG): SleepStepResult => {
  if (previous !== null && ms(input.at) < ms(previous.reportedAt)) return { state: previous, changed: false, woke: false, kept: true };
  const live = isLive(previous, input.at, config) ? previous : null;
  if (live && input.source === 'inferred' && manualHolds(live, input.at, config)) return { state: live, changed: false, woke: false, kept: true };
  if (live && live.state === input.state) {
    return { state: { state: live.state, since: live.since, source: input.source, reportedAt: input.at }, changed: live.source !== input.source, woke: false, kept: false };
  }
  const floor = live ? ms(live.since) : Number.NEGATIVE_INFINITY;
  const since = toIso(Math.min(Math.max(ms(input.since), floor), ms(input.at)));
  return {
    state: { state: input.state, since, source: input.source, reportedAt: input.at },
    changed: true,
    woke: live?.state === 'asleep' && input.state === 'awake',
    kept: false,
  };
};

/**
 * Ce qu'un lecteur autorisé lit, ou `null` (absent, passé sa durée). Le début arrondi aux 5 minutes vers le
 * bas ; l'expiration arrondie vers le HAUT (sans quoi `expiresAt − TTL` rendrait l'instant exact du
 * rapport), et « réveillé·e depuis » s'éteint au plus `awakeServedMinutes` après son début.
 */
export const servedSleep = (userId: string, record: SleepRecord | null, now: string, config: SleepConfig = SLEEP_CONFIG): SleepState | null => {
  if (!isLive(record, now, config)) return null;
  const since = floorTo(record.since, config.servedStepMinutes);
  const byReport = ms(ceilTo(record.reportedAt, config.servedStepMinutes)) + config.stateTtlMinutes * MINUTE_MS;
  const byWake = record.state === 'awake' ? ms(since) + config.awakeServedMinutes * MINUTE_MS : Number.POSITIVE_INFINITY;
  const expiresAt = Math.min(byReport, byWake);
  if (expiresAt <= ms(now)) return null;
  return { userId, state: record.state, since, source: record.source, expiresAt: toIso(expiresAt) };
};

/** L'accord ne vaut que daté ET donné sur la version COURANTE du texte : un texte changé se reconsent. */
export const isSleepConsentCurrent = (consent: { readonly consentedAt: Date | string | null | undefined; readonly version: string | null | undefined }): boolean =>
  Boolean(consent.consentedAt) && consent.version === SLEEP_CONSENT_VERSION;
