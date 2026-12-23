import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { decodeIceServers, type DecodedInitiated, type decodeAck } from './call-decode';
import type { ActiveCall } from './call-store';
import type { Session } from './engine-session';
import type { EffetDuRefus, JoinSettings } from './join-flights';

/**
 * **LA SALLE REJOINTE ET L'OFFRE REÇUE PENDANT LA SONNERIE** (#24457, iso iOS :
 * `CallIncomingRing.startRingingPipeline`, `CallManager+IncomingSignal`) ; un appel de
 * GROUPE sonne de même (#25357) : chaque membre présent offre, chaque offre est retenue.
 *
 * Avant : le seul `call:join` de l'appelé partait au décroché, APRÈS
 * `getUserMedia` ; l'appelant n'offrait donc qu'à ce moment-là, et le décroché
 * payait salle + offre + réponse en série. Désormais, à la sonnerie :
 *
 * - `call:join` part avec le marqueur additif `onRing` (la passerelle ne le
 *   prend pas pour un décroché) : l'appelant voit arriver l'appelé et offre ;
 * - l'offre est APPLIQUÉE et GARDÉE par un lien retenu (`holdAnswer`) : aucune
 *   réponse, aucun candidat ne part avant le décroché ;
 * - le micro (et la caméra d'un appel vidéo) ne s'ouvrent que si le navigateur
 *   les a DÉJÀ accordés — jamais d'invite avant le geste.
 *
 * Au décroché : pistes attachées, réponse gardée envoyée, `call:join` SANS
 * marqueur (la passerelle y lit le décroché). Un échec ici n'est jamais une
 * fin d'appel : le chemin d'avant (média puis jointure) reprend, seul. Le lien
 * d'aperçu (`engine-preview.ts`) reste distinct.
 */

type Ack = ReturnType<typeof decodeAck>;

export type RingWarmDeps = {
  readonly enabled: boolean;
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly session: () => Session;
  readonly generation: () => number;
  readonly emit: (event: string, payload: unknown) => void;
  readonly requestJoin: (callId: string, settings: JoinSettings, effetDuRefus: EffetDuRefus, options?: { readonly onRing?: boolean }) => Promise<Ack | null>;
  /** Ouvre le média SANS jamais rien dire à l'écran en cas d'échec (une sonnerie ne finit pas sur un refus de micro). */
  readonly acquireQuietly: (video: boolean) => Promise<MediaStream | null>;
  /** Le micro et la caméra sont-ils DÉJÀ accordés ? Ne demande jamais rien ; absent = non. */
  readonly mediaGranted?: (video: boolean) => Promise<boolean>;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  /** Rend un média ouvert pour une sonnerie qui n'est plus : pistes arrêtées, caméra relâchée. */
  readonly discard: (stream: MediaStream) => void;
};

export type RingWarm = {
  readonly start: (event: DecodedInitiated) => void;
  /** Un `call:signal` de l'appelant en sonnerie : à garder ? */
  readonly holds: (call: ActiveCall, from: string) => boolean;
  /** Le flux local du lien RETENU : vide pendant la sonnerie, il reçoit les pistes au décroché. */
  readonly heldStream: () => MediaStream;
  /**
   * Le média ouvert pendant CETTE sonnerie, s'il y en a un ; `null` : le décroché l'ouvre lui-même.
   * Une caméra attendue mais absente (son échec était muet) rend `null` : le décroché la retente et
   * en dit l'échec. Une caméra refusée par « Répondre sans vidéo » est rendue aux effets.
   */
  readonly media: (video: boolean) => Promise<MediaStream | null>;
  /** Décroché : pistes sur le lien retenu, réponse partie, flux distants montrés. */
  readonly pickUp: (stream: MediaStream) => void;
  /** Ce que le décroché doit corriger auprès de la ligne que la sonnerie a déjà annoncée. */
  readonly corrections: (callId: string, stream: MediaStream, micMuted: boolean) => void;
};

export function createRingWarm(deps: RingWarmDeps): RingWarm {
  let warmCallId: string | null = null;
  let joined = false;
  let pending: Promise<MediaStream | null> | null = null;
  let held: MediaStream | null = null;

  const openMedia = async (callId: string, token: number, video: boolean): Promise<MediaStream | null> => {
    const granted = await deps.mediaGranted?.(video).catch(() => false);
    if (granted !== true || token !== deps.generation() || deps.read()?.callId !== callId) return null;
    const stream = await deps.acquireQuietly(video);
    if (stream === null) return null;
    if (token === deps.generation() && deps.read()?.callId === callId) return stream;
    deps.discard(stream);
    return null;
  };

  const joinRoom = async (callId: string, token: number, video: boolean): Promise<void> => {
    const ack = await deps.requestJoin(callId, { audioEnabled: true, videoEnabled: video }, 'laisse-l-appel-vivant', { onRing: true });
    if (ack === null || !ack.ok || token !== deps.generation() || warmCallId !== callId) return;
    joined = true;
    const servers = decodeIceServers(ack.data.iceServers);
    /* Une liste vide n'est pas une configuration : elle garderait le lien retenu sans relais ni STUN (#24464). */
    if (servers === null || servers.length === 0) return;
    deps.session().iceServers = servers;
    for (const link of deps.session().links.values()) link.setIceServers(servers);
  };

  return {
    start: (event) => {
      warmCallId = null;
      joined = false;
      pending = null;
      held = null;
      if (!deps.enabled) return;
      warmCallId = event.callId;
      const token = deps.generation();
      const video = event.media === 'video';
      void joinRoom(event.callId, token, video);
      pending = openMedia(event.callId, token, video);
    },

    holds: (call, from) => deps.enabled && call.callId !== null && call.callId === warmCallId && (call.isGroup || from === call.initiatorId),

    heldStream: () => (held ??= deps.createStream([])),

    media: async (video) => {
      const opened = await pending;
      pending = null;
      if (opened === null) return null;
      const cameras = opened.getVideoTracks();
      if (video && cameras.length === 0) {
        deps.discard(opened);
        return null;
      }
      if (video || cameras.length === 0) return opened;
      for (const camera of cameras) opened.removeTrack(camera);
      deps.discard(deps.createStream(cameras));
      return opened;
    },

    pickUp: (stream) => {
      if (held !== null) for (const track of stream.getTracks()) held.addTrack(track);
      held = null;
      for (const [userId, remote] of deps.session().heldRemote) {
        deps.update((call) => ({ ...call, remoteStreams: { ...call.remoteStreams, [userId]: deps.createStream(remote.getTracks()) } }));
      }
      deps.session().heldRemote.clear();
      for (const link of deps.session().links.values()) void link.answer().catch(() => undefined);
    },

    corrections: (callId, stream, micMuted) => {
      if (!joined || warmCallId !== callId) return;
      const call = deps.read();
      if (micMuted) deps.emit(CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId, enabled: false });
      if (call?.media === 'video' && stream.getVideoTracks().length === 0) deps.emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId, enabled: false });
    },
  };
}
