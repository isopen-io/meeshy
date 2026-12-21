/**
 * La carte d'un partage de position en direct dans le fil (#24830) — admission
 * de la déclaration du client et relecture de ce que le serveur a rangé.
 *
 * Le client ne déclare QUE la durée (`liveLocation: { durationMinutes }`) ; le
 * serveur la borne à huit heures, comme `location:live-start`, et écrit seul
 * le début et la fin depuis son horloge. Une échéance envoyée par le client
 * est ignorée : elle déciderait de ce que les autres membres voient.
 *
 * La carte n'existe qu'à côté d'un lieu ADMIS : sans lieu (absent, malformé,
 * ou retenu en bout en bout), il n'y a rien à suivre.
 */
import {
  MESSAGE_LIVE_LOCATION_MAX_MINUTES,
  type MessageLiveLocation,
} from '@meeshy/shared/types/message-live-location';

export { MESSAGE_LIVE_LOCATION_MAX_MINUTES, type MessageLiveLocation };

const MINUTE_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function admittedMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(MESSAGE_LIVE_LOCATION_MAX_MINUTES, Math.max(1, Math.round(value)));
}

/** La carte à ranger, ou `null` : déclaration absente ou malformée. */
export function admitMessageLiveLocation(input: unknown, now: Date): MessageLiveLocation | null {
  if (!isRecord(input)) return null;
  const durationMinutes = admittedMinutes(input['durationMinutes']);
  if (durationMinutes === null) return null;
  return {
    durationMinutes,
    startedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + durationMinutes * MINUTE_MS).toISOString(),
  };
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/** Relit `metadata.liveLocation` tel que le serveur l'a écrit ; `null` si absent ou malformé. */
export function messageLiveLocationFromMetadata(metadata: unknown): MessageLiveLocation | null {
  if (!isRecord(metadata) || !isRecord(metadata['liveLocation'])) return null;
  const block = metadata['liveLocation'];
  const durationMinutes = admittedMinutes(block['durationMinutes']);
  const startedAt = isoDate(block['startedAt']);
  const expiresAt = isoDate(block['expiresAt']);
  if (durationMinutes === null || startedAt === null || expiresAt === null) return null;
  return { durationMinutes, startedAt, expiresAt };
}
