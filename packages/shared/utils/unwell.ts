/**
 * « JE NE ME SENS PAS BIEN » — les fonctions PURES (#18749) : l'état servi à un Sang, l'annonce, l'accord
 * à la version courante et le plafond des pushs. Aucun délai n'est écrit ici : tout vient de `UnwellConfig`.
 */
import { UNWELL_CONFIG, UNWELL_CONSENT_VERSION, type UnwellAnnouncement, type UnwellConfig, type UnwellState } from '../types/unwell.js';

/** L'état d'UN émetteur, rangé côté serveur (Redis scellé, 12 h au plus, aucun historique). */
export type UnwellRecord = { readonly declaredAt: string };

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ms = (iso: string): number => Date.parse(iso);
const toIso = (value: number): string => new Date(value).toISOString();
const floorMinute = (value: number): string => toIso(Math.floor(value / MINUTE_MS) * MINUTE_MS);
const ceilMinute = (value: number): string => toIso(Math.ceil(value / MINUTE_MS) * MINUTE_MS);

/** L'instant exact où l'état cesse d'exister. */
export const unwellEndsAt = (record: UnwellRecord, config: UnwellConfig = UNWELL_CONFIG): number => ms(record.declaredAt) + config.stateTtlMinutes * MINUTE_MS;

export const isUnwellLive = (record: UnwellRecord | null, now: string, config: UnwellConfig = UNWELL_CONFIG): record is UnwellRecord =>
  record !== null && ms(now) < unwellEndsAt(record, config);

/** L'état servi : le début TRONQUÉ à la minute, l'expiration arrondie à la minute SUPÉRIEURE — jamais l'instant exact ; `null` une fois expiré. */
export const servedUnwell = (userId: string, record: UnwellRecord | null, now: string, config: UnwellConfig = UNWELL_CONFIG): UnwellState | null =>
  isUnwellLive(record, now, config) ? { userId, since: floorMinute(ms(record.declaredAt)), expiresAt: ceilMinute(unwellEndsAt(record, config)) } : null;

export const unwellAnnouncementOf = (record: UnwellRecord): UnwellAnnouncement => ({ kind: 'declared', at: floorMinute(ms(record.declaredAt)) });

export const isUnwellConsentCurrent = (consent: { readonly consentedAt: Date | string | null | undefined; readonly version: string | null | undefined }): boolean =>
  Boolean(consent.consentedAt) && consent.version === UNWELL_CONSENT_VERSION;

/** Une déclaration de plus : poussée tant que `maxPushesPerDay` n'est pas atteint sur 24 h glissantes. */
export const unwellPushStep = (
  openings: readonly string[],
  now: string,
  config: UnwellConfig = UNWELL_CONFIG,
): { readonly push: boolean; readonly openings: readonly string[] } => {
  const recent = openings.filter((at) => ms(now) - ms(at) < DAY_MS);
  return { push: recent.length < config.maxPushesPerDay, openings: [...recent, now] };
};
