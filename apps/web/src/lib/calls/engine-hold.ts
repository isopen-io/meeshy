import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { isCallLive, type ActiveCall } from './call-store';

/**
 * **« EN ATTENTE » QUAND LE SYSTÈME REPREND LE MICRO** (#18397, décision #18227 : les trois
 * plateformes) — un appel GSM, une alarme, l'assistant : le navigateur ne livre plus rien de la
 * capture et le dit par `mute` sur la piste du micro (`unmute` quand il la rend). Le web n'a ni
 * interface téléphonique (Telecom, CallKit) ni focus audio : la piste muette est son seul signal
 * fiable. Il ne se confond ni avec le micro coupé par l'utilisateur (`enabled`, jamais `mute`), ni
 * avec une piste TERMINÉE (`ended` : c'est la perte du micro de #25568, reprise ailleurs).
 *
 * Miroir de `CallHoldPolicy` d'Android : l'appel se dit « En attente » (`ActiveCall.onHold`, la
 * pastille), la vidéo sortante se suspend pour que le pair voie une caméra coupée plutôt qu'une
 * image figée (`call:toggle-video`, l'événement existant : aucun nouveau, #9223), l'intention
 * vidéo reste intacte, et tout repart au `unmute`. Seule la piste du micro compte : la caméra que
 * le système suspend (page en arrière-plan) n'est pas une attente.
 *
 * Sorti du moteur dans `call_engine_extras` : le moteur n'a pas de marge sous son plafond de poids.
 */

export type HoldVideoAction = 'none' | 'suspend' | 'resume' | 'release';

export type HoldVideoInput = {
  readonly onHold: boolean;
  readonly isVideoCall: boolean;
  /** L'intention de l'utilisateur : sa caméra est allumée (jamais touchée par l'attente). */
  readonly cameraOn: boolean;
  /** Le partage d'écran émet à la place de la caméra : l'attente ne le touche pas. */
  readonly screenSharing: boolean;
  /** C'est l'attente qui a suspendu la vidéo (et personne d'autre). */
  readonly videoHeld: boolean;
};

/** `release` : l'utilisateur a éteint sa caméra pendant l'attente, plus rien n'est dû à la reprise. */
export const holdVideoAction = (input: HoldVideoInput): HoldVideoAction => {
  if (input.onHold) return input.videoHeld || !input.isVideoCall || !input.cameraOn || input.screenSharing ? 'none' : 'suspend';
  if (!input.videoHeld) return 'none';
  return input.cameraOn && !input.screenSharing ? 'resume' : 'release';
};

export type EngineHoldDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly stream: () => MediaStream | null;
};

export type EngineHold = {
  /** Écoute les pistes du micro du flux courant (une fois chacune) et relit l'état : une piste déjà muette met l'appel en attente. */
  readonly watch: () => void;
};

export function createEngineHold(deps: EngineHoldDeps): EngineHold {
  const listened = new WeakSet<MediaStreamTrack>();
  let videoHeldFor: string | null = null;

  const announceVideo = (call: ActiveCall, enabled: boolean): void => {
    for (const camera of deps.stream()?.getVideoTracks() ?? []) camera.enabled = enabled;
    deps.emit(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: call.callId, enabled });
  };

  const applyVideo = (call: ActiveCall, onHold: boolean): void => {
    const action = holdVideoAction({ onHold, isVideoCall: call.media === 'video', cameraOn: call.cameraOn, screenSharing: call.screenSharing, videoHeld: videoHeldFor === call.callId });
    if (action === 'suspend') videoHeldFor = call.callId;
    if (action === 'resume' || action === 'release') videoHeldFor = null;
    if (action === 'suspend') announceVideo(call, false);
    if (action === 'resume') announceVideo(call, true);
  };

  const setHold = (onHold: boolean): void => {
    const call = deps.read();
    if (call === null || !isCallLive(call) || onHold === (call.onHold === true) || (onHold && call.connectedAt === null)) return;
    deps.update((current) => ({ ...current, onHold }));
    applyVideo(call, onHold);
  };

  const sync = (): void => setHold(deps.stream()?.getAudioTracks().some((track) => track.readyState === 'live' && track.muted) ?? false);

  const listen = (track: MediaStreamTrack): void => {
    if (listened.has(track)) return;
    listened.add(track);
    for (const type of ['mute', 'unmute', 'ended']) track.addEventListener(type, sync);
  };

  const watch = (): void => {
    deps.stream()?.getAudioTracks().forEach(listen);
    sync();
  };

  return { watch };
}
