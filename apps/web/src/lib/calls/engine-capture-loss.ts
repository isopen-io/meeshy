import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { showNotice, type CallNoticeStoreApi } from './call-control-state';
import { isCallLive, type ActiveCall } from './call-store';
import type { Session } from './engine-session';
import { cameraSourceOf } from './video-effects';

/**
 * **UN MICRO OU UNE CAMÉRA QUI DISPARAÎT EN COURS D'APPEL** (#25568) — un micro débranché, une
 * autorisation retirée, une garde du navigateur qui arrête la capture : la piste locale passe à
 * `ended`, plus rien ne part, et l'appel restait « connecté » avec un bouton micro allumé. Deux
 * issues, jamais le silence :
 *
 * - le MICRO est repris — le micro par défaut, posé sur chaque lien sans renégociation
 *   (`replaceInput`), l'état coupé gardé. Reprise impossible : le micro s'affiche coupé, le pair
 *   l'apprend (`call:toggle-audio`) et un mot court le dit ;
 * - la CAMÉRA est éteinte et le pair l'apprend (`call:toggle-video`, il voit l'avatar). On ne la
 *   rouvre pas d'elle-même : un geste de l'utilisateur la rallume.
 *
 * Sous effets, la piste envoyée est celle du traitement : c'est la caméra BRUTE dont elle vient
 * (`cameraSourceOf`) qui se termine, et elle est écoutée aussi. L'écran partagé n'est pas une
 * caméra : sa fin appartient au partage (`engine-screen.ts`), qui rend la caméra lui-même.
 *
 * Aucun événement nouveau (#9223) : ce sont les deux annonces que le geste manuel émet déjà. Hors
 * périmètre, le micro coupé par le SYSTÈME sans fin de piste (« En attente », #18397). Sorti du
 * moteur dans `call_engine_extras` : le moteur n'a pas de marge sous son plafond de poids.
 */

export type EngineCaptureLossDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly session: () => Session;
  readonly stream: () => MediaStream | null;
  readonly notices: CallNoticeStoreApi;
  /** Le micro par défaut du système ; absent, la reprise est impossible. */
  readonly acquireMicrophone?: (() => Promise<MediaStreamTrack>) | undefined;
  readonly replaceInput: (kind: 'microphone', track: MediaStreamTrack) => Promise<void>;
  readonly setCamera: (track: null) => Promise<void>;
};

export type EngineCaptureLoss = {
  /** Écoute les pistes du flux courant (une fois chacune) et traite une piste déjà morte : micro repris, caméra éteinte. */
  readonly watch: () => void;
};

const ended = (track: MediaStreamTrack): boolean => track.readyState === 'ended';

export function createEngineCaptureLoss(deps: EngineCaptureLossDeps): EngineCaptureLoss {
  const listened = new WeakSet<MediaStreamTrack>();
  let recovering = false;

  const live = (): ActiveCall | null => {
    const call = deps.read();
    return call !== null && isCallLive(call) && call.phase.kind !== 'incoming' && deps.stream() !== null ? call : null;
  };

  const announce = (event: string, enabled: boolean): void => {
    const callId = deps.read()?.callId ?? null;
    if (callId !== null) deps.emit(event, { callId, enabled });
  };

  const muteMicrophone = (): void => {
    const call = live();
    if (call === null || call.micMuted) return;
    deps.session().mutedWhileRinging = false;
    deps.update((current) => ({ ...current, micMuted: true }));
    deps.session().captions?.micChanged();
    announce(CLIENT_EVENTS.CALL_TOGGLE_AUDIO, false);
    showNotice(deps.notices, { kind: 'input-lost', input: 'microphone' });
  };

  const reopenMicrophone = async (): Promise<MediaStreamTrack | null> => {
    try {
      const track = (await deps.acquireMicrophone?.()) ?? null;
      if (track !== null && ended(track)) return null;
      return track;
    } catch {
      return null;
    }
  };

  /** `true` quand une piste reprise a été posée : elle se surveille à son tour, une fois la reprise close. */
  const reopenOnLinks = async (): Promise<boolean> => {
    const stream = deps.stream();
    const fresh = await reopenMicrophone();
    const stale = live() === null || deps.stream() !== stream || !(stream?.getAudioTracks().some(ended) ?? false);
    if (stale) {
      fresh?.stop();
      return false;
    }
    if (fresh === null) {
      muteMicrophone();
      return false;
    }
    await deps.replaceInput('microphone', fresh);
    return true;
  };

  const recoverMicrophone = async (): Promise<void> => {
    if (recovering) return;
    recovering = true;
    const placed = await reopenOnLinks().finally(() => (recovering = false));
    if (placed) watch();
  };

  const loseCamera = async (): Promise<void> => {
    const call = live();
    if (call === null || call.screenSharing) return;
    await deps.setCamera(null);
    announce(CLIENT_EVENTS.CALL_TOGGLE_VIDEO, false);
    showNotice(deps.notices, { kind: 'input-lost', input: 'camera' });
  };

  const onEnded = (gone: MediaStreamTrack): void => {
    const sent = live() === null ? undefined : deps.stream()?.getTracks().find((track) => track === gone || cameraSourceOf(track) === gone);
    if (sent === undefined) return;
    void (sent.kind === 'audio' ? recoverMicrophone() : loseCamera());
  };

  const listen = (track: MediaStreamTrack): void => {
    if (listened.has(track)) return;
    listened.add(track);
    track.addEventListener('ended', () => onEnded(track));
  };

  const watch = (): void => {
    const stream = deps.stream();
    if (stream === null) return;
    const sharing = deps.read()?.screenSharing === true;
    for (const track of stream.getTracks().filter((candidate) => candidate.kind === 'audio' || !sharing)) {
      listen(track);
      listen(cameraSourceOf(track));
    }
    if (deps.read()?.micMuted === false && stream.getAudioTracks().some(ended)) void recoverMicrophone();
    /* #26344 — l'écran dit la caméra allumée dès le geste : une piste morte avant d'être écoutée se perd ici. */
    if (!sharing && deps.read()?.cameraOn === true && stream.getVideoTracks().some((track) => ended(track) || ended(cameraSourceOf(track)))) void loseCamera();
  };

  return { watch };
}
