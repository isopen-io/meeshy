import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { decodeSignal } from './call-decode';
import { INITIAL_PREVIEW_CONSENT, type CallPreviewConsent, type CallPreviewConsentStore } from './call-preview-consent';
import { decodePreviewControl, encodePreviewControl, PREVIEW_CONTROL_LABEL } from './call-preview-control';
import type { ActiveCall } from './call-store';
import type { LinkState, OutgoingSignal, PeerLink, PeerLinkDeps } from './peer-link';

/**
 * **L'APERÇU AVANT DÉCROCHÉ, DANS LE MOTEUR** (#8480) — composé par
 * `engine.ts`, qui reste seul à écrire l'appel.
 *
 * - **Appelé** : dès que l'appel 1:1 sonne, il demande l'aperçu
 *   (`call:preview-request`). L'offre de l'APPELANT, et de lui seul, ouvre un
 *   lien en RÉCEPTION SEULE : ni micro ni caméra n'y sont attachés, ils ne
 *   partent qu'au décroché, par le vrai lien. Ce qu'il reçoit est `preview`,
 *   que l'écran de sonnerie montre — muet tant qu'on n'active pas le son.
 * - **Appelant** : une demande pour SON appel qui sonne ouvre un lien qui
 *   offre ce qu'il a choisi pour CE correspondant (#8796 — micro coupé et
 *   caméra activée pour un contact jamais appelé) : les pistes non consenties
 *   ne sont PAS attachées au lien, elles ne sont pas seulement désactivées.
 *   Le choix ne touche jamais le micro de l'appel : au décroché, il part avec
 *   ses médias normaux. `previewed` dit à l'écran que l'appelé le voit.
 *
 * Activer le son de l'aperçu fait taire la sonnerie (#8627) : on entend
 * l'appelant, pas les deux. L'appelé le DIT à l'appelant par le canal de
 * contrôle du lien (`meeshy-preview-control`, contrat d'iOS, #8796) : c'est
 * ce message, et lui seul, qui fait lire « vous entend » chez l'appelant.
 *
 * Tout passe par `call:preview-signal`, jamais par `call:signal`, où une
 * réponse décrocherait l'appel. L'aperçu survit au décroché jusqu'à la
 * connexion du vrai lien (`settle`), pour que l'image ne clignote pas.
 */

export type EnginePreviewDeps = {
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly viewerId: () => string;
  readonly createLink: (deps: PeerLinkDeps) => PeerLink;
  readonly createStream: (tracks: readonly MediaStreamTrack[]) => MediaStream;
  readonly localStream: () => MediaStream | null;
  readonly iceServers: () => readonly RTCIceServer[];
  readonly silenceRing: () => void;
  readonly consents: CallPreviewConsentStore;
};

export type EnginePreview = {
  /** L'appel entrant sonne : demander l'aperçu. */
  readonly ringing: () => void;
  readonly receive: (event: string, payload: unknown) => void;
  /** La caméra de l'appelant a changé pendant la sonnerie. */
  readonly setVideoTrack: (track: MediaStreamTrack | null) => void;
  /** L'appelé active (#8627) ou coupe le son de l'aperçu : la sonnerie se tait quand il l'active, et l'appelant l'apprend (#8796). */
  readonly hear: (audible: boolean) => void;
  /** L'appel sortant démarre : le choix retenu pour son correspondant, s'il est connu, se lit déjà. */
  readonly begin: () => void;
  /** L'appelant choisit si l'appelé l'entend avant de décrocher (#8796). */
  readonly setAudio: (sends: boolean) => void;
  /** L'appelant choisit si l'appelé le voit avant de décrocher (#8796). */
  readonly setVideo: (sends: boolean) => void;
  /** Le vrai lien est connecté, ou l'appel s'arrête : l'aperçu n'a plus lieu d'être. */
  readonly close: () => void;
};

type Open = { readonly link: PeerLink; readonly callId: string; readonly peer: string };

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

function decodeRequested(payload: unknown): { readonly callId: string; readonly userId: string } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const callId = str(record.callId);
  const userId = str(record.userId);
  return callId === null || userId === null ? null : { callId, userId };
}

/** `peer` nul : le choix a été fait avant que le correspondant soit connu — il lui sera retenu dès qu'il le sera. */
type Adopted = { readonly callId: string | null; readonly peer: string | null; readonly consent: CallPreviewConsent };

export function createEnginePreview(deps: EnginePreviewDeps): EnginePreview {
  let open: Open | null = null;
  let adopted: Adopted | null = null;
  let control: { readonly channel: RTCDataChannel; readonly callee: boolean } | null = null;
  let audible = false;

  /** L'appelé, et lui seul, dit son choix dès que le canal est ouvert : il peut précéder l'arrivée de l'appelant (#8627). */
  const tellCaller = (): void => {
    if (control?.callee === true && control.channel.readyState === 'open') control.channel.send(encodePreviewControl(audible));
  };

  const adoptControl = (channel: RTCDataChannel, link: PeerLink, callee: boolean): void => {
    if (open?.link !== link) return;
    control = { channel, callee };
    if (callee) {
      channel.onopen = () => (control?.channel === channel ? tellCaller() : undefined);
      tellCaller();
      return;
    }
    channel.onmessage = (event: MessageEvent) => {
      const heard = control?.channel === channel ? decodePreviewControl(event.data) : null;
      if (heard !== null) deps.update((call) => (call.previewHeard === heard ? call : { ...call, previewHeard: heard }));
    };
  };

  const publish = (consent: CallPreviewConsent): void => deps.update((call) => (call.previewConsent?.sendsAudio === consent.sendsAudio && call.previewConsent?.sendsVideo === consent.sendsVideo ? call : { ...call, previewConsent: consent }));

  /** Le choix retenu pour CE correspondant, lu une fois par appel ; un choix fait à l'aveugle lui est retenu. */
  const adopt = (peer: string): CallPreviewConsent => {
    const callId = deps.read()?.callId ?? null;
    const current = adopted;
    if (current !== null && (current.callId === callId || current.callId === null) && (current.peer === peer || current.peer === null)) {
      adopted = { callId: callId ?? current.callId, peer, consent: current.consent };
      if (current.peer === null) deps.consents.remember(current.consent, deps.viewerId(), peer);
      return current.consent;
    }
    const consent = deps.consents.consent(deps.viewerId(), peer);
    adopted = { callId, peer, consent };
    publish(consent);
    return consent;
  };

  const currentConsent = (): CallPreviewConsent => adopted?.consent ?? INITIAL_PREVIEW_CONSENT;

  /** Le bouton agit toujours : sans correspondant connu, le choix vaut pour l'appel et se retient à son arrivée. */
  const choose = (change: Partial<CallPreviewConsent>): void => {
    const call = deps.read();
    if (call === null || call.isGroup || call.phase.kind !== 'outgoing') return;
    const peer = open?.peer ?? call.peerKey ?? null;
    const next = { ...(peer === null ? currentConsent() : adopt(peer)), ...change };
    adopted = { callId: call.callId, peer, consent: next };
    if (peer !== null) deps.consents.remember(next, deps.viewerId(), peer);
    publish(next);
  };

  const liveTrack = (kind: 'audio' | 'video'): MediaStreamTrack | null => {
    const stream = deps.localStream();
    return (kind === 'audio' ? stream?.getAudioTracks()[0] : stream?.getVideoTracks()[0]) ?? null;
  };

  /** Les pistes que le consentement laisse partir : les autres ne sont jamais attachées au lien. */
  const consentedTracks = (stream: MediaStream, consent: CallPreviewConsent): readonly MediaStreamTrack[] => [
    ...(consent.sendsAudio ? stream.getAudioTracks() : []),
    ...(consent.sendsVideo ? stream.getVideoTracks() : []),
  ];

  const close = (): void => {
    if (open === null) return;
    open.link.close();
    open = null;
    control = null;
    deps.update((call) => (call.preview === null && !call.previewed && call.previewHeard !== true ? call : { ...call, preview: null, previewed: false, previewHeard: false }));
  };

  const connect = (callId: string, peer: string, localStream: MediaStream, receiveOnly: boolean): PeerLink => {
    close();
    const onState = (state: LinkState): void => {
      if (open?.link !== link) return;
      if (state === 'failed') close();
      else if (!receiveOnly) deps.update((call) => ({ ...call, previewed: state === 'connected' }));
    };
    const link = deps.createLink({
      localUserId: deps.viewerId(),
      remoteUserId: peer,
      iceServers: deps.iceServers(),
      localStream,
      receiveOnly,
      channelLabel: PREVIEW_CONTROL_LABEL,
      onChannel: (channel) => adoptControl(channel, link, receiveOnly),
      send: (signal: OutgoingSignal) => {
        if (open?.link === link) deps.emit(CLIENT_EVENTS.CALL_PREVIEW_SIGNAL, { callId, signal: { ...signal, from: deps.viewerId(), to: peer } });
      },
      onRemoteStream: (remote) => {
        if (open?.link === link && receiveOnly) deps.update((call) => ({ ...call, preview: deps.createStream(remote.getTracks()) }));
      },
      onState,
    });
    open = { link, callId, peer };
    return link;
  };

  const ringingCall = (call: ActiveCall | null, callId: string): call is ActiveCall => call !== null && call.callId === callId && !call.isGroup;

  const onRequested = (payload: unknown): void => {
    const requested = decodeRequested(payload);
    const call = deps.read();
    const stream = deps.localStream();
    if (requested === null || stream === null || !ringingCall(call, requested.callId)) return;
    if (call.direction !== 'outgoing' || call.phase.kind !== 'outgoing' || requested.userId === deps.viewerId()) return;
    const consent = adopt(requested.userId);
    void connect(requested.callId, requested.userId, deps.createStream(consentedTracks(stream, consent)), false).offer().catch(close);
  };

  const onSignal = async (payload: unknown): Promise<void> => {
    const signal = decodeSignal(payload);
    const call = deps.read();
    if (signal === null || signal.to !== deps.viewerId() || !ringingCall(call, signal.callId)) return;
    const callee = call.direction === 'incoming' && signal.from === call.initiatorId;
    const current = open !== null && open.callId === signal.callId && open.peer === signal.from ? open.link : null;
    const opening = current === null && callee && call.phase.kind === 'incoming' && signal.kind === 'description' && signal.type === 'offer';
    const link = opening ? connect(signal.callId, signal.from, deps.createStream([]), true) : current;
    if (link === null) return;
    try {
      if (signal.kind === 'description') await link.receiveDescription({ type: signal.type, sdp: signal.sdp }, signal.epoch);
      else await link.receiveCandidate({ candidate: signal.candidate, sdpMid: signal.sdpMid, sdpMLineIndex: signal.sdpMLineIndex }, signal.epoch);
    } catch {
      /* Un aperçu refusé par le navigateur n'est qu'un aperçu en moins : l'appel sonne toujours. */
    }
  };

  return {
    ringing: () => {
      const call = deps.read();
      if (call === null || call.callId === null || call.isGroup || call.phase.kind !== 'incoming') return;
      audible = false;
      deps.emit(CLIENT_EVENTS.CALL_PREVIEW_REQUEST, { callId: call.callId });
    },
    receive: (event, payload) => {
      if (event === SERVER_EVENTS.CALL_PREVIEW_REQUESTED) onRequested(payload);
      else if (event === SERVER_EVENTS.CALL_PREVIEW_SIGNAL) void onSignal(payload);
    },
    begin: () => {
      adopted = null;
      const call = deps.read();
      if (call !== null && !call.isGroup && call.phase.kind === 'outgoing' && call.peerKey != null) adopt(call.peerKey);
    },
    setAudio: (sends) => {
      choose({ sendsAudio: sends });
      void open?.link.setAudioTrack(sends ? liveTrack('audio') : null).catch(() => undefined);
    },
    setVideo: (sends) => {
      choose({ sendsVideo: sends });
      void open?.link.setVideoTrack(sends ? liveTrack('video') : null).catch(() => undefined);
    },
    setVideoTrack: (track) => void open?.link.setVideoTrack(currentConsent().sendsVideo ? track : null).catch(() => undefined),
    hear: (next) => {
      audible = next;
      if (next && deps.read()?.phase.kind === 'incoming') deps.silenceRing();
      tellCaller();
    },
    close,
  };
}
