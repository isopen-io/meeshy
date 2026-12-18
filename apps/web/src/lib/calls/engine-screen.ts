import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { ActiveCall } from './call-store';
import type { CameraEffectsPort } from './camera-effects';
import type { Facing } from './call-media';
import type { Session } from './engine-session';

/**
 * **LE PARTAGE D'ÉCRAN, DANS LE MOTEUR** (#8063) — sorti de `engine.ts` pour le
 * garder sous son budget de lignes, sans changer un octet de comportement.
 *
 * L'écran remplace la piste vidéo émise sur chaque lien — `replaceTrack`, ou une
 * renégociation quand la ligne vidéo ne faisait que recevoir (appel vocal). La
 * caméra, si elle tournait, n'est plus émise mais reste ouverte en aperçu local
 * (S2.8, comme iOS) : elle reprend sa place à l'arrêt.
 */

export type EngineScreenDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  readonly effects: CameraEffectsPort;
  readonly acquireDisplay: () => Promise<MediaStreamTrack>;
  readonly acquireCamera: (facing: Facing) => Promise<MediaStreamTrack>;
  /** `keep` : la piste qui quitte l'émission mais reste vivante, en aperçu local (S2.8). */
  readonly placeVideo: (sent: MediaStreamTrack | null, cameraOn: boolean, keep?: MediaStreamTrack) => Promise<void>;
  readonly setCamera: (track: MediaStreamTrack | null) => Promise<void>;
};

export type EngineScreen = {
  readonly toggleScreen: () => Promise<void>;
  /** La caméra gardée vivante pendant MON partage, rendue avec les médias de l'appel. */
  readonly releaseShareCamera: () => void;
};

const sharable = (call: ActiveCall | null): call is ActiveCall => call !== null && (call.phase.kind === 'connected' || call.phase.kind === 'reconnecting');

export function createEngineScreen(ctx: EngineScreenDeps): EngineScreen {
  const { read, update, emit } = ctx;
  /** La caméra gardée vivante pendant MON partage : aperçu local seulement, jamais émise (S2.8). */
  let shareCamera: MediaStreamTrack | null = null;
  let picking = false;

  const announceScreen = (enabled: boolean): void => {
    const callId = read()?.callId ?? null;
    if (callId !== null) emit(CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId, enabled });
  };

  /** Partager réduit l'appel en capsule (#16664) : on part montrer autre chose, l'appel suit. */
  const startScreen = async (call: ActiveCall): Promise<void> => {
    if (picking) return;
    picking = true;
    const display = await ctx.acquireDisplay().catch(() => null);
    picking = false;
    if (display === null) return;
    const current = read();
    if (!sharable(current) || current.callId !== call.callId || current.screenSharing) {
      display.stop();
      return;
    }
    ctx.session().cameraBeforeShare = current.cameraOn;
    display.onended = () => void stopScreen();
    shareCamera = current.cameraOn ? (ctx.stream()?.getVideoTracks()[0] ?? null) : null;
    await ctx.placeVideo(display, false, shareCamera ?? undefined);
    update((next) => ({ ...next, screenSharing: true, display: 'pill' }));
    announceScreen(true);
  };

  /** L'arrêt — le bouton, ou « Arrêter le partage » du navigateur (fin de la piste). */
  const stopScreen = async (): Promise<void> => {
    const call = read();
    if (call === null || !call.screenSharing) return;
    for (const track of ctx.stream()?.getVideoTracks() ?? []) track.onended = null;
    const session = ctx.session();
    const restore = session.cameraBeforeShare;
    session.cameraBeforeShare = false;
    const kept = shareCamera;
    shareCamera = null;
    const alive = restore && kept !== null && kept.readyState !== 'ended';
    if (kept !== null && !alive) ctx.effects.release(kept);
    update((next) => ({ ...next, screenSharing: false }));
    const camera = alive ? kept : restore ? await ctx.acquireCamera(call.facing).catch(() => null) : null;
    if (read()?.callId !== call.callId) {
      if (camera !== null && !alive) camera.stop();
      return;
    }
    if (alive) await ctx.placeVideo(kept, true);
    else await ctx.setCamera(camera);
    announceScreen(false);
    if (restore && camera === null) emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: call.callId, enabled: false });
  };

  const toggleScreen = async (): Promise<void> => {
    const call = read();
    if (call?.screenSharing === true) {
      await stopScreen();
      return;
    }
    if (sharable(call)) await startScreen(call);
  };

  return {
    toggleScreen,
    releaseShareCamera: () => {
      if (shareCamera !== null) ctx.effects.release(shareCamera);
      shareCamera = null;
    },
  };
}
