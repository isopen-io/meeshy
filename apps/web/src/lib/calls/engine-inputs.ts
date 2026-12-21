import { isCallLive, type ActiveCall } from './call-store';
import type { Session } from './engine-session';

/**
 * **CHANGER D'ENTRÉE PENDANT UN APPEL** (#8046) — le micro ou la caméra choisis dans
 * la feuille des appareils remplacent ceux de l'appel en cours, sans renégociation.
 * Sorti de `engine.ts` (#18657) pour rendre au chunk `call_engine` la marge que la loi
 * des erreurs d'appel a consommée : ce geste ne sert qu'à un appel déjà établi, il
 * vit dans `call_engine_extras`.
 */

export type EngineInputsDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  readonly setCamera: (track: MediaStreamTrack | null) => Promise<void>;
};

export type EngineInputs = {
  readonly replaceInput: (kind: 'camera' | 'microphone', track: MediaStreamTrack) => Promise<void>;
};

export function createEngineInputs(deps: EngineInputsDeps): EngineInputs {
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

  const replaceInput = async (kind: 'camera' | 'microphone', track: MediaStreamTrack): Promise<void> => {
    const call = deps.read();
    const stream = deps.stream();
    const usable = call !== null && isCallLive(call) && call.phase.kind !== 'incoming' && stream !== null && (kind === 'microphone' || call.cameraOn);
    if (!usable) {
      track.stop();
      return;
    }
    if (kind === 'microphone') {
      await replaceMicrophone(stream, track, call.micMuted);
      return;
    }
    await deps.setCamera(track);
    deps.update((current) => ({ ...current, facing: 'user' }));
  };

  return { replaceInput };
}
