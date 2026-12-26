import { CALL_SCREENSHOT_ALERT_TTL_MS, type CallScreenCaptureKind } from '@meeshy/shared/types/call-capture';
import { guardedTimeout } from '../utils/guarded-timer';
import { logger } from '../utils/logger';

/**
 * #16665 — rétrocompatibilité de `call:screen-capture-alert` (#9223, #9231).
 *
 * Une capture PONCTUELLE part `{ isCapturing: true, kind: 'screenshot' }` et
 * jamais suivie d'un `false`. Un client d'avant #16665 ignore `kind` et lit un
 * enregistrement d'écran COMMENCÉ, qu'aucune fin n'éteindrait : sa pastille
 * resterait allumée jusqu'à la fin de l'appel. La passerelle relaie donc, après
 * la durée de vie d'une capture ponctuelle, une fin synthétique — que les
 * clients récents ignorent (leur alerte de capture ponctuelle expire seule).
 *
 * Sauf si le même participant enregistre son écran à ce moment : chez un client
 * d'avant, ce `false` éteindrait une VRAIE alerte d'enregistrement.
 */
export type ScreenshotEndRelay = {
  readonly observe: (input: {
    readonly callId: string;
    readonly participantId: string;
    readonly kind: CallScreenCaptureKind;
    readonly isCapturing: boolean;
    readonly emitEnd: () => void;
  }) => void;
};

/** Un départ sans « fin d'enregistrement » laisse l'enregistrement ouvert : passé ce délai, il est oublié. */
const RECORDING_MEMORY_MS = 12 * 60 * 60 * 1000;

export function createScreenshotEndRelay(ttlMs: number = CALL_SCREENSHOT_ALERT_TTL_MS): ScreenshotEndRelay {
  const openRecordings = new Map<string, number>();
  const isStillRecording = (since: number | undefined, now: number): boolean => since !== undefined && now - since <= RECORDING_MEMORY_MS;
  // Rangés du plus ancien au plus récent : le premier encore tenu arrête le ménage.
  const dropAbandoned = (now: number): void => {
    for (const [openKey, since] of openRecordings) {
      if (isStillRecording(since, now)) return;
      openRecordings.delete(openKey);
    }
  };
  return {
    observe: ({ callId, participantId, kind, isCapturing, emitEnd }) => {
      const key = `${callId}:${participantId}`;
      if (kind === 'recording') {
        openRecordings.delete(key);
        if (!isCapturing) return;
        dropAbandoned(Date.now());
        openRecordings.set(key, Date.now());
        return;
      }
      if (!isCapturing) return;
      guardedTimeout({
        name: 'call-screenshot-end',
        afterMs: ttlMs,
        logger,
        run: () => {
          if (isStillRecording(openRecordings.get(key), Date.now())) return;
          emitEnd();
        },
      }).unref();
    },
  };
}

/** Une instance par processus : l'état d'un participant suit l'appel, pas sa socket. */
export const screenshotEndRelay = createScreenshotEndRelay();
