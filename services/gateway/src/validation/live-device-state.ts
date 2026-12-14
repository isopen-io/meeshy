import { z } from 'zod';
import { LIVE_DEVICE_NETWORKS } from '@meeshy/shared/types/socketio-events';
import type { LiveDeviceNetwork, LiveDeviceState } from '@meeshy/shared/types/socketio-events';

/**
 * #23812 — L'ÉTAT DU TÉLÉPHONE publié avec une position en direct, et la SEULE
 * frontière qui en décide : la socket qui le reçoit ET la lecture d'une session
 * venue d'un autre nœud passent par ici.
 *
 * Une métadonnée secondaire ne casse jamais la fonction principale : chaque
 * champ est jugé SEUL, un champ invalide est retiré sans emporter ses voisins,
 * et un état dont rien ne tient compte comme absent. Jamais l'événement — donc
 * jamais la position — n'est refusé à cause de lui. C'est aussi ce qui garde un
 * client à jour compatible avec un serveur qui ne l'est pas encore (#9223) : un
 * réseau nommé par une version future se retire, il ne fait pas tomber le partage.
 *
 * Ce qui part est minimal par construction : la batterie est un ENTIER 0–100
 * ramené au palier de 5 % (une fraction 0–1 est refusée, elle serait lue
 * « 0 % »), et seuls les champs nommés sont recopiés.
 */
export const LIVE_DEVICE_BATTERY_STEP = 5;

/** Les seuls champs qu'un client publie : la date est posée par le serveur. */
export type LiveDeviceFields = Omit<LiveDeviceState, 'reportedAtMs'>;

const isLiveDeviceNetwork = (value: unknown): value is LiveDeviceNetwork =>
  (LIVE_DEVICE_NETWORKS as readonly unknown[]).includes(value);

const steppedBattery = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? Math.round(value / LIVE_DEVICE_BATTERY_STEP) * LIVE_DEVICE_BATTERY_STEP
    : undefined;

/** Les champs qui tiennent, chacun jugé seul ; rien ne tient ⇒ `undefined`. */
export function judgedLiveDeviceFields(raw: unknown): LiveDeviceFields | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = raw as Record<string, unknown>;
  const battery = steppedBattery(candidate.battery);
  const fields: LiveDeviceFields = {
    ...(battery === undefined ? {} : { battery }),
    ...(typeof candidate.charging === 'boolean' ? { charging: candidate.charging } : {}),
    ...(isLiveDeviceNetwork(candidate.network) ? { network: candidate.network } : {}),
  };
  return Object.keys(fields).length === 0 ? undefined : fields;
}

/** La frontière socket : `device` ne fait jamais échouer le schéma qui le porte. */
export const liveDeviceFieldsSchema = z.unknown().transform(judgedLiveDeviceFields);

/**
 * L'état servi après un geste : les champs reçus REMPLACENT les leurs, les
 * autres restent, et l'état est daté de la réception. Rien de reçu ⇒ l'état
 * d'avant, avec SA date.
 */
export function mergedLiveDeviceState(
  previous: LiveDeviceState | undefined,
  received: LiveDeviceFields | undefined,
  nowMs: number,
): LiveDeviceState | undefined {
  if (!received) return previous;
  return { ...previous, ...received, reportedAtMs: nowMs };
}

/** Rejuge un état reçu d'un PAIR de grappe : champs un à un, date gardée si elle tient. */
export function servedLiveDeviceState(raw: unknown): LiveDeviceState | undefined {
  const fields = judgedLiveDeviceFields(raw);
  if (!fields) return undefined;
  const reportedAtMs = (raw as Record<string, unknown>).reportedAtMs;
  return typeof reportedAtMs === 'number' && Number.isFinite(reportedAtMs) ? { ...fields, reportedAtMs } : fields;
}

/**
 * La clé `device` n'est posée que si un état EXISTE : un partage sans état
 * garde la forme exacte d'avant #23812 sur le fil (#9223).
 */
export function withDevice<T extends object>(device: T | undefined): { readonly device?: T } {
  return device ? { device } : {};
}
