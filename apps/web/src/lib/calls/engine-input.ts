import { isCallLive, type ActiveCall } from './call-store';
import type { Session } from './engine-session';

/**
 * **LE PÉRIPHÉRIQUE CHOISI EN COURS D'APPEL** (`call-device-choice.ts`, D5) — un micro ou une
 * caméra pris dans la feuille des périphériques remplace la piste émise sur chaque lien. Sorti du
 * moteur dans `call_engine_extras` (#25701) sans changer un octet de comportement : c'est un geste
 * d'appel ÉTABLI, et le moteur n'avait plus de marge sous son plafond de poids. Sans appel vivant,
 * ou caméra éteinte, la piste choisie est rendue aussitôt.
 */

export type EngineInputDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  readonly setCamera: (track: MediaStreamTrack | null) => Promise<void>;
};

export type EngineInput = {
  readonly replaceInput: (kind: 'camera' | 'microphone', track: MediaStreamTrack) => Promise<void>;
};

export function createEngineInput(deps: EngineInputDeps): EngineInput {
  const replaceMicrophone = async (stream: MediaStream, track: MediaStreamTrack, muted: boolean): Promise<void> => {
    for (const old of stream.getAudioTracks()) {
      stream.removeTrack(old);
      old.stop();
    }
    track.enabled = !muted;
    stream.addTrack(track);
    await Promise.all([...deps.session().links.values()].map((link) => link.setAudioTrack(track).catch(() => undefined)));
    deps.update((call) => ({ ...call, localStream: deps.createStream(stream.getTracks()) }));
  };

  return {
    replaceInput: async (kind, track) => {
      const call = deps.read();
      const stream = deps.stream();
      if (call === null || !isCallLive(call) || call.phase.kind === 'incoming' || stream === null || (kind === 'camera' && !call.cameraOn)) {
        track.stop();
        return;
      }
      if (kind === 'microphone') return replaceMicrophone(stream, track, call.micMuted);
      await deps.setCamera(track);
      deps.update((current) => ({ ...current, facing: 'user' }));
    },
  };
}
