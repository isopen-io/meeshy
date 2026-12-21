import { patchMember, type ActiveCall } from './call-store';
import { recordingNote, withJournalNote } from './call-journal-notes';
import { peerAlert } from './call-peer-alerts';
import type { Session } from './engine-session';

/**
 * **LES ALERTES DES PAIRS, DANS LE MOTEUR** (#16665) — la capture d'écran d'un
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
  readonly onPeerAlert: (event: string, payload: unknown) => void;
  readonly onRecordingNote: (event: string, payload: unknown) => void;
};

export function createEngineAlerts(ctx: EngineAlertsDeps): EngineAlerts {
  const { read, update } = ctx;
  const stop = (handle: unknown): void => {
    if (handle !== null && handle !== undefined) ctx.cancel(handle);
  };

  const onPeerAlert = (event: string, payload: unknown): void => {
    const session = ctx.session();
    const alert = peerAlert(event, payload, ctx.userOf);
    if (alert === null || read()?.callId !== alert.callId) return;
    const at = ctx.now();
    const note = alert.capture === null ? null : { id: `capture:${alert.userId}:${alert.capture}:${at}`, kind: alert.capture, userId: alert.userId, name: null, at };
    update((current) => (note === null ? patchMember(current, alert.userId, alert.patch) : withJournalNote(patchMember(current, alert.userId, alert.patch), note)));
    const timer = `${alert.userId}:${Object.keys(alert.reset).join()}`;
    if (alert.recording !== null) {
      if (alert.recording) session.recordingPeers.add(alert.userId);
      else session.recordingPeers.delete(alert.userId);
      stop(session.alertTimers.get(timer));
      session.alertTimers.delete(timer);
    }
    if (alert.lifts) {
      stop(session.alertTimers.get(timer));
      session.alertTimers.delete(timer);
    }
    if (alert.clearAfterMs === null || (alert.reset.capturing !== undefined && session.recordingPeers.has(alert.userId))) return;
    stop(session.alertTimers.get(timer));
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

  return { onPeerAlert, onRecordingNote };
}
