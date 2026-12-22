import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { patchMember, type ActiveCall } from './call-store';
import { decodeMediaToggled } from './call-decode';
import { recordingNote, withJournalNote } from './call-journal-notes';
import { peerAlert } from './call-peer-alerts';
import type { Session } from './engine-session';

/**
 * **LES ALERTES DES PAIRS, DANS LE MOTEUR** (#16665) — le média qu'un pair coupe ou rouvre (#18657), la capture d'écran d'un
 * pair, la qualité qu'il signale, l'enregistrement qui commence ou s'arrête : une
 * puce sur sa tuile, une note au journal. Sorties de `engine.ts` pour le garder
 * sous son budget de lignes et de poids (chunk `call_engine_extras`, chargé à la
 * demande : un appel qui n'en reçoit aucune ne les télécharge qu'en arrière-plan).
 */

export type EngineAlertsDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly now: () => number;
  readonly schedule: (fn: () => void, ms: number) => unknown;
  readonly cancel: (handle: unknown) => void;
  readonly session: () => Session;
  readonly userOf: (userId: string | null, participantId: string | null) => string | null;
};

export type EngineAlerts = {
  readonly receive: (event: string, payload: unknown) => void;
};

export function createEngineAlerts(ctx: EngineAlertsDeps): EngineAlerts {
  const { read, update } = ctx;
  const stop = (handle: unknown): void => {
    if (handle !== null && handle !== undefined) ctx.cancel(handle);
  };

  /** Un pair coupe ou rouvre son micro, sa caméra, son partage d'écran : sa tuile le dit. */
  const onPeerMedia = (payload: unknown): void => {
    const toggled = decodeMediaToggled(payload);
    if (toggled === null || read()?.callId !== toggled.callId) return;
    const userId = ctx.userOf(toggled.userId, toggled.participantId);
    if (userId === null) return;
    const patch = toggled.mediaType === 'audio' ? { micMuted: !toggled.enabled } : toggled.mediaType === 'screen' ? { screenSharing: toggled.enabled } : { cameraOn: toggled.enabled };
    update((current) => patchMember(current, userId, patch));
  };

  const onPeerAlert = (event: string, payload: unknown): void => {
    const alert = peerAlert(event, payload, ctx.userOf);
    if (alert === null || read()?.callId !== alert.callId) return;
    const session = ctx.session();
    const at = ctx.now();
    const note = alert.capture === null ? null : { id: `capture:${alert.userId}:${alert.capture}:${at}`, kind: alert.capture, userId: alert.userId, name: null, at };
    update((current) => (note === null ? patchMember(current, alert.userId, alert.patch) : withJournalNote(patchMember(current, alert.userId, alert.patch), note)));
    const timer = `${alert.userId}:${Object.keys(alert.reset).join()}`;
    if (alert.recording === true) session.recordingPeers.add(alert.userId);
    if (alert.recording === false) session.recordingPeers.delete(alert.userId);
    stop(session.alertTimers.get(timer));
    session.alertTimers.delete(timer);
    if (alert.clearAfterMs === null || (alert.reset.capturing !== undefined && session.recordingPeers.has(alert.userId))) return;
    session.alertTimers.set(
      timer,
      ctx.schedule(() => {
        session.alertTimers.delete(timer);
        update((current) => patchMember(current, alert.userId, alert.reset));
      }, alert.clearAfterMs),
    );
  };

  const onRecordingNote = (event: string, payload: unknown): void => {
    const moment = recordingNote(event, payload, ctx.now());
    if (moment !== null && read()?.callId === moment.callId) update((current) => withJournalNote(current, moment.note));
  };

  const receive = (event: string, payload: unknown): void => {
    if (event === SERVER_EVENTS.CALL_MEDIA_TOGGLED) return onPeerMedia(payload);
    onPeerAlert(event, payload);
    onRecordingNote(event, payload);
  };

  return { receive };
}
