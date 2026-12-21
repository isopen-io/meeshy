import { markEffects } from './call-analytics';
import type { ActiveCall } from './call-store';
import type { CameraEffectsPort } from './camera-effects';
import type { Session } from './engine-session';
import type { PeerLink } from './peer-link';

/**
 * **LA PISTE VIDÉO ÉMISE, DANS LE MOTEUR** (#8442, #9187) — sortie de `engine.ts`
 * pour le garder sous son budget de lignes, sans changer un octet de
 * comportement : la caméra passe par les effets avant de partir, la piste
 * remplace l'actuelle sur chaque lien (`replaceTrack`, sans renégociation), et un
 * traitement d'effets mort rend la caméra brute.
 */

export type EngineVideoDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  readonly effects: CameraEffectsPort;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  readonly setPreviewTrack: (track: MediaStreamTrack | null) => void;
};

const onLinks = (session: Session, use: (link: PeerLink) => Promise<void>): Promise<unknown> => Promise.all([...session.links.values()].map((link) => use(link).catch(() => undefined)));

export function createEngineVideo(ctx: EngineVideoDeps) {
  const { read, update, effects } = ctx;
  const noteEffects = (): void => void (ctx.session().telemetry = markEffects(ctx.session().telemetry, effects.used()));
  const withEffects = async (camera: MediaStreamTrack): Promise<MediaStreamTrack> => {
    const sent = await effects.wrap(camera);
    noteEffects();
    return sent;
  };
  const swapTrack = (stream: MediaStream, from: MediaStreamTrack, to: MediaStreamTrack): void => {
    if (from === to) return;
    stream.removeTrack(from);
    stream.addTrack(to);
  };

  /** Remplace la piste vidéo envoyée sur chaque lien — `replaceTrack`, sans renégociation. */
  const applyVideoTrack = async (next: MediaStreamTrack): Promise<void> => {
    const stream = ctx.stream();
    const current = stream?.getVideoTracks()[0];
    if (stream === null || current === undefined || current === next) return;
    swapTrack(stream, current, next);
    await onLinks(ctx.session(), (link) => link.setVideoTrack(next));
    update((call) => ({ ...call, localStream: ctx.createStream(stream.getTracks()) }));
  };

  /**
   * Un traitement d'effets MORT en cours d'appel (#9187) : la caméra brute
   * reprend la place de la piste traitée, sur chaque lien, sans renégociation.
   */
  effects.onFailure((camera) => {
    const call = read();
    if (call === null || !call.cameraOn || call.screenSharing) return;
    void applyVideoTrack(camera);
  });

  /** `keep` : la piste qui quitte l'émission mais reste vivante, en aperçu local (S2.8). */
  const placeVideo = async (sent: MediaStreamTrack | null, cameraOn: boolean, keep?: MediaStreamTrack): Promise<void> => {
    const stream = ctx.stream();
    if (stream === null) return;
    for (const old of stream.getVideoTracks()) {
      stream.removeTrack(old);
      if (old !== keep) effects.release(old);
    }
    if (sent !== null) stream.addTrack(sent);
    await onLinks(ctx.session(), (link) => link.setVideoTrack(sent));
    ctx.setPreviewTrack(sent);
    update((call) => ({ ...call, cameraOn, cameraPreview: keep === undefined ? null : ctx.createStream([keep]), localStream: ctx.createStream(stream.getTracks()) }));
  };

  const setCamera = async (track: MediaStreamTrack | null, cameraOn: boolean = track !== null): Promise<void> => {
    if (ctx.stream() === null) return;
    const sent = track !== null && cameraOn ? await withEffects(track) : track;
    await placeVideo(sent, cameraOn);
  };

  const refreshEffects = async (): Promise<void> => {
    const call = read();
    const stream = ctx.stream();
    const current = stream?.getVideoTracks()[0];
    if (call === null || stream === null || current === undefined || !call.cameraOn || call.screenSharing) return;
    const next = await effects.refresh(current);
    noteEffects();
    if (next === current) return;
    if (ctx.stream() !== stream || !stream.getVideoTracks().includes(current)) {
      effects.release(next);
      return;
    }
    await applyVideoTrack(next);
  };

  return { withEffects, swapTrack, placeVideo, setCamera, refreshEffects };
}
