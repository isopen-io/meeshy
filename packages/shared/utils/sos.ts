/**
 * LE SOS — les fonctions PURES de l'épisode (#14148, #21115) : sa durée, l'accusé, l'escalade, le
 * numéro d'urgence et les deux projections (lecteur, personne). Aucun délai n'est écrit ici : tout
 * vient de `SosConfig`.
 */
import {
  SOS_CONFIG,
  type SosAck,
  type SosAckKind,
  type SosBattery,
  type SosConfig,
  type SosOwnState,
  type SosPosition,
  type SosState,
  type SosVia,
} from '../types/sos.js';

/** L'épisode d'UN émetteur, rangé côté serveur (Redis scellé, aucun historique). */
export type SosRecord = {
  readonly startedAt: string;
  readonly discreet: boolean;
  readonly position: SosPosition | null;
  readonly battery: SosBattery | null;
  readonly acks: readonly SosAck[];
  readonly escalatedAt: string | null;
  readonly emergencyNumberAnnouncedAt: string | null;
};

export type SosStep = { readonly record: SosRecord; readonly changed: boolean };

const ms = (iso: string): number => Date.parse(iso);
const elapsedSec = (record: SosRecord, now: string): number => (ms(now) - ms(record.startedAt)) / 1000;

export const sosExpiresAt = (record: SosRecord, config: SosConfig = SOS_CONFIG): string =>
  new Date(ms(record.startedAt) + config.liveMinutes * 60_000).toISOString();

export const isSosLive = (record: SosRecord | null, now: string, config: SosConfig = SOS_CONFIG): record is SosRecord =>
  record !== null && ms(now) < ms(sosExpiresAt(record, config));

const ACK_RANK: Readonly<Record<SosAckKind, number>> = { seen: 0, coming: 1 };

/** « J'arrive » l'emporte sur « Je l'ai vu » ; un accusé égal ou plus faible ne change rien. */
export const sosAckStep = (record: SosRecord, ack: SosAck): SosStep => {
  const previous = record.acks.find((entry) => entry.userId === ack.userId);
  if (previous && ACK_RANK[previous.kind] >= ACK_RANK[ack.kind]) return { record, changed: false };
  return { record: { ...record, acks: [...record.acks.filter((entry) => entry.userId !== ack.userId), ack] }, changed: true };
};

export const sosEscalationDue = (record: SosRecord, now: string, config: SosConfig = SOS_CONFIG): boolean =>
  record.escalatedAt === null && record.acks.length === 0 && elapsedSec(record, now) >= config.escalateAfterSec;

export const sosEmergencyNumberDueAt = (record: SosRecord, config: SosConfig = SOS_CONFIG): string | null =>
  record.acks.length > 0 ? null : new Date(ms(record.startedAt) + config.emergencyNumberAfterSec * 1000).toISOString();

export const sosEmergencyNumberDue = (record: SosRecord, now: string, config: SosConfig = SOS_CONFIG): boolean =>
  record.emergencyNumberAnnouncedAt === null && record.acks.length === 0 && elapsedSec(record, now) >= config.emergencyNumberAfterSec;

/** Une position plus récente que la dernière et pas dans le futur la remplace ; sinon rien ne bouge. */
export const sosPositionStep = (record: SosRecord, position: SosPosition, now: string, config: SosConfig = SOS_CONFIG): SosStep => {
  if (ms(position.recordedAt) - ms(now) > config.maxFutureSkewSec * 1000) return { record, changed: false };
  if (record.position && ms(position.recordedAt) <= ms(record.position.recordedAt)) return { record, changed: false };
  return { record: { ...record, position }, changed: true };
};

/** Ce qu'un lecteur voit : des comptes d'accusés et le sien — jamais qui sont les autres lecteurs. */
export const servedSos = (params: { readonly userId: string; readonly readerId: string; readonly via: SosVia; readonly record: SosRecord }, config: SosConfig = SOS_CONFIG): SosState => {
  const { record } = params;
  return {
    userId: params.userId,
    startedAt: record.startedAt,
    expiresAt: sosExpiresAt(record, config),
    discreet: record.discreet,
    via: params.via,
    ...(record.position ? { position: record.position } : {}),
    ...(record.battery ? { battery: record.battery } : {}),
    seenCount: record.acks.length,
    comingCount: record.acks.filter((ack) => ack.kind === 'coming').length,
    myAck: record.acks.find((ack) => ack.userId === params.readerId)?.kind ?? null,
    escalated: record.escalatedAt !== null,
  };
};

/** Ce que la personne en SOS voit d'elle-même. */
export const sosOwnState = (record: SosRecord, config: SosConfig = SOS_CONFIG): SosOwnState => ({
  startedAt: record.startedAt,
  expiresAt: sosExpiresAt(record, config),
  discreet: record.discreet,
  acks: record.acks,
  escalated: record.escalatedAt !== null,
  emergencyNumberDueAt: sosEmergencyNumberDueAt(record, config),
});

/**
 * Le numéro d'urgence du pays (ISO 3166-1 alpha-2). Le 112 est le défaut : il est joignable depuis
 * tout réseau mobile GSM, y compris là où le numéro national diffère. Seuls les pays où un autre
 * numéro est le réflexe local sont listés.
 */
const EMERGENCY_NUMBERS: Readonly<Record<string, string>> = {
  US: '911', CA: '911', MX: '911', PR: '911', PH: '911', AR: '911', CO: '123',
  GB: '999', IE: '112', HK: '999', SG: '999', MY: '999',
  AU: '000', NZ: '111', JP: '110', KR: '112', CN: '110', IN: '112', BR: '190', ZA: '10111',
};

export const emergencyNumberFor = (countryCode: string | null | undefined): string =>
  (countryCode ? EMERGENCY_NUMBERS[countryCode.toUpperCase()] : undefined) ?? '112';
