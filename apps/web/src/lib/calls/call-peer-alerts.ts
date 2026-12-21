import { CALL_SCREENSHOT_ALERT_TTL_MS, screenCaptureKindOf, type CallScreenCaptureKind } from '@meeshy/shared/types/call-capture';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { CallMember } from './call-store';

/**
 * **CE QUE LA PASSERELLE DIT D'UN PAIR** (#8047) — `call:quality-alert`
 * (`CallQualityAlertEvent` : son lien reste dégradé deux rapports de suite) et
 * `call:screen-capture-alert` (`CallScreenCaptureEvent` : il capture l'écran de
 * l'appel, iOS le détecte), décodés contre leurs contrats et rendus en retouche
 * du membre. L'alerte de qualité s'éteint seule : la passerelle la redit à
 * chaque rapport dégradé tant que le lien reste mauvais
 * (`CallEventsHandler.ts`, « 15 s auto-clear »).
 *
 * #25359 — `call:peer-reconnecting` / `call:peer-reconnected` (#24471) : l'autre se
 * reconnecte, et celui qui est resté le lit. Le pair se retrouve par le SEUL `userId`
 * ESTAMPILLÉ par la passerelle : leur `participantId` est `CallParticipant.participantId`,
 * pas la ligne que tient la carte de `call:participant-joined` (`CallPeerReconnectingEvent`).
 * La marque s'éteint à `peer-reconnected`, à son départ ou à son retour, à la fin de
 * l'appel ou au bout de la grâce de rejointe.
 *
 * #16665 — la capture porte sa sorte (`kind`, absent ⇒ `recording`). Une
 * capture PONCTUELLE (`screenshot`) n'a pas de fin : sa puce s'éteint seule.
 * Chaque DÉBUT de capture entre au journal de l'appel (`capture`), et la FIN
 * d'un enregistrement d'écran aussi (`recording-stopped`, #24130). La fin
 * d'une capture ponctuelle que la passerelle relaie pour les clients d'avant
 * est ignorée : elle éteindrait un enregistrement en cours.
 */

export const QUALITY_ALERT_TTL_MS = 15_000;

/** La grâce de rejointe, ÉCRITE ici et non importée : `CALL_REJOIN_GRACE_MS` vit dans le chunk du moteur, que celui-ci ne peut importer qu'à la demande (`dynamic_only`). Le témoin de `call-peer-alerts.test.ts` la lit contre la loi partagée. */
export const PEER_RECONNECTING_GRACE_MS = 60_000;

/** La puce d'une capture ponctuelle dure ce que dit le kit partagé (R1.4, #17963), la même sur les trois plateformes. */
export const SCREENSHOT_ALERT_TTL_MS = CALL_SCREENSHOT_ALERT_TTL_MS;

type AlertPatch = Partial<Pick<CallMember, 'weakNetwork' | 'capturing' | 'peerReconnecting'>>;

export type PeerAlert = {
  readonly callId: string;
  readonly userId: string;
  readonly patch: AlertPatch;
  readonly clearAfterMs: number | null;
  /** Ce que la minuterie remet à son terme. */
  readonly reset: AlertPatch;
  /** Ce que le journal inscrit : la capture qui COMMENCE, ou l'enregistrement d'écran qui finit ; `null` sinon. */
  readonly capture: CallScreenCaptureKind | 'recording-stopped' | null;
  /** Un enregistrement d'écran qui commence (`true`) ou finit (`false`) ; `null` hors enregistrement. */
  readonly recording: boolean | null;
};

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const METRICS: ReadonlySet<unknown> = new Set(['rtt', 'packetLoss', 'bitrate', 'jitter']);
const BY_USER_ONLY: ReadonlySet<string> = new Set([SERVER_EVENTS.CALL_PEER_RECONNECTING, SERVER_EVENTS.CALL_PEER_RECONNECTED]);

function captureAlert(callId: string, userId: string, payload: Json): PeerAlert | null {
  if (typeof payload.isCapturing !== 'boolean') return null;
  const kind = screenCaptureKindOf(payload.kind);
  const starts = payload.isCapturing;
  if (!starts && kind === 'screenshot') return null;
  return {
    callId,
    userId,
    patch: { capturing: starts },
    clearAfterMs: starts && kind === 'screenshot' ? SCREENSHOT_ALERT_TTL_MS : null,
    reset: { capturing: false },
    capture: starts ? kind : 'recording-stopped',
    recording: kind === 'recording' ? starts : null,
  };
}

export function peerAlert(event: string, payload: unknown, resolve: (userId: string | null, participantId: string | null) => string | null): PeerAlert | null {
  if (!isRecord(payload)) return null;
  const callId = str(payload.callId);
  const userId = BY_USER_ONLY.has(event) ? str(payload.userId) : resolve(str(payload.userId), str(payload.participantId));
  if (callId === null || userId === null) return null;
  if (event === SERVER_EVENTS.CALL_QUALITY_ALERT) return METRICS.has(payload.metric) ? { callId, userId, patch: { weakNetwork: true }, clearAfterMs: QUALITY_ALERT_TTL_MS, reset: { weakNetwork: false }, capture: null, recording: null } : null;
  if (event === SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT) return captureAlert(callId, userId, payload);
  if (event === SERVER_EVENTS.CALL_PEER_RECONNECTING) return { callId, userId, patch: { peerReconnecting: true }, clearAfterMs: PEER_RECONNECTING_GRACE_MS, reset: { peerReconnecting: false }, capture: null, recording: null };
  if (event === SERVER_EVENTS.CALL_PEER_RECONNECTED) return { callId, userId, patch: { peerReconnecting: false }, clearAfterMs: null, reset: { peerReconnecting: false }, capture: null, recording: null };
  return null;
}
